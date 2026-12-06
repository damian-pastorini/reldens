/**
 *
 * Reldens - Test Death Revive Exchange Ends
 *
 * Tests how the dead players of an exchange are told their revive box again when the exchange ends (ISSUE #585), with
 * the player trades started, confirmed, closed and declined through the real InventoryMessageActions and the trader
 * shops through the real Processor: the @reldens/items-system ExchangePlatform emits on the server events manager (the
 * setup real events manager, given as the room events to the message actions and as eventsManager to the Processor, as
 * on the server), where the BEFORE_CANCEL and FINALIZED listeners a real ActionsPlugin attaches are added the way the
 * plugin adds them (ExchangeEndsListeners: BEFORE_CANCEL prepended, removed before each case and after each test) and run the
 * DeathReviveNotifier of the notifier setup. A finalized player trade tells
 * the dead player its box (after the items moved) before the trade end update and the living player nothing, and the
 * closes sent back after the end tell nothing again; a trade closed by a player or by the server tells both dead
 * players their box once, and the close sent back by the other player (a cancel with no inventories set) tells nothing
 * again; the started trade cancelled by a new trade (newCancelsActive on) or by a trade action whose partner left, and
 * a trader shop of a dead player cancelled or finalized, tell the dead player its box once (the left partner and the
 * trader inventory have no room client); an invite never started (declined, timed out or refused at the accept of a
 * dead starter with allowWhileDead off) ends with no inventories set and tells nothing; and a trade closed while an
 * async BEFORE_CANCEL listener added before the plugin waits (ExchangePlatform.cancelExchange clears the inventories
 * right after its not awaited emit) still tells both dead players their box, since the plugin listener is prepended
 * and reads the inventories before that wait (ISSUE #657).
 *
 */

const { BaseTest } = require('./base-test');
const { DeathRelocationBuilder } = require('./fixtures/death-relocation-builder');
const { GameplayPlayerBuilder } = require('./fixtures/gameplay-player-builder');
const { ExchangeEndsListeners } = require('./fixtures/exchange-ends-listeners');
const { InventoryMessageActions } = require('../lib/inventory/server/message-actions');
const { Processor } = require('../lib/inventory/server/exchange/processor');
const { ActionsConst } = require('../lib/actions/constants');
const { InventoryConst } = require('../lib/inventory/constants');
const { ObjectsConst } = require('../lib/objects/constants');
const { GameConst } = require('../lib/game/constants');
const { ItemsEvents, RequirementsCollection, RewardsCollection } = require('@reldens/items-system');
const { sc } = require('@reldens/utils');
const { setTimeout: waitMs } = require('timers/promises');

class TestDeathReviveExchangeEnds extends BaseTest
{

    constructor(config)
    {
        super(config);
        this.deathBuilder = new DeathRelocationBuilder();
        this.exchangeEndsListeners = new ExchangeEndsListeners();
        this.itemRevive = [ActionsConst.DEATH.ACTIONS.REVIVE_MESSAGE, ActionsConst.DEATH.REVIVE_MODES.RESTORATION_ITEM];
        this.townRevive = [ActionsConst.DEATH.ACTIONS.REVIVE_MESSAGE, ActionsConst.DEATH.REVIVE_MODES.TOWN];
        this.noAwaitConfig = {'client/trade/players/awaitTimeOut': false};
    }

    /**
     * @param {Array<boolean>} [exchangesOptions]
     * @param {Object} [roomConfig]
     * @returns {Promise<Object>}
     */
    async createSetup(exchangesOptions = [true, true], roomConfig = this.noAwaitConfig)
    {
        let setup = await this.deathBuilder.createNotifierSetup({}, {restorationQty: 1});
        this.deathBuilder.startDeath(setup);
        setup.room.events = setup.events;
        this.exchangeEndsListeners.listen(setup);
        setup.clients = {};
        setup.players = {};
        setup.room.getClientById = (sessionId) => sc.get(setup.clients, sessionId, false);
        setup.room.activePlayerBySessionId = (sessionId) => sc.hasOwn(setup.clients, sessionId)
            ? {client: setup.clients[sessionId]}
            : false;
        setup.room.playerBySessionIdFromState = (sessionId) => sc.get(setup.players, sessionId, false);
        setup.room.config = {get: (path, defaultValue) => sc.get(roomConfig, path, defaultValue)};
        setup.messageActions = new InventoryMessageActions(...exchangesOptions);
        setup.dead = this.addPlayer(setup, setup.playerSchema, setup.client);
        return setup;
    }

