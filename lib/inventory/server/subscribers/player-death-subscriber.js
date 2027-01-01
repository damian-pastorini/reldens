/**
 *
 * Reldens - PlayerDeathSubscriber
 *
 * Handles player death events and item drops.
 * Manages drop animations, positioning, and broadcasting to clients. Each drop is picked once from the droppable items
 * still left, so exactly the drop quantity (or every droppable item) drops, and only a picked equipped item is
 * unequipped before it drops. With server/players/drop/equippedItems off the equipped items are never droppable. An
 * inventory locked by an exchange kept open while dead (server/players/exchanges/allowWhileDead on) is unlocked first
 * with server/players/drop/cancelsExchanges on (its exchanges are cancelled), with it off its items are not dropped
 * (logged once); only an item removed from the inventory drops, so an item is never dropped and kept at once.
 *
 */

const { Processor } = require('../exchange/processor');
const { DropsAnimations } = require('../../../rewards/server/drops-animations');
const { WorldWalkableNodesAroundProvider } = require('../../../world/server/world-walkable-nodes-around-provider');
const { ObjectTypes } = require('../../../objects/server/object/object-types');
const { ObjectsConst } = require('../../../objects/constants');
const { GameConst } = require('../../../game/constants');
const { Logger, sc } = require('@reldens/utils');

/**
 * @typedef {import('@colyseus/core').Client} Client
 * @typedef {import('@reldens/storage').BaseDriver} BaseDriver
 * @typedef {import('../models-manager').ModelsManager} ModelsManager
 */
class PlayerDeathSubscriber
{

    /**
     * @param {ModelsManager} modelsManager
     * @param {boolean} dropEquippedItems
     * @param {boolean} dropCancelsExchanges
     */
    constructor(modelsManager, dropEquippedItems, dropCancelsExchanges)
    {
        /** @type {ModelsManager} */
        this.modelsManager = modelsManager;
        /** @type {boolean} */
        this.dropEquippedItems = dropEquippedItems;
        /** @type {boolean} */
        this.dropCancelsExchanges = dropCancelsExchanges;
        /** @type {BaseDriver} */
        this.dropsAnimationsRepository = this.modelsManager.getEntity('dropsAnimations');
        /** @type {Object<string, Object>} */
        this.loadedAnimations = {};
    }

    /**
     * @param {Client} client
     * @param {Object} currentPlayer
     * @param {Object} room
     * @returns {Promise<void>}
     */
    async dropPlayerItems(client, currentPlayer, room)
    {
        let dropPercent = Number(
            currentPlayer.getPrivate('dropPercent')
            || room.config.getWithoutLogs('server/players/drop/percent', 0)
        );
        if(0 === dropPercent){
            return;
        }
        if(sc.randomInteger(1, 100) > dropPercent){
            return;
        }
        // the maximum number of items that can be dropped by the player
        let dropQuantity = Number(
            currentPlayer.getPrivate('dropQuantity')
            || room.config.getWithoutLogs('server/players/drop/quantity', 0)
        );
        if(0 === dropQuantity){
            return;
        }
        // @TODO - BETA - Move WorldWalkableNodesAroundProvider into the world so we can use it from room.roomWorld.
        let closerWalkableNodes = WorldWalkableNodesAroundProvider.generateWalkableNodesAround(
            currentPlayer.physicalBody,
            room.roomWorld.pathFinder
        );
        if(0 === closerWalkableNodes.length){
            Logger.error('No closer walkable nodes found for dropped items.');
            return;
        }
        let droppedItems = await this.extractRandomDropItems(currentPlayer, dropQuantity, room);
        if(0 === droppedItems.length){
            return;
        }
        let dropsObjects = [];
        let objectPosition = closerWalkableNodes.pop();
        let nextDropPosition = objectPosition;
        for(let droppedItem of droppedItems){
            if(!nextDropPosition){
                Logger.warning('No more walkable nodes available for dropped item with ID "'+droppedItem.id+'".');
            }
            let createdDropItem = await this.createDropItem(
                objectPosition,
                droppedItem,
                currentPlayer.physicalBody,
                room
            );
            if(!createdDropItem){
                continue;
            }
            dropsObjects.push(createdDropItem);
            nextDropPosition = closerWalkableNodes.pop();
            if(nextDropPosition){
                objectPosition = nextDropPosition;
            }
        }
        room.disableAutoDispose();
        let dropsMappedData = this.mapDropsData(dropsObjects, room);
        // TODO - fix, check if data was already sent and only broadcast the keys and the new ones.
        let eventResult = true;
        await room.events.emit('reldens.afterProcessPlayerDropsBeforeBroadcast', dropsMappedData, eventResult);
        if(!eventResult){
            return;
        }
        room.broadcast('*', dropsMappedData);
    }

