/**
 *
 * Reldens - Test Death Locked Inventory Revive
 *
 * Tests the revive of a dead player whose inventory is locked by a trade kept open while dead (ISSUES #583 and #584),
 * with the relocator events going to the listeners a real InventoryPlugin attaches: the box tells the revive with the
 * used restoration item whatever the lock, and every revive resolution emits "reldens.playerReviveBefore", where the
 * inventory cancels the locked player exchanges ("reldens.cancelPlayerExchanges", the cancel unlocks the inventory),
 * so the item is consumed and the player revived where it died; with no trade open nothing is cancelled and the item
 * is consumed the same way; a cancel that keeps the lock leaves the item not consumed and sends the player to the town
 * room keeping it, and a failing listener revives nothing and keeps the item for the auto revive retry. A held revive
 * cancels nothing until the hold passed, and with the teleport disabled the cancel runs before the revive where it
 * died. An accepted restoration item choice (use or keep) cancels the exchanges before the box is told again, except
 * with the auto revive enabled and server/players/exchanges/reviveOptionCancels off; a choice that is not a boolean, a
 * second answer, a choice while no question is open (auto consume) or from a live player cancels nothing (the box told
 * again to the dead players of an ended exchange is tested in tests/test-death-revive-exchange-ends.js).
 *
 */

const { BaseTest } = require('./base-test');
const { DeathRelocationBuilder } = require('./fixtures/death-relocation-builder');
const { PlayerTradeBuilder } = require('./fixtures/player-trade-builder');
const { DeathReviveRequests } = require('../lib/actions/server/death-revive-requests');
const { ActionsConst } = require('../lib/actions/constants');
const { InventoryConst } = require('../lib/inventory/constants');
const { GameConst } = require('../lib/game/constants');
const { sc } = require('@reldens/utils');

class TestDeathLockedInventoryRevive extends BaseTest
{

    constructor(config)
    {
        super(config);
        this.deathBuilder = new DeathRelocationBuilder();
        this.tradeBuilder = new PlayerTradeBuilder();
        this.cancelEventKey = 'reldens.cancelPlayerExchanges';
        this.townRevived = {act: GameConst.REVIVED, t: 'session-7'};
    }

    async createTradingDeathSetup(configValues, setupOptions, isLocked, isCancelled)
    {
        let setup = await this.deathBuilder.createNotifierSetup(configValues, setupOptions);
        this.deathBuilder.startDeath(setup);
        setup.playerSchema.inventory.manager.locked = isLocked;
        setup.steps = [];
        setup.inventoryListeners = await this.tradeBuilder.createInventoryPluginListeners(configValues);
        setup.relocator.events = {
            emit: async (eventKey, eventData) => await sc.get(
                setup.inventoryListeners,
                eventKey,
                () => false
            )(eventData)
        };
        let roomEmit = setup.room.events.emit;
        setup.room.events.emit = async (eventKey, eventData) => {
            await roomEmit(eventKey, eventData);
            return this.cancelTrade(setup, eventKey, eventData, isCancelled);
        };
        let revivePlayerCallback = setup.event.revivePlayerCallback;
        setup.event.revivePlayerCallback = async () => {
            setup.steps.push(['revive', setup.playerSchema.inventory.manager.locked]);
            return await revivePlayerCallback();
        };
        return setup;
    }

    cancelTrade(setup, eventKey, eventData, isCancelled)
    {
        if(this.cancelEventKey !== eventKey){
            return false;
        }
        setup.steps.push(['cancel', eventData.playerSchema === setup.playerSchema && eventData.room === setup.room]);
        eventData.playerSchema.inventory.manager.locked = !isCancelled;
        return true;
    }

