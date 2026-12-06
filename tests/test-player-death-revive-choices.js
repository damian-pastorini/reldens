/**
 *
 * Reldens - Test Player Death Revive Choices
 *
 * Tests the restoration item choices of a dead player and server/players/exchanges/reviveOptionCancels (ISSUE #583):
 * a revive option keeps the trade open only with the auto revive enabled and that option off (its default is on; the
 * DeathReviveRequests reviveOptionCancels prop read once by the actions plugin, the ResurrectionAdGate
 * adStartKeepsExchanges set by the ads plugin), then the town box does not offer the resurrection ad while the
 * inventory is locked,
 * the choice cancels nothing, and the chosen revive is applied at the revive time after the trade is cancelled on
 * "reldens.playerReviveBefore" (use consumes the item, keep revives in the town room keeping it).
 *
 */

const { BaseTest } = require('./base-test');
const { DeathRelocationBuilder } = require('./fixtures/death-relocation-builder');
const { DeathReviveRequests } = require('../lib/actions/server/death-revive-requests');
const { ActionsConst } = require('../lib/actions/constants');
const { InventoryConst } = require('../lib/inventory/constants');
const { GameConst } = require('../lib/game/constants');
const { sc } = require('@reldens/utils');

class TestPlayerDeathReviveChoices extends BaseTest
{

    constructor(config)
    {
        super(config);
        this.deathBuilder = new DeathRelocationBuilder();
        this.choices = ActionsConst.DEATH.RESTORATION_ITEM_CHOICES;
        this.choicePath = ActionsConst.DEATH.PRIVATE_DATA.RESTORATION_ITEM_CHOICE;
        this.askedItem = this.deathBuilder.askedRestorationItemConfig;
        this.consumedItem = this.deathBuilder.consumedRestorationItem;
        this.townChange = this.deathBuilder.townSceneChange;
        this.teleportDisabled = {[ActionsConst.DEATH.CONFIG_PATHS.TELEPORT_ENABLED]: false};
        this.optionCancelsPath = InventoryConst.EXCHANGES.CONFIG_PATHS.REVIVE_OPTION_CANCELS;
        this.optionKeeps = {[this.optionCancelsPath]: false};
        this.manualOptionKeeps = Object.assign({}, this.optionKeeps, this.deathBuilder.manualReviveConfig);
        this.cancelEventKey = 'reldens.cancelPlayerExchanges';
    }

    createRequests(setup)
    {
        return new DeathReviveRequests({
            playerDeathRelocator: setup.relocator,
            deathReviveNotifier: setup.notifier,
            reviveOptionCancels: this.deathBuilder.isReviveOptionCancelling(setup.relocator.config)
        });
    }

    async chooseRestorationItem(setup, use)
    {
        return await this.createRequests(setup).answerReviveRequestOrItemChoice({
            room: setup.room,
            client: setup.client,
            playerSchema: setup.playerSchema,
            messageData: {act: ActionsConst.DEATH.ACTIONS.RESTORATION_ITEM_CHOICE, use}
        });
    }

    async testTheReviveOptionKeepsTheTradeOnlyWithTheAutoReviveAndTheOptionOff()
    {
        await this.test('a restoration item choice keeps the locked trade only with the auto revive enabled and reviveOptionCancels off, the ads gate keeps it on the ad start with the same values (ISSUE #583)', async () => {
            let optionCases = [
                {configValues: {}, isKept: false},
                {configValues: {[this.optionCancelsPath]: true}, isKept: false},
                {configValues: this.optionKeeps, isKept: true},
                {configValues: this.manualOptionKeeps, isKept: false},
                {
                    configValues: Object.assign({[this.optionCancelsPath]: true}, this.deathBuilder.manualReviveConfig),
                    isKept: false
                }
            ];
            for(let optionCase of optionCases){
                let setup = await this.deathBuilder.createNotifierSetup(
                    Object.assign({}, optionCase.configValues, this.askedItem),
                    {restorationQty: 1}
                );
                this.deathBuilder.startDeath(setup);
                setup.playerSchema.inventory.manager.locked = true;
                this.assert.deepStrictEqual(
                    [
                        await this.chooseRestorationItem(setup, true),
                        setup.room.events.emittedEvents.filter(emitted => this.cancelEventKey === emitted.eventName)
                            .length,
                        setup.gate.adStartKeepsExchanges
                    ],
                    [true, optionCase.isKept ? 0 : 1, optionCase.isKept],
                    'Config: '+sc.toJsonString(optionCase.configValues)
                );
            }
        });
    }