    /**
     * @param {Array<Object>} dropsObjects
     * @returns {Object}
     */
    mapDropsData(dropsObjects)
    {
        let messageData = {
            [ObjectsConst.DROPS.KEY]: {}
        };
        for(let dropsObject of dropsObjects){
            let animationData = this.loadedAnimations[dropsObject.itemId];
            if(!animationData){
                Logger.error('Animation data not found for item "'+dropsObject.itemId+'".');
                continue;
            }
            messageData[ObjectsConst.DROPS.KEY][dropsObject.id] = {
                [ObjectsConst.DROPS.TYPE]: animationData.assetType,
                [ObjectsConst.DROPS.ASSET_KEY]: animationData.assetKey,
                [ObjectsConst.DROPS.FILE]: animationData.file,
                [ObjectsConst.DROPS.PARAMS]: animationData.extraParams,
                x: dropsObject.animationData.x,
                y: dropsObject.animationData.y
            };
        }
        return messageData;
    }

    /**
     * @param {Object} objectPosition
     * @param {Object} droppedItem
     * @param {Object} targetObjectBody
     * @param {Object} room
     * @returns {Promise<Object|boolean>}
     */
    async createDropItem(objectPosition, droppedItem, targetObjectBody, room)
    {
        let tileIndex = room?.roomWorld?.tileIndexByRowAndColumn(objectPosition.x, objectPosition.y);
        if(!tileIndex){
            return false;
        }
        let dropRandomId = 'drop-'+droppedItem.key+'-'+sc.randomChars(8);
        let worldObjectData = {
            layerName: dropRandomId,
            tileIndex: tileIndex,
            tileWidth: targetObjectBody?.worldTileWidth || room?.roomWorld?.mapJson?.tilewidth,
            tileHeight: targetObjectBody?.worldTileHeight || room?.mapData?.mapJson?.tileheight,
            x: objectPosition.x,
            y: objectPosition.y
        };
        let dropObjectData = this.createDropObjectData(droppedItem, dropRandomId, tileIndex, room.roomId);
        return await room.createDropObjectInRoom(dropObjectData, worldObjectData);
    }

