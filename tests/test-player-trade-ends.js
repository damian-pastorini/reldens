/**
 *
 * Reldens - Test Player Trade Ends
 *
 * Tests how a player trade of the InventoryMessageActions ends with the trade fixtures (ISSUES #583 and #615): only a
 * finalized trade confirm sends the trade end (TRADE_SHOW with isTradeEnd) to both clients and drops the trade from
 * both players, and the message actions emit no event themselves (the trade end is told by the @reldens/items-system
 * ExchangePlatform FINALIZED and BEFORE_CANCEL, ISSUE #585, covered in test-death-revive-exchange-ends); the trade box
 * close each client sends after the finalize, and a server close of a finalized trade, close nothing on the partner and
 * cancel nothing; a server close of a pending invite (only the inviter inventory set) cancels it; a player close
 * cancels only its started trade, from the A or the B side ("trade" plus its
 * current partner session ID), and a player close with no trade, of a pending invite, of another player box (an old
 * trade or an invite box) or with an old prefix, a bare, own, numeric or missing ID changes nothing and keeps the
 * pending invite (ISSUE #618); the real InventoryPlugin listeners of the player removal and of the exchanges cancel skip a
 * player whose trade was finalized; a new trade started after the finalize cancels nothing and invites the partner, a
 * new invite accepted by a player whose trade was finalized cancels nothing and starts the new trade, and a decline of
 * an invite whose starter trade was finalized only drops the invite.
 *
 */

const { BaseTest } = require('./base-test');
const { PlayerTradeBuilder } = require('./fixtures/player-trade-builder');
const { InventoryMessageActions } = require('../lib/inventory/server/message-actions');
const { InventoryConst } = require('../lib/inventory/constants');
const { ObjectsConst } = require('../lib/objects/constants');
const { GameConst } = require('../lib/game/constants');
const { ExchangePlatform } = require('@reldens/items-system');

class TestPlayerTradeEnds extends BaseTest
{

    constructor(config)
    {
        super(config);
        this.tradeBuilder = new PlayerTradeBuilder();
    }

    createTradeActionSetup(finalizeResult)
    {
        let setup = {sentMessages: [], emittedEvents: [], cancelledExchanges: []};
        setup.trade = this.tradeBuilder.createTradeInProgress([], setup.cancelledExchanges);
        setup.trade.inventories = {
            A: {owner: {sessionId: 'session1'}, items: {}},
            B: {owner: {sessionId: 'session2'}, items: {}}
        };
        setup.trade.exchangeInitializerId = 'session1';
        setup.trade.confirmExchange = async () => true;
        setup.trade.finalizeExchange = async () => finalizeResult;
        setup.trade.pushForExchange = async () => true;
        setup.starter = this.tradeBuilder.createTradePlayer('session1', setup.trade);
        setup.invited = this.tradeBuilder.createTradePlayer('session2', setup.trade);
        setup.room = this.tradeBuilder.createTradeRoom(setup.starter, setup.sentMessages, setup.emittedEvents);
        setup.client = {send: (type, message) => setup.sentMessages.push(message)};
        setup.messageActions = new InventoryMessageActions();
        setup.runTradeAction = async (subAction) => await setup.messageActions.runTradeAction(
            setup.client,
            {act: InventoryConst.ACTIONS.TRADE_ACTION, sub: subAction, id: 'session1', itemId: 'item-1', qty: 1},
            setup.room,
            setup.invited
        );
        return setup;
    }

    async createFinalizedSetup()
    {
        let setup = this.createTradeActionSetup(true);
        await setup.runTradeAction(ObjectsConst.TRADE_ACTIONS.CONFIRM);
        setup.starter.tradeInvitedSessionId = 'session3';
        setup.invited.tradeInvitedSessionId = 'session4';
        return setup;
    }

    async testOnlyAFinalizedTradeActionSendsTheTradeEnd()
    {
        let testTitle = 'only a finalized trade confirm sends the trade end to both clients and drops the trade from both,'
            +' the message actions emit nothing themselves (ISSUES #583, #585 and #615)';
        await this.test(testTitle, async () => {
            let actionCases = [
                {subAction: ObjectsConst.TRADE_ACTIONS.CONFIRM, finalizeResult: true, isTradeEnd: true},
                {subAction: ObjectsConst.TRADE_ACTIONS.CONFIRM, finalizeResult: false, isTradeEnd: false},
                {subAction: ObjectsConst.TRADE_ACTIONS.ADD, finalizeResult: true, isTradeEnd: false}
            ];
            for(let actionCase of actionCases){
                let setup = this.createTradeActionSetup(actionCase.finalizeResult);
                let keptTrade = actionCase.isTradeEnd ? null : setup.trade;
                this.assert.deepStrictEqual(
                    [
                        await setup.runTradeAction(actionCase.subAction),
                        setup.sentMessages.map(message => [message.act, message.isTradeEnd]),
                        setup.emittedEvents,
                        [setup.starter.tradeInProgress, setup.invited.tradeInProgress],
                        setup.cancelledExchanges
                    ],
                    [
                        true,
                        [
                            [InventoryConst.ACTIONS.TRADE_SHOW, actionCase.isTradeEnd],
                            [InventoryConst.ACTIONS.TRADE_SHOW, actionCase.isTradeEnd]
                        ],
                        [],
                        [keptTrade, keptTrade],
                        []
                    ],
                    'Sub action: '+actionCase.subAction+', finalized: '+actionCase.finalizeResult
                );
            }
        });
    }