    async testTheResurrectionAdIsHiddenOnlyWhileAKeptTradeLocksTheInventory()
    {
        await this.test('the town box hides the resurrection ad only while a trade a revive option would keep locks the inventory (ISSUE #583)', async () => {
            let adKey = this.deathBuilder.resurrectionAd.eventKey;
            let offerCases = [
                {configValues: this.optionKeeps, isLocked: true, adEventKey: ''},
                {configValues: this.optionKeeps, isLocked: false, adEventKey: adKey},
                {configValues: {}, isLocked: true, adEventKey: adKey},
                {configValues: this.manualOptionKeeps, isLocked: true, adEventKey: adKey}
            ];
            for(let offerCase of offerCases){
                let setup = await this.deathBuilder.createNotifierSetup(offerCase.configValues, {restorationQty: 0});
                this.deathBuilder.startDeath(setup);
                setup.playerSchema.inventory.manager.locked = offerCase.isLocked;
                setup.notify();
                this.assert.deepStrictEqual(
                    setup.client.sentMessages.map(
                        message => [message.mode, sc.get(message, 'resurrectionAdEventKey', '')]
                    ),
                    [[ActionsConst.DEATH.REVIVE_MODES.TOWN, offerCase.adEventKey]],
                    'Config: '+sc.toJsonString(offerCase.configValues)+', locked: '+offerCase.isLocked
                );
            }
        });
    }

    async testTheKeptTradeIsCancelledAtTheReviveTimeBeforeTheChosenRevive()
    {
        await this.test('with the revive option cancel off the choice keeps the trade, the revive time cancels it and applies the choice (ISSUE #583)', async () => {
            let choiceCases = [
                {use: true, decreasedItems: this.consumedItem, sceneChanges: [], revivedPlayers: 1},
                {use: false, decreasedItems: [], sceneChanges: this.townChange, revivedPlayers: 0}
            ];
            for(let choiceCase of choiceCases){
                let setup = await this.deathBuilder.createNotifierSetup(
                    Object.assign({}, this.optionKeeps, this.askedItem),
                    {restorationQty: 1}
                );
                this.deathBuilder.startDeath(setup);
                setup.playerSchema.inventory.manager.locked = true;
                setup.eventsEmitter.on(
                    'reldens.playerReviveBefore',
                    (event) => event.targetSchema.inventory.manager.locked = false
                );
                let isChosen = await this.chooseRestorationItem(setup, choiceCase.use);
                let isLockedAfterChoice = setup.playerSchema.inventory.manager.locked;
                let choiceCancels = setup.room.events.emittedEvents.filter(
                    emitted => this.cancelEventKey === emitted.eventName
                );
                this.assert.deepStrictEqual(
                    [
                        isChosen,
                        isLockedAfterChoice,
                        choiceCancels,
                        await setup.relocator.resolveDeath(setup.event),
                        setup.emittedEvents.map(emitted => emitted.eventKey),
                        setup.playerSchema.inventory.manager.decreasedItems,
                        setup.sceneChanges,
                        setup.revivedPlayers
                    ],
                    [
                        true,
                        true,
                        [],
                        true,
                        ['reldens.playerReviveBefore'],
                        choiceCase.decreasedItems,
                        choiceCase.sceneChanges,
                        choiceCase.revivedPlayers
                    ],
                    'Use: '+choiceCase.use
                );
            }
        });
    }

    async createAskedItemSetup()
    {
        let setup = await this.deathBuilder.createRelocatorSetup(this.askedItem, {restorationQty: 1});
        this.deathBuilder.startDeath(setup);
        return setup;
    }

    async testUsedRestorationItemRevivesWhereThePlayerDied()
    {
        await this.test('the chosen restoration item is used once and revives the player where it died', async () => {
            let setup = await this.createAskedItemSetup();
            let relocator = setup.relocator;
            this.assert.strictEqual(relocator.chooseRestorationItem(setup.playerSchema, setup.room, true), true);
            this.assert.strictEqual(relocator.chooseRestorationItem(setup.playerSchema, setup.room, false), false);
            this.assert.strictEqual(setup.playerSchema.getPrivate(this.choicePath), this.choices.USE);
            this.assert.strictEqual(setup.relocator.isRestorationItemQuestionOpen(setup.playerSchema), false);
            this.assert.strictEqual(setup.relocator.isRestorationItemUsed(setup.playerSchema), true);
            this.assert.strictEqual(await setup.relocator.resolveDeath(setup.event), true);
            this.deathBuilder.assertRevivedWithRestorationItem(this.assert, setup);
        });
    }

