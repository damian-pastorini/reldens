/**
 *
 * Reldens - PlayerDeathRelocator
 *
 * Resolves how a dead player is revived once the game over time passed, replacing the battle revive timer by its own:
 * with the teleport disabled the player is revived where it died, with the teleport enabled the player carrying the
 * restoration item is revived where it died consuming one item when the item is consumed automatically or the player
 * chose to use it (the resurrection ad reward is that choice), otherwise it is revived on the town room default return
 * point, also when the item could not be consumed (the inventory still locked), so the revive where it died is never
 * given without the item. Every revive resolution emits "reldens.playerReviveBefore" (the death event) once the revive
 * hold passed and before the player is revived, so its listeners act on the dead player before the revive (the
 * inventory cancels its exchanges there). The town room (the teleport room, or the players initial room when it is not
 * set) is loaded once when the server is ready and the teleport is enabled only with that room loaded. With the auto
 * revive disabled, once the game over time passed the player is only revived when it asks for it, and a failed request
 * keeps the revive ready, so the player can ask again, with the auto revive enabled a failed resolution is retried,
 * since that player has no button to ask for it. One resolution runs at a time per death (the timers and the requests
 * share that guard), so two resolutions never consume two restoration items. A player with no restoration item whose
 * revive is held (another feature, like the ads resurrection ad, sets the hold time) waits until that time passes
 * before it is revived in the town room. The config and the events manager come from the actions plugin, which
 * validates them once before it creates this class, so they are never checked here.
 *
 */

const { PlayerRelocator } = require('../../rooms/server/player-relocator');
const { ActionsConst } = require('../constants');
const { InventoryConst } = require('../../inventory/constants');
const { RoomsConst } = require('../../rooms/constants');
const { GameConst } = require('../../game/constants');
const { Logger, sc } = require('@reldens/utils');

/**
 * @typedef {import('@reldens/utils').EventsManager} EventsManager
 * @typedef {import('../../rooms/server/manager').RoomsManager} RoomsManager
 * @typedef {import('../../config/processor').ConfigProcessor} ConfigProcessor
 */
class PlayerDeathRelocator
{

    /**
     * @param {Object} props
     * @param {ConfigProcessor} props.config
     * @param {EventsManager} props.events
     */
    constructor(props)
    {
        /** @type {ConfigProcessor|boolean} */
        this.config = sc.get(props, 'config', false);
        /** @type {EventsManager|boolean} */
        this.events = sc.get(props, 'events', false);
        /** @type {Object|boolean} */
        this.townRoom = false;
        /** @type {boolean} */
        this.teleportEnabled = false;
        /** @type {boolean} */
        this.autoReviveEnabled = false;
        /** @type {boolean} */
        this.autoConsumeEnabled = false;
        /** @type {number} */
        this.gameOverTimeOut = 0;
        /** @type {string} */
        this.restorationItemKey = '';
    }

    loadConfig()
    {
        let configPaths = ActionsConst.DEATH.CONFIG_PATHS;
        let defaults = ActionsConst.DEATH.DEFAULTS;
        this.teleportEnabled = false !== this.townRoom
            && this.config.getWithoutLogs(configPaths.TELEPORT_ENABLED, defaults.TELEPORT_ENABLED);
        this.autoReviveEnabled = this.config.getWithoutLogs(configPaths.AUTO_REVIVE, defaults.AUTO_REVIVE);
        this.autoConsumeEnabled = this.config.getWithoutLogs(
            configPaths.AUTO_CONSUME_RESTORATION_ITEM,
            defaults.AUTO_CONSUME_RESTORATION_ITEM
        );
        this.gameOverTimeOut = this.config.getWithoutLogs(configPaths.GAME_OVER_TIME_OUT, defaults.GAME_OVER_TIME_OUT);
        this.restorationItemKey = this.config.getWithoutLogs(configPaths.RESTORATION_ITEM_KEY, '');
    }

    /**
     * @param {RoomsManager} roomsManager
     * @returns {Promise<boolean>}
     */
    async loadTownRoom(roomsManager)
    {
        let townRoomId = this.config.getWithoutLogs(ActionsConst.DEATH.CONFIG_PATHS.TELEPORT_ROOM_ID, 0)
            || this.config.getWithoutLogs('server/'+RoomsConst.DEFAULT_ROOM_CONFIG_PATH, 0);
        this.townRoom = await roomsManager.loadRoomById(townRoomId);
        if(!this.townRoom){
            Logger.error('Town room "'+townRoomId+'" not found, the dead players revive where they died.');
            return false;
        }
        return true;
    }