    async testTheClosesAfterTheFinalizeEndNoTradeAgain()
    {
        let testTitle = 'the trade box close of each client and a server close after the finalize close nothing on the'
            +' partner, cancel nothing and emit nothing (ISSUES #585 and #615)';
        await this.test(testTitle, async () => {
            for(let isServerClose of [false, true]){
                let setup = await this.createFinalizedSetup();
                this.assert.deepStrictEqual(
                    [
                        this.closeBothTradeBoxes(setup, isServerClose),
                        setup.sentMessages.length,
                        setup.emittedEvents.length,
                        setup.cancelledExchanges,
                        [setup.starter.tradeInvitedSessionId, setup.invited.tradeInvitedSessionId]
                    ],
                    [[true, true], 2, 0, [], [false, false]],
                    'Server close: '+isServerClose
                );
            }
        });
    }

    closeBothTradeBoxes(setup, isServerClose)
    {
        let closeResults = [];
        for(let closingPlayer of [setup.invited, setup.starter]){
            let partnerSessionId = setup.starter === closingPlayer ? 'session2' : 'session1';
            closeResults.push(setup.messageActions.closeTradeAction(
                isServerClose ? false : setup.client,
                {act: GameConst.CLOSE_UI_ACTION, id: 'trade'+partnerSessionId},
                setup.room,
                closingPlayer
            ));
        }
        return closeResults;
    }

    async testAServerCloseOfAPendingInviteTellsNoTradeEnd()
    {
        let testTitle = 'a server close of a pending invite (only the inviter inventory set) cancels it, sends no close'
            +' and emits nothing (ISSUES #585 and #615)';
        await this.test(testTitle, async () => {
            let setup = this.createTradeActionSetup(false);
            setup.trade.inventories = {A: {owner: {sessionId: 'session1'}}};
            setup.starter.tradeInvitedSessionId = 'session2';
            this.assert.deepStrictEqual(
                [
                    setup.messageActions.closeTradeAction(false, {}, setup.room, setup.starter),
                    setup.sentMessages,
                    setup.emittedEvents,
                    setup.cancelledExchanges,
                    setup.starter.tradeInvitedSessionId
                ],
                [true, [], [], [true], false]
            );
        });
    }

    async closeTradeBox(closingSessionId, ownersSessionIds, closeData)
    {
        let setup = this.createTradeActionSetup(false);
        setup.trade.inventories = {};
        for(let inventoryKey of Object.keys(ownersSessionIds || {})){
            setup.trade.inventories[inventoryKey] = {owner: {sessionId: ownersSessionIds[inventoryKey]}};
        }
        let closingPlayer = this.tradeBuilder.createTradePlayer(closingSessionId, ownersSessionIds && setup.trade);
        closingPlayer.tradeInvitedSessionId = 'session9';
        return [
            await setup.messageActions.executeMessageActions(setup.client, closeData, setup.room, closingPlayer),
            setup.sentMessages,
            setup.cancelledExchanges,
            setup.emittedEvents,
            closingPlayer.tradeInvitedSessionId
        ];
    }

    async testOnlyTheStartedTradeBoxCloseEndsTheTrade()
    {
        let testTitle = 'the player close of its started trade box cancels it once from the A and the B side, the partner'
            +' gets the close and the message actions emit nothing (ISSUES #585 and #618)';
        await this.test(testTitle, async () => {
            let startedTrade = {A: 'session1', B: 'session2'};
            this.assert.deepStrictEqual(
                [
                    await this.closeTradeBox('session1', startedTrade, {act: GameConst.CLOSE_UI_ACTION, id: 'tradesession2'}),
                    await this.closeTradeBox('session2', startedTrade, {act: GameConst.CLOSE_UI_ACTION, id: 'tradesession1'})
                ],
                [
                    [true, [{act: GameConst.CLOSE_UI_ACTION, id: 'tradesession1'}], [true], [], false],
                    [true, [{act: GameConst.CLOSE_UI_ACTION, id: 'tradesession2'}], [true], [], false]
                ]
            );
        });
    }