    async testTheResolutionCancelsTheTradeBeforeConsumingTheItem()
    {
        await this.test('the revive resolution cancels the locked trade first and consumes the item, a cancel that keeps the lock revives in the town room keeping it (ISSUES #583 and #584)', async () => {
            let consumed = {restorationQty: 0, sceneChanges: [], messages: [this.deathBuilder.itemMessage]};
            let revived = ['revive', false];
            let lockCases = [
                Object.assign({isLocked: true, isCancelled: true, steps: [['cancel', true], revived]}, consumed),
                Object.assign({isLocked: false, isCancelled: true, steps: [revived]}, consumed),
                {
                    isLocked: true,
                    isCancelled: false,
                    steps: [['cancel', true]],
                    restorationQty: 1,
                    sceneChanges: this.deathBuilder.townSceneChange,
                    messages: [this.deathBuilder.itemMessage, this.townRevived]
                }
            ];
            for(let configValues of [{}, this.deathBuilder.askedRestorationItemConfig]){
                for(let lockCase of lockCases){
                    let setup = await this.createTradingDeathSetup(
                        configValues,
                        {restorationQty: 1},
                        lockCase.isLocked,
                        lockCase.isCancelled
                    );
                    setup.relocator.chooseRestorationItem(setup.playerSchema, setup.room, true);
                    setup.notify();
                    this.assert.deepStrictEqual(
                        [
                            await setup.relocator.resolveDeath(setup.event),
                            setup.steps,
                            setup.client.sentMessages,
                            setup.playerSchema.inventory.manager.items.restoration_scroll.qty,
                            setup.sceneChanges
                        ],
                        [
                            true,
                            lockCase.steps,
                            lockCase.messages,
                            lockCase.restorationQty,
                            lockCase.sceneChanges
                        ],
                        'Locked: '+lockCase.isLocked+', cancelled: '+lockCase.isCancelled+', config: '
                            +Object.keys(configValues).join(',')
                    );
                }
            }
        });
    }

    async testAHeldReviveCancelsOnlyOnceTheHoldPassed()
    {
        await this.test('a held revive cancels nothing during the hold and cancels the trade before the town revive once it passed (ISSUE #583)', async () => {
            let setup = await this.createTradingDeathSetup({}, {restorationQty: 0}, true, true);
            let holdKey = ActionsConst.DEATH.PRIVATE_DATA.REVIVE_HOLD_UNTIL;
            setup.playerSchema.setPrivate(holdKey, Date.now() + this.deathBuilder.gameOverTimeOut);
            let heldResult = await setup.relocator.resolveDeath(setup.event);
            clearTimeout(setup.playerSchema.getPrivate(ActionsConst.DEATH.PRIVATE_DATA.PLAYER_DEATH_TIMER));
            let heldSteps = [...setup.steps];
            setup.playerSchema.setPrivate(holdKey, 0);
            this.assert.deepStrictEqual(
                [
                    heldResult,
                    heldSteps,
                    setup.playerSchema.inventory.manager.locked,
                    await setup.relocator.resolveDeath(setup.event),
                    setup.steps,
                    setup.sceneChanges
                ],
                [true, [], true, true, [['cancel', true]], this.deathBuilder.townSceneChange]
            );
        });
    }

    async testTheTeleportDisabledResolutionCancelsBeforeTheRevive()
    {
        await this.test('with the teleport disabled the resolution cancels the trade before the revive where the player died (ISSUE #583)', async () => {
            let setup = await this.createTradingDeathSetup(
                Object.assign(
                    {[ActionsConst.DEATH.CONFIG_PATHS.TELEPORT_ENABLED]: false},
                    this.deathBuilder.manualReviveConfig
                ),
                {restorationQty: 1},
                true,
                true
            );
            this.assert.deepStrictEqual(
                [
                    await setup.relocator.resolveDeath(setup.event),
                    setup.steps,
                    setup.playerSchema.inventory.manager.items.restoration_scroll.qty,
                    setup.sceneChanges
                ],
                [true, [['cancel', true], ['revive', false]], 1, []]
            );
        });
    }