    /**
     * @param {Object} event
     * @returns {boolean}
     */
    scheduleRevive(event)
    {
        let playerSchema = event.targetSchema;
        playerSchema.setPrivate(ActionsConst.DEATH.PRIVATE_DATA.REVIVE_HOLD_UNTIL, 0);
        playerSchema.setPrivate(ActionsConst.DEATH.PRIVATE_DATA.RESTORATION_ITEM_CHOICE, '');
        playerSchema.setPrivate(ActionsConst.DEATH.PRIVATE_DATA.REVIVE_READY, false);
        playerSchema.setPrivate(ActionsConst.DEATH.PRIVATE_DATA.DEATH_RESOLVING, false);
        playerSchema.setPrivate(ActionsConst.DEATH.PRIVATE_DATA.PLAYER_DEATH_EVENT, event);
        playerSchema.setPrivate(ActionsConst.DEATH.PRIVATE_DATA.REVIVE_AT, Date.now() + event.reviveDelayMs);
        if(!event.revivePlayerCallback || !playerSchema.isDeath()){
            return false;
        }
        return this.scheduleDeathTimer(
            event,
            event.reviveDelayMs,
            async () => this.autoReviveEnabled ? await this.resolveDeath(event) : await this.markReviveReady(event)
        );
    }

    /**
     * @param {Object} event
     * @param {number} delayMs
     * @param {function(): Promise<boolean>} timerAction
     * @returns {boolean}
     */
    scheduleDeathTimer(event, delayMs, timerAction)
    {
        let playerSchema = event.targetSchema;
        clearTimeout(playerSchema.getPrivate(ActionsConst.DEATH.PRIVATE_DATA.PLAYER_DEATH_TIMER));
        playerSchema.setPrivate(
            ActionsConst.DEATH.PRIVATE_DATA.PLAYER_DEATH_TIMER,
            setTimeout(
                async () => {
                    try {
                        await timerAction();
                    } catch(error) {
                        Logger.error('Death resolution error.', playerSchema.player_id, error.message);
                    }
                },
                delayMs
            )
        );
        return true;
    }

    /**
     * @param {Object} event
     * @returns {Promise<boolean>}
     */
    async markReviveReady(event)
    {
        if(!this.isStillDead(event)){
            return false;
        }
        event.targetSchema.setPrivate(ActionsConst.DEATH.PRIVATE_DATA.REVIVE_READY, true);
        await this.events.emit('reldens.playerReviveReady', event);
        return true;
    }

    /**
     * @param {Object|boolean} playerSchema
     * @param {Object} room
     * @returns {Promise<boolean>}
     */
    async requestRevive(playerSchema, room)
    {
        if(
            !this.isDeathInRoom(playerSchema, room)
            || !playerSchema.getPrivate(ActionsConst.DEATH.PRIVATE_DATA.REVIVE_READY)
        ){
            return false;
        }
        return await this.resolveDeath(playerSchema.getPrivate(ActionsConst.DEATH.PRIVATE_DATA.PLAYER_DEATH_EVENT));
    }

    /**
     * @param {Object|boolean} playerSchema
     * @param {Object} room
     * @param {boolean} useRestorationItem
     * @returns {boolean}
     */
    chooseRestorationItem(playerSchema, room, useRestorationItem)
    {
        if(
            !this.isDeathInRoom(playerSchema, room)
            || !this.teleportEnabled
            || !this.isRestorationItemQuestionOpen(playerSchema)
            || !this.findRestorationItem(playerSchema)
        ){
            return false;
        }
        playerSchema.setPrivate(
            ActionsConst.DEATH.PRIVATE_DATA.RESTORATION_ITEM_CHOICE,
            useRestorationItem ? ActionsConst.DEATH.RESTORATION_ITEM_CHOICES.USE
                : ActionsConst.DEATH.RESTORATION_ITEM_CHOICES.KEEP
        );
        return true;
    }

    /**
     * @param {Object} playerSchema
     * @returns {boolean}
     */
    isRestorationItemUsed(playerSchema)
    {
        return this.autoConsumeEnabled || ActionsConst.DEATH.RESTORATION_ITEM_CHOICES.USE === playerSchema.getPrivate(
            ActionsConst.DEATH.PRIVATE_DATA.RESTORATION_ITEM_CHOICE
        );
    }

    /**
     * @param {Object} playerSchema
     * @returns {boolean}
     */
    isRestorationItemQuestionOpen(playerSchema)
    {
        return !this.autoConsumeEnabled
            && !playerSchema.getPrivate(ActionsConst.DEATH.PRIVATE_DATA.RESTORATION_ITEM_CHOICE);
    }

    /**
     * @param {Object} playerSchema
     * @returns {number}
     */
    fetchReviveWaitSeconds(playerSchema)
    {
        return Math.max(
            ActionsConst.DEATH.DEFAULTS.MIN_REVIVE_WAIT_SECONDS,
            Math.ceil(
                (Number(playerSchema.getPrivate(ActionsConst.DEATH.PRIVATE_DATA.REVIVE_AT) || 0) - Date.now())
                / ActionsConst.DEATH.DEFAULTS.SECOND_MS
            )
        );
    }

