/**
 *
 * Reldens - Test Death Exchanges Allow While Dead
 *
 * Tests the dead player exchanges config (ISSUES #583 and #584) through the inventory plugin listeners, every cancel
 * going through Processor.cancelActiveExchanges ("reldens.cancelPlayerExchanges" only for a locked inventory): the
 * death cancels them only with server/players/exchanges/allowWhileDead off and the revive ("reldens.playerReviveBefore")
 * always (the accepted restoration item choice cancel is in test-death-locked-inventory-revive); the
 * InventoryActionsGuard refuses the trade
 * start and accept of a dead player only with it off (a disabled player is always refused, the item use and equip of a
 * dead player too); an invite accepted from a dead starter is refused and consumed with it off (its never started
 * exchange is not cancelled, ISSUE #656) and starts the trade with it on (a disabled starter is always refused); a
 * trade closed by the server (no client) closes the trade box on both clients, while a player close only closes it on
 * the partner client, and both cancel the started trade (a pending invite close cancels nothing), so a drop cancel (extractRandomDropItems with server/players/drop/cancelsExchanges on) that runs after the
 * death notice cancels the real ExchangePlatform, whose BEFORE_CANCEL (the listener the ActionsPlugin attaches, ISSUE
 * #585) tells the dead player its box again, and drops the item, while with it off the locked inventory drops nothing
 * and no box is sent again.
 *
 */

const { BaseTest } = require('./base-test');
const { PlayerTradeBuilder } = require('./fixtures/player-trade-builder');
const { DeathRelocationBuilder } = require('./fixtures/death-relocation-builder');
const { GameplayPlayerBuilder } = require('./fixtures/gameplay-player-builder');
const { InventoryActionsGuard } = require('../lib/inventory/server/inventory-actions-guard');
const { InventoryMessageActions } = require('../lib/inventory/server/message-actions');
const { PlayerDeathSubscriber } = require('../lib/inventory/server/subscribers/player-death-subscriber');
const { ActionsConst } = require('../lib/actions/constants');
const { InventoryConst } = require('../lib/inventory/constants');
const { GameConst } = require('../lib/game/constants');
const { ExchangePlatform, ItemsEvents } = require('@reldens/items-system');
const { sc } = require('@reldens/utils');

class TestDeathExchangesAllowWhileDead extends BaseTest
{

    constructor(config)
    {
        super(config);
        this.tradeBuilder = new PlayerTradeBuilder();
        this.deathBuilder = new DeathRelocationBuilder();
        this.actions = InventoryConst.ACTIONS;
    }

    /**
     * @param {Object} configValues
     * @returns {Promise<Object>}
     */
    async createPluginSetup(configValues)
    {
        let setup = {cancelledPlayers: []};
        setup.listeners = await this.tradeBuilder.createInventoryPluginListeners(configValues);
        setup.room = {
            config: GameplayPlayerBuilder.createConfigManager({}),
            events: {
                emit: async (eventKey, eventData) => setup.cancelledPlayers.push(
                    [eventKey, eventData.playerSchema.player_id]
                )
            }
        };
        setup.createPlayer = (isDead, isLocked) => ({
            player_id: 7,
            inventory: {manager: {locked: isLocked}},
            isDeath: () => isDead,
            getPrivate: () => 0
        });
        return setup;
    }

    async testTheDeathCancelsTheLockedExchangesOnlyWhenNotAllowedWhileDead()
    {
        await this.test('the death cancels the locked player exchanges with allowWhileDead off, never with it on or an unlocked inventory (ISSUE #584)', async () => {
            let cancelEvent = ['reldens.cancelPlayerExchanges', 7];
            let deathCases = [
                {allowed: false, isLocked: true, cancelled: [cancelEvent]},
                {allowed: false, isLocked: false, cancelled: []},
                {allowed: true, isLocked: true, cancelled: []},
                {allowed: true, isLocked: false, cancelled: []}
            ];
            for(let deathCase of deathCases){
                let setup = await this.createPluginSetup({
                    [InventoryConst.EXCHANGES.CONFIG_PATHS.ALLOW_WHILE_DEAD]: deathCase.allowed
                });
                await setup.listeners['reldens.playerDeath']({
                    targetClient: {send: () => true},
                    targetSchema: setup.createPlayer(true, deathCase.isLocked),
                    room: setup.room
                });
                this.assert.deepStrictEqual(
                    setup.cancelledPlayers,
                    deathCase.cancelled,
                    'Allowed: '+deathCase.allowed+', locked: '+deathCase.isLocked
                );
            }
        });
    }