    async testAnyOtherTradeBoxCloseChangesNothing()
    {
        let testTitle = 'a player close with no trade, of a pending invite, of another player box or with a wrong or'
            +' missing ID sends, cancels and tells nothing and keeps the invite (ISSUE #618)';
        await this.test(testTitle, async () => {
            let startedTrade = {A: 'session1', B: 'session2'};
            let refusedCloses = [
                ['session1', false, {act: GameConst.CLOSE_UI_ACTION, id: 'tradesession2'}],
                ['session1', {A: 'session1'}, {act: GameConst.CLOSE_UI_ACTION, id: 'tradesession2'}],
                ['session1', startedTrade, {act: GameConst.CLOSE_UI_ACTION, id: 'tradesession3'}],
                ['session2', {A: 'session3', B: 'session2'}, {act: GameConst.CLOSE_UI_ACTION, id: 'tradesession1'}],
                ['session1', startedTrade, {act: GameConst.CLOSE_UI_ACTION, id: 'trade-session2'}],
                ['session1', startedTrade, {act: GameConst.CLOSE_UI_ACTION, id: 'trade'}],
                ['session1', startedTrade, {act: GameConst.CLOSE_UI_ACTION, id: 'tradesession1'}],
                ['session1', startedTrade, {act: GameConst.CLOSE_UI_ACTION, id: 2}],
                ['session1', startedTrade, {act: GameConst.CLOSE_UI_ACTION}]
            ];
            let closeResults = [];
            for(let refusedClose of refusedCloses){
                closeResults.push(await this.closeTradeBox(...refusedClose));
            }
            this.assert.deepStrictEqual(closeResults, refusedCloses.map(() => [false, [], [], [], 'session9']));
        });
    }

    async testThePluginListenersSkipAFinalizedTrade()
    {
        let testTitle = 'the inventory plugin player removal and exchanges cancel listeners skip a player whose trade'
            +' was finalized (ISSUE #615)';
        await this.test(testTitle, async () => {
            let listeners = await this.tradeBuilder.createInventoryPluginListeners({});
            for(let eventKey of ['reldens.removePlayerBefore', 'reldens.cancelPlayerExchanges']){
                let setup = await this.createFinalizedSetup();
                this.assert.deepStrictEqual(
                    [
                        listeners[eventKey]({room: setup.room, playerSchema: setup.starter}),
                        setup.sentMessages.length,
                        setup.emittedEvents.length,
                        setup.cancelledExchanges
                    ],
                    [false, 2, 0, []],
                    'Event: '+eventKey
                );
            }
        });
    }

    async testANewTradeStartAfterTheFinalizeCancelsNothing()
    {
        let testTitle = 'a new trade started after the finalize cancels nothing, creates the new exchange and invites'
            +' the partner (ISSUE #615)';
        await this.test(testTitle, async () => {
            let setup = await this.createFinalizedSetup();
            setup.room.config = {
                get: (path, defaultValue) => 'client/trade/players/awaitTimeOut' === path ? false : defaultValue
            };
            let started = setup.messageActions.tryExchangeStart(
                setup.client,
                {act: InventoryConst.ACTIONS.TRADE_START, id: 'session2'},
                setup.room,
                setup.starter
            );
            this.assert.deepStrictEqual(
                [
                    started,
                    setup.starter.tradeInProgress instanceof ExchangePlatform,
                    setup.starter.tradeInProgress.exchangeInitializerId,
                    setup.starter.tradeInvitedSessionId,
                    setup.cancelledExchanges,
                    setup.sentMessages.slice(2).map(message => [message.act, message.id])
                ],
                [true, true, 'session1', 'session2', [], [[InventoryConst.ACTIONS.TRADE_START, 'session1']]]
            );
        });
    }

    async testANewInviteAcceptedAfterTheFinalizeStartsTheNewTrade()
    {
        let testTitle = 'a new invite accepted by a player whose trade was finalized cancels nothing and starts the new'
            +' trade between both players (ISSUE #615)';
        await this.test(testTitle, async () => {
            let setup = await this.createFinalizedSetup();
            let initializedExchanges = [];
            let newTrade = this.tradeBuilder.createTradeInProgress(initializedExchanges, setup.cancelledExchanges);
            setup.starter.tradeInProgress = newTrade;
            setup.starter.tradeInvitedSessionId = 'session2';
            this.assert.deepStrictEqual(
                [
                    await setup.messageActions.startExchange(
                        setup.client,
                        this.tradeBuilder.acceptData,
                        setup.room,
                        setup.invited
                    ),
                    setup.invited.tradeInProgress === newTrade,
                    [setup.starter.tradeInvitedSessionId, setup.invited.tradeInvitedSessionId],
                    initializedExchanges.length,
                    setup.cancelledExchanges,
                    setup.sentMessages.length,
                    setup.emittedEvents.length
                ],
                [true, true, [false, false], 1, [], 4, 0]
            );
        });
    }

    async testADeclineOfAFinalizedStarterOnlyDropsTheInvite()
    {
        let testTitle = 'a decline of an invite whose starter trade was finalized only drops the invite (ISSUE #615)';
        await this.test(testTitle, async () => {
            let setup = await this.createFinalizedSetup();
            setup.starter.tradeInvitedSessionId = 'session2';
            this.assert.deepStrictEqual(
                [
                    setup.messageActions.declineExchange({id: 'session1'}, setup.room, setup.invited),
                    setup.starter.tradeInvitedSessionId,
                    setup.cancelledExchanges,
                    setup.sentMessages.length,
                    setup.emittedEvents.length
                ],
                [true, false, [], 2, 0]
            );
        });
    }

}

module.exports.TestPlayerTradeEnds = TestPlayerTradeEnds;