    /**
     * @param {Object} droppedItem
     * @param {string} dropRandomId
     * @param {number} tileIndex
     * @param {string} roomId
     * @returns {Object}
     */
    createDropObjectData(droppedItem, dropRandomId, tileIndex, roomId)
    {
        let animationData = sc.get(this.loadedAnimations, droppedItem.item_id, sc.get(droppedItem, 'animationData', {}));
        let assetKey = sc.get(animationData, 'assetKey', droppedItem.key);
        let extraParams = sc.get(animationData, 'extraParams', {});
        return {
            id: dropRandomId + tileIndex,
            room_id: roomId,
            layer_name: dropRandomId,
            tile_index: tileIndex,
            class_type: ObjectTypes.DROP,
            object_class_key: ObjectsConst.TYPE_DROP,
            client_key: dropRandomId + tileIndex,
            itemInventoryId: droppedItem.id,
            itemId: droppedItem.item_id,
            asset_key: assetKey,
            client_params: sc.toJsonString({
                frameStart: sc.get(extraParams, 'start', 0),
                frameEnd: sc.get(extraParams, 'end', 0),
                repeat: sc.get(extraParams, 'repeat', -1),
                hideOnComplete: sc.get(extraParams, 'hideOnComplete', false),
                autoStart: sc.get(extraParams, 'autoStart', true),
                asset_key: assetKey,
                yoyo: sc.get(extraParams, 'yoyo', false)
            }),
            enabled: 1,
            objects_assets: [{
                object_asset_id: null,
                object_id: dropRandomId,
                asset_type: sc.get(animationData, 'assetType', 'spritesheet'),
                asset_key: assetKey,
                asset_file: sc.get(animationData, 'file', assetKey+GameConst.FILES.EXTENSIONS.PNG),
                extra_params: sc.toJsonString({
                    frameWidth: sc.get(extraParams, 'frameWidth', 64),
                    frameHeight: sc.get(extraParams, 'frameHeight', 64),
                })
            }]
        };
    }

    /**
     * @param {Object} currentPlayer
     * @param {number} dropQuantity
     * @param {Object} room
     * @returns {Promise<Array<Object>>}
     */
    async extractRandomDropItems(currentPlayer, dropQuantity, room)
    {
        let playerInventory = currentPlayer.inventory.manager;
        let droppableItems = await this.fetchDroppableItems(playerInventory.items);
        let itemsKeys = Object.keys(droppableItems);
        if(0 === itemsKeys.length){
            return [];
        }
        await Processor.cancelActiveExchanges(room, [currentPlayer], this.dropCancelsExchanges);
        if(playerInventory.locked){
            Logger.info(
                'Dead player inventory locked by an exchange, its items are not dropped.',
                currentPlayer.player_id
            );
            return [];
        }
        let maxRemovable = Math.min(dropQuantity, itemsKeys.length);
        let drops = [];
        for(let i = 0; i < maxRemovable; i++){
            let randomIndex = sc.randomInteger(0, itemsKeys.length - 1);
            let itemKey = itemsKeys[randomIndex];
            itemsKeys.splice(randomIndex, 1);
            let item = playerInventory.items[itemKey];
            if(!item){
                Logger.warning('Item not found in player inventory.', {itemKey, itemsKeys});
                continue;
            }
            if(!sc.hasOwn(this.loadedAnimations, item.item_id)){
                let loadedModel = await this.dropsAnimationsRepository.loadOneBy('item_id', item.item_id);
                this.loadedAnimations[item.item_id] = DropsAnimations.fromModel(loadedModel);
            }
            if(!await playerInventory.removeItem(itemKey)){
                Logger.warning('Dropped item not removed from the player inventory.', currentPlayer.player_id, itemKey);
                continue;
            }
            drops.push(item);
        }
        return drops;
    }

    /**
     * @param {Object<string, Object>} items
     * @returns {Promise<Object<string, Object>>}
     */
    async fetchDroppableItems(items)
    {
        let droppableItems = {};
        for(let itemKey of Object.keys(items)){
            let item = items[itemKey];
            if(!sc.get(item, 'canBeDropped', false) || (item.equipped && !this.dropEquippedItems)){
                continue;
            }
            let itemDropPercent = Number(sc.get(item, 'dropPercent', 100));
            if(sc.randomInteger(1, 100) > itemDropPercent){
                continue;
            }
            // @TODO - BETA - Remove this check if not needed.
            let itemModelData = sc.get(item.manager?.itemsModelData, item.key, false);
            if(!item.item_id && itemModelData?.data?.id){
                item.item_id = itemModelData.data.id;
            }
            droppableItems[itemKey] = item;
        }
        return droppableItems;
    }

}

module.exports.PlayerDeathSubscriber = PlayerDeathSubscriber;