    /**
     * @param {Object} setup
     * @param {Object} playerSchema
     * @param {Object} client
     * @returns {Object}
     */
    addPlayer(setup, playerSchema, client)
    {
        playerSchema.inventory.manager.owner = playerSchema;
        playerSchema.inventory.client = {client: {room: setup.room}, extractItemsDataForSend: () => ({})};
        setup.players[playerSchema.sessionId] = playerSchema;
        setup.clients[playerSchema.sessionId] = client;
        return playerSchema;
    }

    /**
     * @param {Object} setup
     * @param {string} sessionId
     * @param {number|string} inState
     * @returns {Object}
     */
    createPlayer(setup, sessionId, inState)
    {
        let playerSchema = GameplayPlayerBuilder.createPlayerSchema({sessionId, inState});
        playerSchema.inventory = {manager: GameplayPlayerBuilder.createInventoryManager({})};
        return this.addPlayer(setup, playerSchema, GameplayPlayerBuilder.createClient(sessionId));
    }

    /**
     * @param {Object} setup
     * @param {Object} starter
     * @param {Object} invited
     * @returns {Promise<void>}
     */
    async startTrade(setup, starter, invited)
    {
        setup.messageActions.tryExchangeStart(
            setup.clients[starter.sessionId],
            {act: InventoryConst.ACTIONS.TRADE_START, id: invited.sessionId},
            setup.room,
            starter
        );
        await setup.messageActions.startExchange(
            setup.clients[invited.sessionId],
            {act: InventoryConst.ACTIONS.TRADE_ACCEPTED, value: '1', id: starter.sessionId},
            setup.room,
            invited
        );
        setup.endedExchanges = [];
        for(let sessionId of Object.keys(setup.clients)){
            setup.clients[sessionId].sentMessages = [];
        }
    }

    /**
     * @param {Object} setup
     * @param {Object} playerSchema
     * @param {Object} partner
     * @param {string} subAction
     * @returns {Promise<boolean>}
     */
    async runTradeAction(setup, playerSchema, partner, subAction)
    {
        return await setup.messageActions.runTradeAction(
            sc.get(setup.clients, playerSchema.sessionId, false),
            {
                act: InventoryConst.ACTIONS.TRADE_ACTION,
                [ObjectsConst.TRADE_ACTIONS.SUB_ACTION]: subAction,
                id: partner.sessionId,
                itemId: 'missing-item',
                qty: 1
            },
            setup.room,
            playerSchema
        );
    }

    /**
     * @param {Object} setup
     * @param {Object|boolean} client
     * @param {Object} playerSchema
     * @param {Object} partner
     * @returns {boolean}
     */
    closeTrade(setup, client, playerSchema, partner)
    {
        return setup.messageActions.closeTradeAction(
            client,
            {act: GameConst.CLOSE_UI_ACTION, id: 'trade'+partner.sessionId},
            setup.room,
            playerSchema
        );
    }

    /**
     * @param {Object} client
     * @returns {Array<Array<string|boolean>>}
     */
    mapMessages(client)
    {
        return client.sentMessages.map(message => [
            message.act,
            sc.get(message, 'isTradeEnd', sc.get(message, 'mode', message.id))
        ]);
    }

    /**
     * @returns {Promise<Object>}
     */
    async createShopSetup()
    {
        let setup = await this.createSetup();
        let trader = {id: 'trader'};
        trader.inventory = {owner: trader, items: {}};
        setup.shop = await Processor.init({
            data: {},
            from: trader.inventory,
            to: setup.dead.inventory.manager,
            exchangeRequirementsA: new RequirementsCollection(),
            exchangeRewardsB: new RewardsCollection(),
            dropExchangeA: true,
            eventsManager: setup.events
        });
        return setup;
    }

