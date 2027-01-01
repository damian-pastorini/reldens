/**
 *
 * Reldens - InventoryMessageActions
 *
 * Handles all inventory-related message actions from clients.
 * Processes trade requests, item usage, equipment, and inventory modifications. An equipped item is unequipped before
 * it is trashed, so its modifiers and its equip effects (like a skin) are reverted. The actions refused by the player
 * state (dead, disabled or trading) are checked by the InventoryActionsGuard, and an invite accepted from a starter
 * that can not start a trade (dead with server/players/exchanges/allowWhileDead off, or disabled) is refused and
 * consumed. A declined invite is consumed, each invite time out only ends its own invite, and a trade action with the
 * partner gone cancels the exchange before any sub action. A trade action is accepted only from the two players of the
 * exchange, and an invite is accepted once. A player that accepts an invite drops its own pending invite, so that old
 * invite can never be accepted or declined later to join or cancel the new trade. Both players are checked again after
 * the active exchanges cancel, so a player that joined another exchange meanwhile (two invites accepted at once)
 * refuses the new one and its invite is consumed, the trade it joined is never replaced. Only a started trade (its
 * inventories set) is cancelled: an invite that never started (declined, timed out, refused at the accept or dropped)
 * only ends the invite, and a close of a trade already cancelled cancels nothing again, so the exchange cancel events
 * fire once per started trade (ISSUE #656). A trade closed by the server (no client: the player removed from the room
 * or its exchanges cancelled) closes the trade box on both clients, the one closed by a player closes it on the partner
 * client. A started trade that ends fires the @reldens/items-system ExchangePlatform FINALIZED (finalized) or
 * BEFORE_CANCEL (closed by a player or by the server, replaced by a new trade, the partner gone) on the room events
 * manager (the server one, given to the platform as eventsManager), where the actions plugin tells a dead player its
 * death revive box again. A finalized trade is dropped from both players, so the trade
 * box close each client sends after it closes nothing on the partner and cancels no finished trade.
 *
 */

const { Processor } = require('./exchange/processor');
const { ExchangeUpdateSender } = require('./exchange/exchange-update-sender');
const { InventoryActionsGuard } = require('./inventory-actions-guard');
const { KeyedOperationsLock } = require('../../game/server/memory/keyed-operations-lock');
const { GameConst } = require('../../game/constants');
const { ObjectsConst } = require('../../objects/constants');
const { InventoryConst } = require('../constants');
const { Logger, sc } = require('@reldens/utils');
const { ExchangePlatform } = require('@reldens/items-system');

/**
 * @typedef {import('@colyseus/core').Client} Client
 * @typedef {import('../../rooms/server/scene').RoomScene} RoomScene
 */
class InventoryMessageActions
{

    /**
     * @param {boolean} newExchangeCancelsActive
     * @param {boolean} exchangesAllowedWhileDead
     */
    constructor(newExchangeCancelsActive, exchangesAllowedWhileDead)
    {
        /** @type {KeyedOperationsLock} */
        this.equipLock = new KeyedOperationsLock();
        /** @type {boolean} */
        this.newExchangeCancelsActive = newExchangeCancelsActive;
        /** @type {InventoryActionsGuard} */
        this.actionsGuard = new InventoryActionsGuard(exchangesAllowedWhileDead);
    }