    /**
     * @param {Object|boolean} playerSchema
     * @param {Object} room
     * @returns {boolean}
     */
    isDeathInRoom(playerSchema, room)
    {
        return Boolean(playerSchema)
            && playerSchema.isDeath()
            && room === playerSchema.getPrivate(ActionsConst.DEATH.PRIVATE_DATA.PLAYER_DEATH_EVENT)?.room;
    }

    /**
     * @param {Object} event
     * @returns {boolean}
     */
    isStillDead(event)
    {
        return Boolean(event.room.activePlayerBySessionId(event.targetSchema.sessionId, event.room.roomId))
            && event.targetSchema.isDeath();
    }

    /**
     * @param {Object} event
     * @returns {Promise<boolean>}
     */
    async resolveDeath(event)
    {
        let playerSchema = event.targetSchema;
        if(!this.isStillDead(event) || playerSchema.getPrivate(ActionsConst.DEATH.PRIVATE_DATA.DEATH_RESOLVING)){
            return false;
        }
        playerSchema.setPrivate(ActionsConst.DEATH.PRIVATE_DATA.DEATH_RESOLVING, true);
        let isResolved = false;
        try {
            isResolved = await this.runDeathResolution(event);
        } catch(error) {
            Logger.error(
                'Death resolution error, the revive can be resolved again.',
                playerSchema.player_id,
                error.message
            );
        }
        playerSchema.setPrivate(ActionsConst.DEATH.PRIVATE_DATA.DEATH_RESOLVING, false);
        if(!isResolved && this.autoReviveEnabled){
            this.scheduleDeathTimer(
                event,
                ActionsConst.DEATH.DEFAULTS.REVIVE_RETRY_MS,
                async () => await this.resolveDeath(event)
            );
        }
        return isResolved;
    }

    /**
     * @param {Object} event
     * @returns {Promise<boolean>}
     */
    async runDeathResolution(event)
    {
        let playerSchema = event.targetSchema;
        if(
            this.teleportEnabled
            && !this.findRestorationItem(playerSchema)
            && Date.now() < playerSchema.getPrivate(ActionsConst.DEATH.PRIVATE_DATA.REVIVE_HOLD_UNTIL)
        ){
            return this.scheduleDeathTimer(
                event,
                ActionsConst.DEATH.DEFAULTS.REVIVE_HOLD_CHECK_MS,
                async () => await this.resolveDeath(event)
            );
        }
        await this.events.emit('reldens.playerReviveBefore', event);
        if(!this.teleportEnabled){
            return await event.revivePlayerCallback();
        }
        let restorationItem = this.findRestorationItem(playerSchema);
        if(restorationItem && this.isRestorationItemUsed(playerSchema)){
            if(await playerSchema.inventory.manager.decreaseItemQty(
                restorationItem.getInventoryId(),
                InventoryConst.CONSUMED_ITEM_QTY
            )){
                return await event.revivePlayerCallback();
            }
            Logger.warning(
                'Restoration item not consumed (a locked inventory), the player revives in the town room.',
                playerSchema.player_id,
                this.restorationItemKey
            );
        }
        return await this.reviveInTown(event);
    }

    /**
     * @param {Object} playerSchema
     * @returns {Object|boolean}
     */
    findRestorationItem(playerSchema)
    {
        let inventoryManager = playerSchema.inventory?.manager;
        if(!this.restorationItemKey || !inventoryManager){
            return false;
        }
        let restorationItem = inventoryManager.findItemByKey(this.restorationItemKey);
        if(0 < Number(restorationItem?.qty)){
            return restorationItem;
        }
        return false;
    }

    /**
     * @param {Object} event
     * @returns {Promise<boolean>}
     */
    async reviveInTown(event)
    {
        let playerSchema = event?.targetSchema;
        if(!playerSchema){
            return false;
        }
        let relocator = new PlayerRelocator(event.room);
        if(this.townRoom.roomName === event.room.roomName){
            await relocator.relocate(event.targetClient, playerSchema, this.townRoom.roomName);
            return await event.revivePlayerCallback();
        }
        playerSchema.stats[event.affectedProperty] = playerSchema.statsBase[event.affectedProperty];
        await event.room.savePlayerStats(playerSchema, event.targetClient);
        event.targetClient.send('*', {act: GameConst.REVIVED, t: playerSchema.sessionId});
        if(await relocator.relocate(event.targetClient, playerSchema, this.townRoom.roomName)){
            return true;
        }
        return await event.revivePlayerCallback();
    }

}

module.exports.PlayerDeathRelocator = PlayerDeathRelocator;