    async testAFinalizedTradeTellsTheDeadPlayerItsBoxBeforeTheTradeEnd()
    {
        await this.test('a finalized player trade tells the dead player its box before the trade end update, the living player nothing, and the closes sent back after the end tell nothing again (ISSUE #585)', async () => {
            let setup = await this.createSetup();
            let living = this.createPlayer(setup, 'living', GameConst.STATUS.ACTIVE);
            await this.startTrade(setup, setup.dead, living);
            let results = [
                await this.runTradeAction(setup, setup.dead, living, ObjectsConst.TRADE_ACTIONS.CONFIRM),
                await this.runTradeAction(setup, living, setup.dead, ObjectsConst.TRADE_ACTIONS.CONFIRM),
                this.closeTrade(setup, setup.client, setup.dead, living),
                this.closeTrade(setup, setup.clients.living, living, setup.dead)
            ];
            let state = [
                results,
                setup.endedExchanges,
                this.mapMessages(setup.client),
                this.mapMessages(setup.clients.living)
            ];
            this.exchangeEndsListeners.remove();
            let tradeShow = InventoryConst.ACTIONS.TRADE_SHOW;
            this.assert.deepStrictEqual(state, [
                [true, true, true, true],
                [ItemsEvents.EXCHANGE.FINALIZED],
                [[tradeShow, false], this.itemRevive, [tradeShow, true]],
                [[tradeShow, false], [tradeShow, true]]
            ]);
        });
    }

    async testAClosedTradeTellsBothDeadPlayersTheirBoxOnce()
    {
        await this.test('a trade closed by a player or by the server tells both dead players their box once and the close sent back by the other player tells nothing again (ISSUE #585)', async () => {
            let closeStates = [];
            for(let isServerClose of [false, true]){
                let setup = await this.createSetup();
                let deadPartner = this.createPlayer(setup, 'session-8', GameConst.STATUS.DEATH);
                await this.startTrade(setup, setup.dead, deadPartner);
                closeStates.push([
                    this.closeTrade(setup, isServerClose ? false : setup.client, setup.dead, deadPartner),
                    this.closeTrade(setup, setup.clients['session-8'], deadPartner, setup.dead),
                    setup.endedExchanges,
                    this.mapMessages(setup.client),
                    this.mapMessages(setup.clients['session-8'])
                ]);
            }
            this.exchangeEndsListeners.remove();
            let cancelled = [ItemsEvents.EXCHANGE.BEFORE_CANCEL];
            let partnerMessages = [[GameConst.CLOSE_UI_ACTION, 'tradesession-7'], this.townRevive];
            this.assert.deepStrictEqual(closeStates, [
                [true, true, cancelled, [this.itemRevive], partnerMessages],
                [true, true, cancelled, [[GameConst.CLOSE_UI_ACTION, 'tradesession-8'], this.itemRevive], partnerMessages]
            ]);
        });
    }

    async testAnAsyncCancelListenerAddedBeforeThePluginStillTellsTheDeadPlayers()
    {
        await this.test('a trade closed while an async before cancel listener added before the actions plugin waits still tells both dead players their box (ISSUE #657)', async () => {
            let heldCancels = [];
            let heldCancelListener = async (event) => {
                heldCancels.push(null !== event.exchangePlatform.inventories.A);
                await waitMs(0);
            };
            let setup = await this.createSetup();
            setup.events.on(ItemsEvents.EXCHANGE.BEFORE_CANCEL, heldCancelListener);
            this.exchangeEndsListeners.listen(setup);
            let deadPartner = this.createPlayer(setup, 'session-8', GameConst.STATUS.DEATH);
            await this.startTrade(setup, setup.dead, deadPartner);
            let closeState = [
                this.closeTrade(setup, setup.client, setup.dead, deadPartner),
                heldCancels,
                setup.endedExchanges,
                this.mapMessages(setup.client),
                this.mapMessages(setup.clients['session-8'])
            ];
            this.exchangeEndsListeners.remove();
            this.assert.deepStrictEqual(closeState, [
                true,
                [true],
                [ItemsEvents.EXCHANGE.BEFORE_CANCEL],
                [this.itemRevive],
                [[GameConst.CLOSE_UI_ACTION, 'tradesession-7'], this.townRevive]
            ]);
        });
    }