    /**
     * @param {Client} client
     * @param {Object} data
     * @param {RoomScene} room
     * @param {Object} playerSchema
     * @returns {Promise<boolean|void>}
     */
    async executeMessageActions(client, data, room, playerSchema)
    {
        if(!sc.isString(sc.get(data, 'act', false))){
            return false;
        }
        if(GameConst.CLOSE_UI_ACTION === data.act){
            if(this.actionsGuard.isRefusedTradeBoxClose(data.id, playerSchema)){
                return false;
            }
            return this.closeTradeAction(client, data, room, playerSchema);
        }
        if(
            0 !== data.act.indexOf(InventoryConst.ACTIONS.PREFIX)
            || this.actionsGuard.isRefusedForInactivePlayer(data.act, playerSchema)
            || this.actionsGuard.isRefusedWhileTrading(data.act, playerSchema)
        ){
            return false;
        }
        if(InventoryConst.ACTIONS.TRADE_START === data.act){
            this.tryExchangeStart(client, data, room, playerSchema);
            return true;
        }
        if(InventoryConst.ACTIONS.TRADE_ACCEPTED === data.act){
            if('1' === data.value){
                await this.startExchange(client, data, room, playerSchema);
                return true;
            }
            this.declineExchange(data, room, playerSchema);
            return true;
        }
        if(InventoryConst.ACTIONS.TRADE_ACTION === data.act){
            await this.runTradeAction(client, data, room, playerSchema);
            return true;
        }
        if(InventoryConst.ACTIONS.REMOVE === data.act){
            try {
                await playerSchema.inventory.manager.removeItem(data.idx);
            } catch(error) {
                Logger.error('Remove item error.', playerSchema.player_id, data.idx, error.message);
                return false;
            }
            return true;
        }
        if(InventoryConst.ACTIONS.USE === data.act){
            if(!sc.hasOwn(playerSchema.inventory.manager.items, data.idx)){
                Logger.info('Cannot use item, key not found: '+data.idx);
                return false;
            }
            if(!sc.isFunction(playerSchema.inventory.manager.items[data.idx].use)){
                Logger.info('Cannot use item, the item is not usable: '+data.idx);
                return false;
            }
            try {
                await playerSchema.inventory.manager.items[data.idx].use(playerSchema);
            } catch(error) {
                Logger.error('Use item error.', playerSchema.player_id, data.idx, error.message);
                return false;
            }
        }
        if(InventoryConst.ACTIONS.EQUIP === data.act){
            return await this.queueEquipAction(playerSchema, data);
        }
        return true;
    }

    /**
     * @param {Object} playerSchema
     * @param {Object} data
     * @returns {Promise<boolean>}
     */
    async queueEquipAction(playerSchema, data)
    {
        return await this.equipLock.queue(playerSchema.player_id, async () => {
            try {
                return await this.executeEquipAction(playerSchema, data);
            } catch(error) {
                Logger.error('Equip item error.', playerSchema.player_id, data.idx, error.message);
                return false;
            }
        });
    }

    /**
     * @param {Client} client
     * @param {Object} data
     * @param {Object} room
     * @param {Object} playerSchema
     * @returns {boolean}
     */
    closeTradeAction(client, data, room, playerSchema)
    {
        let ownerA = playerSchema.tradeInProgress?.inventories['A']?.owner.sessionId;
        let ownerB = playerSchema.tradeInProgress?.inventories['B']?.owner.sessionId;
        let partnerSessionId = playerSchema.sessionId === ownerA ? ownerB : ownerA;
        this.sendCloseUIMessage(partnerSessionId, playerSchema.sessionId, room);
        if(!client){
            this.sendCloseUIMessage(playerSchema.sessionId, partnerSessionId, room);
        }
        if(playerSchema.tradeInProgress?.inventories?.A){
            playerSchema.tradeInProgress.cancelExchange();
        }
        playerSchema.tradeInvitedSessionId = false;
        return true;
    }

    /**
     * @param {string} closeOnSessionId
     * @param {string} tradePartnerSessionId
     * @param {Object} room
     */
    sendCloseUIMessage(closeOnSessionId, tradePartnerSessionId, room)
    {
        if(!closeOnSessionId || !tradePartnerSessionId){
            return;
        }
        let closeOnClient = this.fetchClientBySessionId(room, closeOnSessionId);
        if(!closeOnClient){
            return;
        }
        closeOnClient.send('*', {act: GameConst.CLOSE_UI_ACTION, id: 'trade' + tradePartnerSessionId});
    }

    /**
     * @param {Object} room
     * @param {string} sessionId
     * @returns {Client|undefined}
     */
    fetchClientBySessionId(room, sessionId)
    {
        return room.activePlayerBySessionId(sessionId, room.roomId)?.client;
    }