    async testTheReviveAlwaysCancelsTheLockedExchanges()
    {
        await this.test('the revive cancels the locked player exchanges with every allowWhileDead and reviveOptionCancels value (ISSUE #584)', async () => {
            let cancelEvent = ['reldens.cancelPlayerExchanges', 7];
            let reviveCases = [
                {allowed: false, optionCancels: true, isLocked: true, cancelled: [cancelEvent]},
                {allowed: true, optionCancels: false, isLocked: true, cancelled: [cancelEvent]},
                {allowed: true, optionCancels: true, isLocked: false, cancelled: []}
            ];
            for(let reviveCase of reviveCases){
                let setup = await this.createPluginSetup({
                    [InventoryConst.EXCHANGES.CONFIG_PATHS.ALLOW_WHILE_DEAD]: reviveCase.allowed,
                    [InventoryConst.EXCHANGES.CONFIG_PATHS.REVIVE_OPTION_CANCELS]: reviveCase.optionCancels
                });
                await setup.listeners['reldens.playerReviveBefore']({
                    targetSchema: setup.createPlayer(true, reviveCase.isLocked),
                    room: setup.room
                });
                this.assert.deepStrictEqual(
                    setup.cancelledPlayers,
                    reviveCase.cancelled,
                    'Allowed: '+reviveCase.allowed+', option cancels: '+reviveCase.optionCancels
                        +', locked: '+reviveCase.isLocked
                );
            }
        });
    }

    async testTheGuardRefusesTheDeadPlayerTradesOnlyWhenNotAllowed()
    {
        await this.test('the guard refuses the dead player trade start and accept only with allowWhileDead off, the disabled player always (ISSUE #583)', async () => {
            let guardActs = [
                this.actions.USE,
                this.actions.EQUIP,
                this.actions.TRADE_START,
                this.actions.TRADE_ACCEPTED
            ];
            let guardCases = [
                {allowed: false, inState: GameConst.STATUS.ACTIVE, refused: [false, false, false, false]},
                {allowed: false, inState: GameConst.STATUS.DEATH, refused: [true, true, true, true]},
                {allowed: false, inState: GameConst.STATUS.DISABLED, refused: [true, true, true, true]},
                {allowed: true, inState: GameConst.STATUS.ACTIVE, refused: [false, false, false, false]},
                {allowed: true, inState: GameConst.STATUS.DEATH, refused: [true, true, false, false]},
                {allowed: true, inState: GameConst.STATUS.DISABLED, refused: [true, true, true, true]}
            ];
            for(let guardCase of guardCases){
                let guard = new InventoryActionsGuard(guardCase.allowed);
                let player = this.tradeBuilder.createTradePlayer('session1', false, false, guardCase.inState);
                this.assert.deepStrictEqual(
                    [
                        guardActs.map(act => guard.isRefusedForInactivePlayer(act, player)),
                        guard.isRefusedForInactivePlayer(this.actions.TRADE_SHOW, player)
                    ],
                    [guardCase.refused, false],
                    'Allowed: '+guardCase.allowed+', state: '+guardCase.inState
                );
            }
        });
    }

    async testTheAcceptFromADeadStarterFollowsTheConfig()
    {
        await this.test('an invite accepted from a dead starter is refused and consumed with allowWhileDead off, cancelling no never started exchange (ISSUE #656), and starts with it on, a disabled starter is always refused (ISSUE #583)', async () => {
            let starterCases = [
                {allowed: false, inState: GameConst.STATUS.DEATH, state: [false, false, [], 0]},
                {allowed: true, inState: GameConst.STATUS.DEATH, state: [true, false, [], 1]},
                {allowed: true, inState: GameConst.STATUS.DISABLED, state: [false, false, [], 0]},
                {allowed: false, inState: GameConst.STATUS.ACTIVE, state: [true, false, [], 1]}
            ];
            for(let starterCase of starterCases){
                let setup = this.tradeBuilder.createAcceptSetup([], false, starterCase.allowed, starterCase.inState);
                let acceptState = await setup.acceptWithState();
                let initializedExchanges = acceptState.pop();
                this.assert.deepStrictEqual(
                    [...acceptState, initializedExchanges.length],
                    starterCase.state,
                    'Allowed: '+starterCase.allowed+', starter state: '+starterCase.inState
                );
            }
        });
    }

    createCloseSetup()
    {
        let setup = {sentMessages: [], cancelledExchanges: []};
        setup.trade = this.tradeBuilder.createTradeInProgress([], setup.cancelledExchanges);
        setup.trade.inventories = {A: {owner: {sessionId: 'session1'}}, B: {owner: {sessionId: 'session2'}}};
        setup.player = this.tradeBuilder.createTradePlayer('session2', setup.trade);
        setup.player.tradeInvitedSessionId = 'session3';
        setup.room = {
            roomId: 'room-1',
            activePlayerBySessionId: (sessionId) => ({
                client: {send: (type, message) => setup.sentMessages.push([sessionId, message])}
            })
        };
        setup.close = (client) => [
            new InventoryMessageActions().closeTradeAction(client, {}, setup.room, setup.player),
            setup.sentMessages,
            setup.cancelledExchanges,
            setup.player.tradeInvitedSessionId
        ];
        return setup;
    }