    async testAFailedReviveBeforeListenerKeepsTheDeathForTheRetry()
    {
        await this.test('a failing revive before listener revives nothing, keeps the item and schedules the retry with the auto revive (ISSUE #584)', async () => {
            let setup = await this.createTradingDeathSetup({}, {restorationQty: 1}, true, true);
            setup.relocator.events = {emit: async () => Promise.reject(new Error('Revive before listener failed.'))};
            let timerKey = ActionsConst.DEATH.PRIVATE_DATA.PLAYER_DEATH_TIMER;
            let deathTimer = setup.playerSchema.getPrivate(timerKey);
            let resolveResult = await setup.relocator.resolveDeath(setup.event);
            let retryTimer = setup.playerSchema.getPrivate(timerKey);
            clearTimeout(retryTimer);
            this.assert.deepStrictEqual(
                [
                    resolveResult,
                    setup.steps,
                    setup.playerSchema.inventory.manager.items.restoration_scroll.qty,
                    setup.sceneChanges,
                    deathTimer !== retryTimer
                ],
                [false, [], 1, [], true]
            );
        });
    }

    async testTheAcceptedReviveOptionCancelsOnlyWithoutTheAutoRevive()
    {
        await this.test('an accepted restoration item choice cancels the locked trade before the box is told again, except with the auto revive and the revive option cancel off; a refused, repeated or not asked choice cancels nothing (ISSUE #584)', async () => {
            let asked = this.deathBuilder.askedRestorationItemConfig;
            let manualAsked = Object.assign({}, this.deathBuilder.manualReviveConfig, asked);
            let optionKeeps = Object.assign(
                {[InventoryConst.EXCHANGES.CONFIG_PATHS.REVIVE_OPTION_CANCELS]: false},
                asked
            );
            let manualKeeps = Object.assign({}, this.deathBuilder.manualReviveConfig, optionKeeps);
            let dead = GameConst.STATUS.DEATH;
            let alive = GameConst.STATUS.ACTIVE;
            let accepted = [true, false];
            let refused = [false, false];
            let cancelled = ['cancel', true];
            let toldAfterCancel = [cancelled, 'told'];
            let choiceCases = [
                {configValues: manualAsked, use: true, inState: dead, results: accepted, steps: toldAfterCancel},
                {configValues: asked, use: false, inState: dead, results: accepted, steps: toldAfterCancel},
                {configValues: optionKeeps, use: true, inState: dead, results: accepted, steps: ['told']},
                {configValues: manualKeeps, use: true, inState: dead, results: accepted, steps: toldAfterCancel},
                {configValues: manualAsked, use: 'yes', inState: dead, results: refused, steps: []},
                {configValues: {}, use: true, inState: dead, results: refused, steps: []},
                {configValues: manualAsked, use: true, inState: alive, results: refused, steps: []}
            ];
            for(let choiceCase of choiceCases){
                let setup = await this.createTradingDeathSetup(
                    choiceCase.configValues,
                    {restorationQty: 1},
                    true,
                    true
                );
                setup.playerSchema.inState = choiceCase.inState;
                let sendMessage = setup.client.send;
                setup.client.send = (type, message) => {
                    setup.steps.push('told');
                    return sendMessage(type, message);
                };
                let requests = new DeathReviveRequests({
                    playerDeathRelocator: setup.relocator,
                    deathReviveNotifier: setup.notifier,
                    reviveOptionCancels: this.deathBuilder.isReviveOptionCancelling(setup.relocator.config)
                });
                let choiceEvent = {
                    room: setup.room,
                    client: setup.client,
                    playerSchema: setup.playerSchema,
                    messageData: {act: ActionsConst.DEATH.ACTIONS.RESTORATION_ITEM_CHOICE, use: choiceCase.use}
                };
                let firstResult = await requests.answerReviveRequestOrItemChoice(choiceEvent);
                let isLockedAfterChoice = setup.playerSchema.inventory.manager.locked;
                setup.playerSchema.inventory.manager.locked = true;
                let secondResult = await requests.answerReviveRequestOrItemChoice(choiceEvent);
                this.assert.deepStrictEqual(
                    [[firstResult, secondResult], setup.steps, isLockedAfterChoice],
                    [choiceCase.results, choiceCase.steps, -1 === choiceCase.steps.indexOf(cancelled)],
                    'Config: '+sc.toJsonString(choiceCase.configValues)+', use: '+choiceCase.use
                        +', state: '+choiceCase.inState
                );
            }
        });
    }

}

module.exports.TestDeathLockedInventoryRevive = TestDeathLockedInventoryRevive;
