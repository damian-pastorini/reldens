/**
 *
 * Reldens - PlayerTradeBuilder
 *
 * Builds the player trade fixtures of the inventory message actions tests: a trade room that finds the given starter
 * player and the clients (recording their sent messages) and records its emitted events, a trade player with
 * its inventory manager lock and its state (active by default, read by isDeath and isDisabled as the Player schema
 * does; with no trade in progress property when it has no trade, like a player schema before its first trade), a
 * pending trade (exchange platform) that records its initialize and cancel calls, and the accept setup: the starter
 * (session1, in the given state) invited session2 to its pending trade, and the accept runs the message actions
 * created with the given new exchange cancel and allow while dead options. The inventory plugin listeners are the ones
 * a real InventoryPlugin attaches with the given config values (one listener per event key, as the plugin attaches).
 *
 */

const { GameplayPlayerBuilder } = require('./gameplay-player-builder');
const { InventoryPlugin } = require('../../lib/inventory/server/plugin');
const { InventoryMessageActions } = require('../../lib/inventory/server/message-actions');
const { InventoryConst } = require('../../lib/inventory/constants');
const { GameConst } = require('../../lib/game/constants');

class PlayerTradeBuilder
{

    constructor()
    {
        this.acceptData = {act: InventoryConst.ACTIONS.TRADE_ACCEPTED, value: '1', id: 'session1'};
    }

    /**
     * @param {Object} configValues
     * @returns {Promise<Object<string, Function>>}
     */
    async createInventoryPluginListeners(configValues)
    {
        let listeners = {};
        await new InventoryPlugin().setup({
            config: GameplayPlayerBuilder.createConfigManager(configValues),
            events: {on: (eventKey, callback) => listeners[eventKey] = callback},
            dataServer: {getEntity: () => ({}), entityManager: {get: () => ({})}}
        });
        return listeners;
    }

    /**
     * @param {Array<string>} lockedSessionIds
     * @param {boolean} newExchangeCancelsActive
     * @param {boolean} [exchangesAllowedWhileDead]
     * @param {number|string} [starterState]
     * @returns {Object}
     */
    createAcceptSetup(
        lockedSessionIds,
        newExchangeCancelsActive,
        exchangesAllowedWhileDead = false,
        starterState = GameConst.STATUS.ACTIVE
    ){
        let setup = {sentMessages: [], initializedExchanges: [], cancelledExchanges: [], emittedEvents: []};
        setup.tradeInProgress = this.createTradeInProgress(setup.initializedExchanges, setup.cancelledExchanges);
        setup.starterPlayer = this.createTradePlayer(
            'session1',
            setup.tradeInProgress,
            -1 !== lockedSessionIds.indexOf('session1'),
            starterState
        );
        setup.starterPlayer.tradeInvitedSessionId = 'session2';
        setup.invitedPlayer = this.createTradePlayer('session2', false, -1 !== lockedSessionIds.indexOf('session2'));
        setup.room = this.createTradeRoom(setup.starterPlayer, setup.sentMessages, setup.emittedEvents);
        setup.client = {send: (type, message) => setup.sentMessages.push(message)};
        setup.messageActions = new InventoryMessageActions(newExchangeCancelsActive, exchangesAllowedWhileDead);
        setup.accept = async () => await setup.messageActions.startExchange(
            setup.client,
            this.acceptData,
            setup.room,
            setup.invitedPlayer
        );
        setup.acceptWithState = async () => [
            await setup.accept(),
            setup.starterPlayer.tradeInvitedSessionId,
            setup.cancelledExchanges,
            setup.initializedExchanges
        ];
        return setup;
    }

    /**
     * @param {Object|boolean} starterPlayer
     * @param {Array<Object>} sentMessages
     * @param {Array<Object>} [emittedEvents]
     * @returns {Object}
     */
    createTradeRoom(starterPlayer, sentMessages, emittedEvents = [])
    {
        return {
            roomId: 'room-1',
            config: {get: (path, defaultValue) => defaultValue},
            events: {
                emit: async (eventKey, eventData) => emittedEvents.push({eventKey, eventData}),
                emitSync: (eventKey, eventData) => emittedEvents.push({eventKey, eventData})
            },
            activePlayerBySessionId: () => ({client: {send: (type, message) => sentMessages.push(message)}}),
            playerBySessionIdFromState: () => starterPlayer
        };
    }

    /**
     * @param {string} sessionId
     * @param {Object|boolean} tradeInProgress
     * @param {boolean} [isLocked]
     * @param {number|string} [inState]
     * @returns {Object}
     */
    createTradePlayer(sessionId, tradeInProgress, isLocked = false, inState = GameConst.STATUS.ACTIVE)
    {
        let tradePlayer = {
            sessionId,
            playerName: 'player-'+sessionId,
            inventory: {
                manager: {items: {}, locked: isLocked},
                client: {extractItemsDataForSend: () => ({})}
            },
            isDeath: () => GameConst.STATUS.DEATH === inState,
            isDisabled: () => GameConst.STATUS.DISABLED === inState
        };
        if(tradeInProgress){
            tradePlayer.tradeInProgress = tradeInProgress;
        }
        return tradePlayer;
    }

    /**
     * @param {Array<Object>} initializedExchanges
     * @param {Array<boolean>} [cancelledExchanges]
     * @returns {Object}
     */
    createTradeInProgress(initializedExchanges, cancelledExchanges = [])
    {
        let tradeInProgress = {
            confirmations: {A: false, B: false},
            exchangeBetween: {A: {}, B: {}},
            inventories: {}
        };
        tradeInProgress.initializeExchangeBetween = (props) => {
            initializedExchanges.push(props);
            tradeInProgress.inventories = {A: {owner: {sessionId: 'session1'}}, B: {owner: {sessionId: 'session2'}}};
        };
        tradeInProgress.cancelExchange = () => cancelledExchanges.push(true);
        return tradeInProgress;
    }

}

module.exports.PlayerTradeBuilder = PlayerTradeBuilder;
