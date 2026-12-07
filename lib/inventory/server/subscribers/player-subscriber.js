/**
 *
 * Reldens - PlayerSubscriber
 *
 * Manages player inventory initialization and setup.
 * Creates inventory server instances with persistence and storage observers. The items sender also sends the items
 * display data (the modifiers and the growth level) with the item add, set and item growth messages.
 *
 */

const { ClientWrapper } = require('../../../game/server/client-wrapper');
const { StorageObserver } = require('../storage-observer');
const { ItemsConst, ItemsServer} = require('@reldens/items-system');

/**
 * @typedef {import('@colyseus/core').Client} Client
 * @typedef {import('@reldens/utils').EventsManager} EventsManager
 * @typedef {import('../models-manager').ModelsManager} ModelsManager
 */
class PlayerSubscriber
{

    /**
     * @param {Client} client
     * @param {Object} currentPlayer
     * @param {Object} room
     * @param {EventsManager} events
     * @param {ModelsManager} modelsManager
     * @returns {Promise<void>}
     */
    static async createPlayerInventory(client, currentPlayer, room, events, modelsManager)
    {
        let serverProps = {
            owner: currentPlayer,
            client: new ClientWrapper({client, room}),
            persistence: true,
            ownerIdProperty: 'player_id',
            eventsManager: events,
            modelsManager: modelsManager,
            itemClasses: room.config.getWithoutLogs('server/customClasses/inventory/items', {}),
            groupClasses: room.config.getWithoutLogs('server/customClasses/inventory/groups', {}),
            itemsModelData: room.config.inventory.items,
            unequipOnRemove: room.config.getWithoutLogs('client/players/inventory/unequipOnRemove', true)
        };
        // @TODO - BETA - Add new event here for the server properties.
        let inventoryServer = new ItemsServer(serverProps);
        inventoryServer.dataServer = new StorageObserver(inventoryServer.manager, modelsManager);
        inventoryServer.dataServer.listenEvents();
        // broadcast player sessionId to share animations:
        inventoryServer.client.sendTargetProps.broadcast.push('sessionId');
        for(let itemAction of [ItemsConst.ACTION_ADD, ItemsConst.ACTION_ITEM_GROWTH]){
            inventoryServer.client.sendProperties[itemAction].send.push('customData');
        }
        // load all the items here and then create instances for later use:
        await inventoryServer.dataServer.loadOwnerItems();
        // create player inventory:
        currentPlayer.inventory = inventoryServer;
        // @NOTE: here we send the groups data to generate the player interface instead of set them in the current
        // player inventory because for this specific implementation we don't need recursive groups lists in the
        // server for each player.
        let sendData = {
            act: ItemsConst.ACTION_SET_GROUPS,
            owner: currentPlayer.inventory.manager.getOwnerId(),
            groups: room.config.getWithoutLogs('inventory/groups/groupBaseData', {})
        };
        let inventoryEventData = {client, playerSchema: currentPlayer, room, inventoryServer, sendData};
        await events.emit('reldens.createPlayerInventoryBeforeSend', inventoryEventData);
        client.send('*', inventoryEventData.sendData);
        await events.emit('reldens.createPlayerInventoryAfter', inventoryEventData);
    }

}

module.exports.PlayerSubscriber = PlayerSubscriber;