    async testTheOtherStartedExchangeEndsTellTheDeadPlayerItsBoxOnce()
    {
        await this.test('the started trade cancelled by a new trade or by a trade action whose partner left and a dead player trader shop cancelled or finalized tell the dead player its box once, the left partner and the trader nothing (ISSUE #585)', async () => {
            let tradeEnds = [
                async (setup, living) => setup.messageActions.tryExchangeStart(
                    setup.clients.living,
                    {act: InventoryConst.ACTIONS.TRADE_START, id: 'other'},
                    setup.room,
                    living
                ),
                async (setup, living) => {
                    delete setup.clients[living.sessionId];
                    return await this.runTradeAction(setup, setup.dead, living, ObjectsConst.TRADE_ACTIONS.ADD);
                }
            ];
            let endStates = [];
            for(let endTrade of tradeEnds){
                let setup = await this.createSetup();
                let living = this.createPlayer(setup, 'living', GameConst.STATUS.ACTIVE);
                this.createPlayer(setup, 'other', GameConst.STATUS.ACTIVE);
                await this.startTrade(setup, setup.dead, living);
                endStates.push([await endTrade(setup, living), setup.endedExchanges, this.mapMessages(setup.client)]);
            }
            let cancelledShop = await this.createShopSetup();
            cancelledShop.shop.cancelExchange();
            endStates.push([true, cancelledShop.endedExchanges, this.mapMessages(cancelledShop.client)]);
            let finalizedShop = await this.createShopSetup();
            endStates.push([
                await Processor.confirm({data: {}, transaction: finalizedShop.shop, inventoryKey: 'B'}),
                finalizedShop.endedExchanges,
                this.mapMessages(finalizedShop.client)
            ]);
            this.exchangeEndsListeners.remove();
            let cancelled = [ItemsEvents.EXCHANGE.BEFORE_CANCEL];
            this.assert.deepStrictEqual(endStates, [
                [true, cancelled, [this.itemRevive]],
                [false, cancelled, [this.itemRevive]],
                [true, cancelled, [this.itemRevive]],
                [true, [ItemsEvents.EXCHANGE.FINALIZED], [this.itemRevive]]
            ]);
        });
    }

    async testAnInviteNeverStartedTellsNothing()
    {
        await this.test('an invite never started (declined, timed out or refused at the accept of a dead starter with allowWhileDead off) ends with no inventories set and tells nothing (ISSUE #585)', async () => {
            let timeOutConfig = {'client/trade/players/awaitTimeOut': true, 'client/trade/players/timeOut': 0};
            let acceptData = {act: InventoryConst.ACTIONS.TRADE_ACCEPTED, value: '1', id: 'session-7'};
            let inviteCases = [
                [[true, true], this.noAwaitConfig, async (setup, living) => setup.messageActions.declineExchange(
                    acceptData,
                    setup.room,
                    living
                )],
                [[true, true], timeOutConfig, async () => await waitMs(0, true)],
                [[false, false], this.noAwaitConfig, async (setup, living) => await setup.messageActions.startExchange(
                    setup.clients.living,
                    acceptData,
                    setup.room,
                    living
                )]
            ];
            let inviteStates = [];
            for(let inviteCase of inviteCases){
                let setup = await this.createSetup(inviteCase[0], inviteCase[1]);
                let living = this.createPlayer(setup, 'living', GameConst.STATUS.ACTIVE);
                setup.messageActions.tryExchangeStart(
                    setup.client,
                    {act: InventoryConst.ACTIONS.TRADE_START, id: 'living'},
                    setup.room,
                    setup.dead
                );
                inviteStates.push([
                    await inviteCase[2](setup, living),
                    setup.dead.tradeInvitedSessionId,
                    setup.endedExchanges,
                    this.mapMessages(setup.client),
                    this.mapMessages(setup.clients.living)
                ]);
            }
            this.exchangeEndsListeners.remove();
            let inviteEnd = [false, [], [], [[InventoryConst.ACTIONS.TRADE_START, 'session-7']]];
            this.assert.deepStrictEqual(inviteStates, [[true, ...inviteEnd], [true, ...inviteEnd], [false, ...inviteEnd]]);
        });
    }

}

module.exports.TestDeathReviveExchangeEnds = TestDeathReviveExchangeEnds;