    async testKeptOrUnansweredRestorationItemRevivesInTown()
    {
        await this.test('the kept or unanswered restoration item is not consumed and revives in town', async () => {
            let keptSetup = await this.createAskedItemSetup();
            this.assert.strictEqual(
                keptSetup.relocator.chooseRestorationItem(keptSetup.playerSchema, keptSetup.room, false),
                true
            );
            this.assert.strictEqual(keptSetup.playerSchema.getPrivate(this.choicePath), this.choices.KEEP);
            this.assert.strictEqual(keptSetup.relocator.isRestorationItemQuestionOpen(keptSetup.playerSchema), false);
            let unansweredSetup = await this.createAskedItemSetup();
            this.assert.strictEqual(
                unansweredSetup.relocator.isRestorationItemQuestionOpen(unansweredSetup.playerSchema),
                true
            );
            for(let setup of [keptSetup, unansweredSetup]){
                this.assert.strictEqual(setup.relocator.isRestorationItemUsed(setup.playerSchema), false);
                this.assert.strictEqual(await setup.relocator.resolveDeath(setup.event), true);
                this.assert.deepStrictEqual(setup.playerSchema.inventory.manager.decreasedItems, []);
                this.assert.deepStrictEqual(setup.sceneChanges, this.townChange);
                this.assert.strictEqual(setup.revivedPlayers, 0);
            }
        });
    }

    async testRestorationItemChoiceIsRejected()
    {
        await this.test('the restoration item choice is rejected when it is not asked', async () => {
            let rejectedCases = [
                {configValues: {}, setupOptions: {restorationQty: 1}},
                {
                    configValues: Object.assign({}, this.teleportDisabled, this.askedItem),
                    setupOptions: {restorationQty: 1}
                },
                {configValues: this.askedItem, setupOptions: {restorationQty: 0}}
            ];
            for(let rejectedCase of rejectedCases){
                let rejectedSetup = await this.deathBuilder.createRelocatorSetup(
                    rejectedCase.configValues,
                    rejectedCase.setupOptions
                );
                this.deathBuilder.startDeath(rejectedSetup);
                this.assert.strictEqual(
                    rejectedSetup.relocator.chooseRestorationItem(rejectedSetup.playerSchema, rejectedSetup.room, true),
                    false
                );
                this.assert.strictEqual(rejectedSetup.playerSchema.getPrivate(this.choicePath), null);
            }
            let setup = await this.createAskedItemSetup();
            this.assert.strictEqual(setup.relocator.chooseRestorationItem(setup.playerSchema, {}, true), false);
            this.assert.strictEqual(setup.relocator.chooseRestorationItem(false, setup.room, true), false);
            setup.playerSchema.inState = GameConst.STATUS.ACTIVE;
            this.assert.strictEqual(setup.relocator.chooseRestorationItem(setup.playerSchema, setup.room, true), false);
            this.assert.strictEqual(setup.playerSchema.getPrivate(this.choicePath), null);
        });
    }

    async testNextDeathAsksTheRestorationItemAgain()
    {
        await this.test('the next death asks the restoration item again after a previous choice', async () => {
            let setup = await this.createAskedItemSetup();
            setup.relocator.chooseRestorationItem(setup.playerSchema, setup.room, false);
            this.deathBuilder.startDeath(setup);
            this.assert.strictEqual(setup.relocator.isRestorationItemQuestionOpen(setup.playerSchema), true);
            this.assert.strictEqual(setup.relocator.chooseRestorationItem(setup.playerSchema, setup.room, true), true);
        });
    }

    async testResurrectionAdRewardUsesTheRestorationItem()
    {
        await this.test('the resurrection ad reward given by the ads gate uses the restoration item without asking', async () => {
            let setup = await this.deathBuilder.createNotifierSetup(this.askedItem, {restorationQty: 1});
            this.deathBuilder.startDeath(setup);
            setup.gate.chooseRestorationItemUse(setup.rewardEvent);
            this.assert.strictEqual(setup.playerSchema.getPrivate(this.choicePath), this.choices.USE);
            this.assert.strictEqual(setup.relocator.isRestorationItemQuestionOpen(setup.playerSchema), false);
            this.assert.strictEqual(await setup.relocator.resolveDeath(setup.event), true);
            this.deathBuilder.assertRevivedWithRestorationItem(this.assert, setup);
        });
    }

    async testDisabledTeleportNeverConsumesTheRestorationItem()
    {
        await this.test('the disabled death teleport revives where the player died keeping the item', async () => {
            let setup = await this.deathBuilder.createRelocatorSetup(
                Object.assign({}, this.teleportDisabled, this.askedItem),
                {restorationQty: 1}
            );
            this.assert.strictEqual(await setup.relocator.resolveDeath(setup.event), true);
            this.assert.deepStrictEqual(setup.playerSchema.inventory.manager.decreasedItems, []);
            this.assert.strictEqual(setup.revivedPlayers, 1);
            this.assert.deepStrictEqual(setup.sceneChanges, []);
        });
    }

}

module.exports.TestPlayerDeathReviveChoices = TestPlayerDeathReviveChoices;