    /**
     * @param {Client} client
     * @param {Object} data
     * @param {Object} room
     * @param {Object} playerSchema
     * @returns {boolean}
     */
    tryExchangeStart(client, data, room, playerSchema)
    {
        if(playerSchema.sessionId === data.id){
            Logger.info('The player is trying to trade with himself.', playerSchema.sessionId, data);
            return false;
        }
        if(Processor.isNewExchangeRefused(
            [playerSchema, room.playerBySessionIdFromState(data.id)],
            this.newExchangeCancelsActive
        )){
            return false;
        }
        if(playerSchema.tradeInProgress?.inventories?.A){
            playerSchema.tradeInProgress.cancelExchange();
        }
        playerSchema.tradeInProgress = new ExchangePlatform({
            eventsManager: room.events,
            exchangeInitializerId: playerSchema.sessionId
        });
        let toPlayerClient = this.fetchClientBySessionId(room, data.id);
        if(!toPlayerClient){
            Logger.error('Player client not found.', toPlayerClient, data);
            return false;
        }
        let sendData = {
            act: InventoryConst.ACTIONS.TRADE_START,
            listener: 'trade',
            from: playerSchema.playerName,
            id: playerSchema.sessionId,
        };
        let awaitTrade = room.config.get('client/trade/players/awaitTimeOut', true);
        if(awaitTrade){
            let invitedExchange = playerSchema.tradeInProgress;
            setTimeout(() => {
                if(
                    invitedExchange !== playerSchema.tradeInProgress
                    || (invitedExchange.inventories?.A && invitedExchange.inventories?.B)
                ){
                    return true;
                }
                playerSchema.tradeInvitedSessionId = false;
                return false;
            }, room.config.get('client/trade/players/timeOut', 5000));
        }
        playerSchema.tradeInvitedSessionId = data.id;
        toPlayerClient.send('*', sendData);
        return true;
    }

    /**
     * @param {Client} client
     * @param {Object} data
     * @param {Object} room
     * @param {Object} playerSchema
     * @returns {Promise<boolean>}
     */
    async startExchange(client, data, room, playerSchema)
    {
        let exchangeStarterClient = this.fetchClientBySessionId(room, data.id);
        if(!exchangeStarterClient){
            Logger.warning('Missing starter client to start exchange. Session ID: '+data.id);
            return false;
        }
        let exchangeStarterPlayer = room.playerBySessionIdFromState(data.id);
        if(!exchangeStarterPlayer){
            Logger.warning('Start exchange error, starter player is not in the room anymore. Session ID: '+data.id);
            return false;
        }
        if(playerSchema.sessionId !== exchangeStarterPlayer.tradeInvitedSessionId){
            Logger.warning('Start exchange error, player was not invited. Session ID: '+playerSchema.sessionId);
            return false;
        }
        exchangeStarterPlayer.tradeInvitedSessionId = false;
        let invitedExchange = exchangeStarterPlayer.tradeInProgress;
        let exchangePlayers = [exchangeStarterPlayer, playerSchema];
        if(
            this.actionsGuard.isRefusedForInactivePlayer(InventoryConst.ACTIONS.TRADE_START, exchangeStarterPlayer)
            || Processor.isNewExchangeRefused(exchangePlayers, this.newExchangeCancelsActive)
        ){
            return false;
        }
        await Processor.cancelActiveExchanges(room, exchangePlayers, this.newExchangeCancelsActive);
        if(
            invitedExchange !== exchangeStarterPlayer.tradeInProgress
            || 0 < Processor.fetchPlayersInExchange(exchangePlayers).length
        ){
            Logger.info('Start exchange cancelled, a player started or joined another exchange. Session ID: '+data.id);
            return false;
        }
        playerSchema.tradeInvitedSessionId = false;
        invitedExchange.exchangeInitializerId = exchangeStarterPlayer.sessionId;
        invitedExchange.initializeExchangeBetween({
            inventoryA: exchangeStarterPlayer.inventory.manager,
            inventoryB: playerSchema.inventory.manager
        });
        // both players will use the same exchange platform instance, if one cancel the request the other will get it:
        playerSchema.tradeInProgress = invitedExchange;
        // both players require the data:
        ExchangeUpdateSender.send(exchangeStarterPlayer, playerSchema, exchangeStarterClient);
        ExchangeUpdateSender.send(playerSchema, exchangeStarterPlayer, client);
        return true;
    }

    /**
     * @param {Object} data
     * @param {Object} room
     * @param {Object} playerSchema
     * @returns {boolean}
     */
    declineExchange(data, room, playerSchema)
    {
        let exchangeStarterPlayer = room.playerBySessionIdFromState(data.id);
        if(!exchangeStarterPlayer || playerSchema.sessionId !== exchangeStarterPlayer.tradeInvitedSessionId){
            return false;
        }
        exchangeStarterPlayer.tradeInvitedSessionId = false;
        return true;
    }