    async testTheTradeCloseClosesTheBoxesAndCancelsTheTrade()
    {
        await this.test('a server close closes both trade boxes, a player close closes the partner box, both cancel the trade, a pending invite close sends nothing and cancels nothing (ISSUES #583, #585 and #656)', async () => {
            let partnerClose = ['session1', {act: GameConst.CLOSE_UI_ACTION, id: 'tradesession2'}];
            let ownClose = ['session2', {act: GameConst.CLOSE_UI_ACTION, id: 'tradesession1'}];
            let playerClient = {send: () => true};
            let closeCases = [
                {client: false, isStarted: true, sentMessages: [partnerClose, ownClose], cancelled: [true]},
                {client: playerClient, isStarted: true, sentMessages: [partnerClose], cancelled: [true]},
                {client: false, isStarted: false, sentMessages: [], cancelled: []},
                {client: playerClient, isStarted: false, sentMessages: [], cancelled: []}
            ];
            for(let closeCase of closeCases){
                let setup = this.createCloseSetup();
                setup.trade.inventories = closeCase.isStarted ? setup.trade.inventories : {};
                this.assert.deepStrictEqual(
                    setup.close(closeCase.client),
                    [true, closeCase.sentMessages, closeCase.cancelled, false],
                    'With client: '+Boolean(closeCase.client)+', started: '+closeCase.isStarted
                );
            }
        });
    }

    async testADropCancelAfterTheDeathNoticeTellsTheDeadPlayerItsBoxAgain()
    {
        let testTitle = 'a drop cancel that runs after the death notice tells the dead player its box again with the'
            +' resurrection ad offered and drops the item, a kept trade drops nothing (ISSUE #583)';
        await this.test(testTitle, async () => {
            let townWithoutAd = [ActionsConst.DEATH.REVIVE_MODES.TOWN, ''];
            let townWithAd = [ActionsConst.DEATH.REVIVE_MODES.TOWN, this.deathBuilder.resurrectionAd.eventKey];
            let dropCases = [
                {cancelsExchanges: true, state: [['axe'], false, false, [townWithoutAd, townWithAd]]},
                {cancelsExchanges: false, state: [[], true, true, [townWithoutAd]]}
            ];
            for(let dropCase of dropCases){
                let setup = await this.createDropCancelSetup();
                let subscriber = new PlayerDeathSubscriber({getEntity: () => ({})}, true, dropCase.cancelsExchanges);
                subscriber.loadedAnimations[setup.axe.item_id] = {};
                let drops = await subscriber.extractRandomDropItems(setup.playerSchema, 1, setup.room);
                this.assert.deepStrictEqual(
                    [
                        drops.map(droppedItem => droppedItem.key),
                        setup.playerSchema.inventory.manager.locked,
                        sc.hasOwn(setup.playerSchema.inventory.manager.items, setup.axe.key),
                        setup.client.sentMessages.map(
                            message => [message.mode, sc.get(message, 'resurrectionAdEventKey', '')]
                        )
                    ],
                    dropCase.state,
                    'Drop cancels exchanges: '+dropCase.cancelsExchanges
                );
            }
        });
    }

    async createDropCancelSetup()
    {
        let setup = await this.deathBuilder.createNotifierSetup(
            {[InventoryConst.EXCHANGES.CONFIG_PATHS.REVIVE_OPTION_CANCELS]: false},
            {restorationQty: 0}
        );
        this.deathBuilder.startDeath(setup);
        let inventoryManager = setup.playerSchema.inventory.manager;
        setup.axe = GameplayPlayerBuilder.createItem('axe', {canBeDropped: true, item_id: 5});
        inventoryManager.items[setup.axe.key] = setup.axe;
        inventoryManager.removeItem = async (itemKey) => delete inventoryManager.items[itemKey];
        inventoryManager.owner = setup.playerSchema;
        setup.playerSchema.inventory.client = {client: {room: setup.room}};
        setup.events.on(
            ItemsEvents.EXCHANGE.BEFORE_CANCEL,
            (event) => setup.notifier.notifyExchangePlayers(event.exchangePlatform)
        );
        setup.playerSchema.tradeInProgress = new ExchangePlatform({eventsManager: setup.events});
        setup.playerSchema.tradeInProgress.initializeExchangeBetween({
            inventoryA: {owner: {sessionId: 'partner-session'}, items: {}},
            inventoryB: inventoryManager
        });
        setup.room.playerBySessionIdFromState = (sessionId) => sessionId === setup.playerSchema.sessionId
            ? setup.playerSchema
            : false;
        setup.room.events = {
            emit: async () => new InventoryMessageActions().closeTradeAction(false, {}, setup.room, setup.playerSchema)
        };
        setup.notify();
        return setup;
    }

}

module.exports.TestDeathExchangesAllowWhileDead = TestDeathExchangesAllowWhileDead;