    /**
     * @param {Client} client
     * @param {Object} data
     * @param {Object} room
     * @param {Object} playerSchema
     * @returns {Promise<boolean>}
     */
    async runTradeAction(client, data, room, playerSchema)
    {
        let subActionParam = sc.get(data, ObjectsConst.TRADE_ACTIONS.SUB_ACTION, false);
        let subActionCallback = this.mapSubAction(subActionParam);
        if(!sc.isFunction(subActionCallback)){
            Logger.critical('Missing mapped sub-action: "'+(subActionParam || 'false')+'".');
            return false;
        }
        if(!playerSchema.tradeInProgress?.inventories?.A){
            Logger.warning('Run trade error, no trade in progress. Session ID: '+playerSchema.sessionId);
            return false;
        }
        let exchangeStarterClient = this.fetchClientBySessionId(room, data.id);
        let exchangeStarterPlayer = room.playerBySessionIdFromState(data.id);
        if(!exchangeStarterClient || !exchangeStarterPlayer){
            Logger.error('Run trade error, the trade partner is not in the room anymore, trade cancelled.', data.id);
            playerSchema.tradeInProgress.cancelExchange();
            return false;
        }
        if(
            playerSchema.sessionId === exchangeStarterPlayer.sessionId
            || exchangeStarterPlayer.tradeInProgress !== playerSchema.tradeInProgress
        ){
            Logger.warning('Run trade refused, the given player is not the trade partner.', data.id);
            return false;
        }
        let inventoryKey = playerSchema.tradeInProgress.exchangeInitializerId === playerSchema.sessionId ? 'A' : 'B';
        let subActionResult = await subActionCallback({
            transaction: playerSchema.tradeInProgress,
            data,
            inventoryKey
        });
        if(false === subActionResult && ObjectsConst.TRADE_ACTIONS.CONFIRM !== subActionParam){
            Logger.error('Exchange sub-action error.', playerSchema.tradeInProgress.lastError.message);
            return false;
        }
        let isTradeEnd = true === subActionResult && ObjectsConst.TRADE_ACTIONS.CONFIRM === subActionParam;
        ExchangeUpdateSender.send(exchangeStarterPlayer, playerSchema, exchangeStarterClient, isTradeEnd);
        ExchangeUpdateSender.send(playerSchema, exchangeStarterPlayer, client, isTradeEnd);
        if(isTradeEnd){
            exchangeStarterPlayer.tradeInProgress = null;
            playerSchema.tradeInProgress = null;
        }
        return true;
    }

    /**
     * @param {string|boolean} subAction
     * @returns {function(Object): Promise<boolean>|boolean}
     */
    mapSubAction(subAction)
    {
        if(false === subAction || '' === subAction){
            return false;
        }
        let map = {};
        map[ObjectsConst.TRADE_ACTIONS.ADD] = (props) => Processor.add(props);
        map[ObjectsConst.TRADE_ACTIONS.REMOVE] = (props) => Processor.remove(props);
        map[ObjectsConst.TRADE_ACTIONS.CONFIRM] = (props) => Processor.updatePlayerConfirmation(props, true);
        map[ObjectsConst.TRADE_ACTIONS.DISCONFIRM] = (props) => Processor.updatePlayerConfirmation(props, false);
        return sc.get(map, subAction, false);
    }

    /**
     * @param {Object} playerSchema
     * @param {Object} data
     * @returns {Promise<boolean>}
     */
    async executeEquipAction(playerSchema, data)
    {
        if(!sc.hasOwn(playerSchema.inventory.manager.items, data.idx)){
            Logger.info('Cannot equip item, key not found: '+data.idx);
            return false;
        }
        let item = playerSchema.inventory.manager.items[data.idx];
        if(!sc.isFunction(item.equip)){
            Logger.info('Cannot equip item, the item is not an equipment: '+data.idx);
            return false;
        }
        return await playerSchema.inventory.manager.toggleEquip(item);
    }

}

module.exports.InventoryMessageActions = InventoryMessageActions;
