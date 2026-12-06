/**
 *
 * Reldens - Test Player Death Auto Revive
 *
 */

const { BaseTest } = require('./base-test');
const { DeathRelocationBuilder } = require('./fixtures/death-relocation-builder');
const { ActionsConst } = require('../lib/actions/constants');
const { AdsConst } = require('../lib/ads/constants');
const { GameConst } = require('../lib/game/constants');
const { once } = require('events');
const timersPromises = require('timers/promises');

class TestPlayerDeathAutoRevive extends BaseTest
{

    constructor(config)
    {
        super(config);
        this.deathBuilder = new DeathRelocationBuilder();
        this.paths = ActionsConst.DEATH.CONFIG_PATHS;
        this.privateData = ActionsConst.DEATH.PRIVATE_DATA;
        this.manualRevive = this.deathBuilder.manualReviveConfig;
        this.inPlaceManualRevive = Object.assign({[this.paths.TELEPORT_ENABLED]: false}, this.manualRevive);
        this.reviveReadyEventKey = 'reldens.playerReviveReady';
        this.revivedMessage = {act: GameConst.REVIVED, t: 'session-7'};
        this.townChange = this.deathBuilder.townSceneChange;
    }

    async createReadySetup(configValues = this.manualRevive, setupOptions = {})
    {
        let setup = await this.deathBuilder.createRelocatorSetup(configValues, setupOptions);
        this.deathBuilder.startDeath(setup);
        await setup.relocator.markReviveReady(setup.event);
        return setup;
    }

    async testDisabledAutoReviveReplacesTheBattleReviveTimer()
    {
        await this.test('the relocator replaces the battle timer with or without teleport and auto revive (ISSUE #584)', async () => {
            for(let teleportEnabled of [false, true]){
                let setup = await this.deathBuilder.createRelocatorSetup(
                    Object.assign({}, this.manualRevive, {[this.paths.TELEPORT_ENABLED]: teleportEnabled})
                );
                let battleTimer = {battleRevive: true};
                setup.playerSchema.setPrivate(this.privateData.PLAYER_DEATH_TIMER, battleTimer);
                setup.playerSchema.setPrivate(
                    this.privateData.RESTORATION_ITEM_CHOICE,
                    ActionsConst.DEATH.RESTORATION_ITEM_CHOICES.USE
                );
                setup.playerSchema.setPrivate(this.privateData.REVIVE_READY, true);
                let deathTime = Date.now();
                this.assert.strictEqual(this.deathBuilder.startDeath(setup), true);
                let deathTimer = setup.playerSchema.getPrivate(this.privateData.PLAYER_DEATH_TIMER);
                this.assert.notStrictEqual(deathTimer, battleTimer);
                let reviveAt = setup.playerSchema.getPrivate(this.privateData.REVIVE_AT);
                this.assert.strictEqual(deathTime + 60000 <= reviveAt, true);
                this.assert.strictEqual(reviveAt <= Date.now() + 60000, true);
                this.assert.strictEqual(setup.playerSchema.getPrivate(this.privateData.RESTORATION_ITEM_CHOICE), null);
                this.assert.strictEqual(setup.playerSchema.getPrivate(this.privateData.REVIVE_READY), null);
                this.assert.strictEqual(
                    setup.playerSchema.getPrivate(this.privateData.PLAYER_DEATH_EVENT),
                    setup.event
                );
                this.assert.strictEqual(setup.revivedPlayers, 0);
            }
            let battleReviveSetup = await this.deathBuilder.createRelocatorSetup({[this.paths.TELEPORT_ENABLED]: false});
            let battleDeathTime = Date.now();
            this.assert.strictEqual(this.deathBuilder.startDeath(battleReviveSetup), true);
            let battleReviveAt = battleReviveSetup.playerSchema.getPrivate(this.privateData.REVIVE_AT);
            this.assert.strictEqual(battleDeathTime + 60000 <= battleReviveAt && battleReviveAt <= Date.now() + 60000, true);
            battleReviveSetup.event.reviveDelayMs = 5000;
            this.deathBuilder.startDeath(battleReviveSetup);
            let leftReviveAt = battleReviveSetup.playerSchema.getPrivate(this.privateData.REVIVE_AT);
            this.assert.strictEqual(leftReviveAt <= Date.now() + 5000 && Date.now() + 4000 < leftReviveAt, true);
        });
    }

    async testReviveTimeMarksTheReviveReady()
    {
        await this.test('the revive time of the disabled auto revive tells the revive can be asked', async () => {
            let setup = await this.createReadySetup();
            this.assert.strictEqual(setup.playerSchema.getPrivate(this.privateData.REVIVE_READY), true);
            this.assert.deepStrictEqual(
                setup.emittedEvents,
                [{eventKey: this.reviveReadyEventKey, eventData: setup.event}]
            );
            this.assert.strictEqual(setup.revivedPlayers, 0);
            this.assert.deepStrictEqual(setup.sceneChanges, []);
            this.assert.strictEqual(setup.savedStats, 0);
        });
    }

    async testReviveTimeOfALeftOrAlivePlayerIsIgnored()
    {
        await this.test('the revive time of a player that left or is alive marks and tells nothing', async () => {
            for(let setupOptions of [{activePlayers: []}, {inState: GameConst.STATUS.ACTIVE}]){
                let setup = await this.createReadySetup(this.manualRevive, setupOptions);
                this.assert.strictEqual(await setup.relocator.markReviveReady(setup.event), false);
                this.assert.strictEqual(setup.playerSchema.getPrivate(this.privateData.REVIVE_READY), null);
                this.assert.deepStrictEqual(setup.emittedEvents, []);
            }
        });
    }

    async testFailedReviveRequestCanBeAskedAgain()
    {
        await this.test('a revive request that fails keeps the revive ready, so the player can ask again', async () => {
            let setup = await this.createReadySetup();
            setup.room.savePlayerStats = async () => Promise.reject({message: 'Storage.'});
            this.assert.strictEqual(await setup.relocator.requestRevive(setup.playerSchema, setup.room), false);
            this.assert.strictEqual(setup.playerSchema.isDeath(), true);
            this.assert.strictEqual(setup.playerSchema.getPrivate(this.privateData.REVIVE_READY), true);
            this.assert.strictEqual(setup.playerSchema.privateData[this.privateData.DEATH_RESOLVING], false);
            this.assert.deepStrictEqual(setup.sceneChanges, []);
            setup.room.savePlayerStats = async () => true;
            this.assert.strictEqual(await setup.relocator.requestRevive(setup.playerSchema, setup.room), true);
            this.assert.deepStrictEqual(setup.sceneChanges, this.townChange);
            this.assert.deepStrictEqual(setup.client.sentMessages, [this.revivedMessage]);
        });
    }

    async testScheduledReviveTimeTellsTheReviveReady()
    {
        await this.test('the scheduled game over time of the disabled auto revive tells the revive ready', async () => {
            let setup = await this.deathBuilder.createRelocatorSetup(this.manualRevive);
            setup.event.reviveDelayMs = 1;
            let reviveReadyEvent = once(setup.eventsEmitter, this.reviveReadyEventKey);
            this.assert.strictEqual(setup.relocator.scheduleRevive(setup.event), true);
            this.assert.strictEqual((await reviveReadyEvent).shift(), setup.event);
            this.assert.strictEqual(setup.playerSchema.getPrivate(this.privateData.REVIVE_READY), true);
            this.assert.strictEqual(setup.revivedPlayers, 0);
        });
    }

    async testReviveRequestRevivesOnlyOnceAfterTheWait()
    {
        await this.test('the revive request revives in place only once and only after the wait', async () => {
            let setup = await this.deathBuilder.createRelocatorSetup(this.inPlaceManualRevive);
            this.deathBuilder.startDeath(setup);
            this.assert.strictEqual(await setup.relocator.requestRevive(setup.playerSchema, setup.room), false);
            this.assert.strictEqual(setup.revivedPlayers, 0);
            await setup.relocator.markReviveReady(setup.event);
            this.assert.strictEqual(await setup.relocator.requestRevive(setup.playerSchema, setup.room), true);
            this.assert.strictEqual(setup.revivedPlayers, 1);
            this.assert.strictEqual(setup.playerSchema.isDeath(), false);
            this.assert.strictEqual(setup.playerSchema.privateData[this.privateData.DEATH_RESOLVING], false);
            this.assert.strictEqual(await setup.relocator.requestRevive(setup.playerSchema, setup.room), false);
            this.assert.strictEqual(setup.revivedPlayers, 1);
            this.assert.deepStrictEqual(setup.sceneChanges, []);
        });
    }

    async testConcurrentReviveRequestsReviveOnce()
    {
        await this.test('two revive requests at the same time revive the player once', async () => {
            let setup = await this.createReadySetup(this.inPlaceManualRevive);
            let requestResults = await Promise.all([
                setup.relocator.requestRevive(setup.playerSchema, setup.room),
                setup.relocator.requestRevive(setup.playerSchema, setup.room)
            ]);
            this.assert.deepStrictEqual(requestResults, [true, false]);
            this.assert.strictEqual(setup.revivedPlayers, 1);
        });
    }

    async testScheduledResolutionAndReviveRequestConsumeOneItem()
    {
        await this.test('a scheduled resolution and a revive request at the same time consume one item', async () => {
            let setup = await this.createReadySetup(this.manualRevive, {restorationQty: 2});
            let inventoryManager = setup.playerSchema.inventory.manager;
            let decreaseItem = inventoryManager.decreaseItemQty;
            inventoryManager.decreaseItemQty = async (inventoryId, qty) => {
                await timersPromises.setImmediate();
                return await decreaseItem(inventoryId, qty);
            };
            let resolutionResults = await Promise.all([
                setup.relocator.resolveDeath(setup.event),
                setup.relocator.requestRevive(setup.playerSchema, setup.room)
            ]);
            this.assert.deepStrictEqual(resolutionResults, [true, false]);
            this.assert.deepStrictEqual(inventoryManager.decreasedItems, this.deathBuilder.consumedRestorationItem);
            this.assert.strictEqual(setup.revivedPlayers, 1);
            this.assert.strictEqual(setup.playerSchema.privateData[this.privateData.DEATH_RESOLVING], false);
            this.assert.strictEqual(await setup.relocator.requestRevive(setup.playerSchema, setup.room), false);
            this.assert.deepStrictEqual(inventoryManager.decreasedItems, this.deathBuilder.consumedRestorationItem);
        });
    }

    async testReviveRequestsOfOtherRoomsOrPlayersAreRejected()
    {
        await this.test('revive requests from another room, of a missing or alive player are rejected', async () => {
            let setup = await this.createReadySetup();
            this.assert.strictEqual(await setup.relocator.requestRevive(setup.playerSchema, {}), false);
            this.assert.strictEqual(await setup.relocator.requestRevive(false, setup.room), false);
            this.assert.strictEqual(await setup.relocator.requestRevive(null, setup.room), false);
            this.assert.strictEqual(setup.playerSchema.getPrivate(this.privateData.REVIVE_READY), true);
            setup.playerSchema.inState = GameConst.STATUS.ACTIVE;
            this.assert.strictEqual(await setup.relocator.requestRevive(setup.playerSchema, setup.room), false);
            this.assert.strictEqual(setup.revivedPlayers, 0);
            this.assert.deepStrictEqual(setup.sceneChanges, []);
        });
    }

    async testReviveRequestWithTeleportRevivesInTown()
    {
        await this.test('the revive request with teleport revives the player without item in town', async () => {
            let setup = await this.createReadySetup();
            this.assert.strictEqual(await setup.relocator.requestRevive(setup.playerSchema, setup.room), true);
            this.assert.deepStrictEqual(setup.sceneChanges, this.townChange);
            this.assert.deepStrictEqual(setup.client.sentMessages, [this.revivedMessage]);
            this.assert.strictEqual(setup.revivedPlayers, 0);
        });
    }

    async testReviveRequestWaitsThePlayingAdWithoutAskingAgain()
    {
        await this.test('the revive request waits the playing ad and then revives without asking again', async () => {
            let setup = await this.createReadySetup();
            let recordSceneChange = setup.room.broadcastSceneChange;
            setup.room.broadcastSceneChange = (client, playerSchema, data) => {
                recordSceneChange(client, playerSchema, data);
                setup.eventsEmitter.emit('sceneChange', data);
            };
            let townRevive = once(setup.eventsEmitter, 'sceneChange');
            setup.playerSchema.setPrivate(this.privateData.REVIVE_HOLD_UNTIL, Date.now() + AdsConst.VIDEOS_MAXIMUM_DURATION);
            this.assert.strictEqual(await setup.relocator.requestRevive(setup.playerSchema, setup.room), true);
            this.assert.deepStrictEqual(setup.sceneChanges, []);
            setup.playerSchema.setPrivate(this.privateData.REVIVE_HOLD_UNTIL, 0);
            await townRevive;
            this.assert.deepStrictEqual(setup.sceneChanges, this.townChange);
            this.assert.deepStrictEqual(setup.client.sentMessages, [this.revivedMessage]);
            this.assert.deepStrictEqual(
                setup.emittedEvents.map(emitted => emitted.eventKey),
                ['reldens.playerReviveReady', 'reldens.playerReviveBefore']
            );
        });
    }

    async testReviveOptionsAndTheirDefaults()
    {
        await this.test('auto revive and auto consume are enabled when missing and follow the config', async () => {
            let defaultRelocator = (await this.deathBuilder.createRelocatorSetup()).relocator;
            this.assert.strictEqual(defaultRelocator.autoReviveEnabled, true);
            this.assert.strictEqual(defaultRelocator.autoConsumeEnabled, true);
            let disabledRelocator = (await this.deathBuilder.createRelocatorSetup(
                Object.assign({[this.paths.AUTO_CONSUME_RESTORATION_ITEM]: false}, this.manualRevive)
            )).relocator;
            this.assert.strictEqual(disabledRelocator.autoReviveEnabled, false);
            this.assert.strictEqual(disabledRelocator.autoConsumeEnabled, false);
        });
    }

    async testDeathConfigIsReadOnce()
    {
        await this.test('a player death uses the loaded config values until the config is loaded again', async () => {
            let setup = await this.deathBuilder.createRelocatorSetup({
                [this.paths.AUTO_REVIVE]: true,
                [this.paths.AUTO_CONSUME_RESTORATION_ITEM]: true
            }, {restorationQty: 1});
            let deathConfig = setup.relocator.config.server.players.death;
            deathConfig.autoRevive = false;
            deathConfig.autoConsumeRestorationItem = false;
            deathConfig.restorationItemKey = 'other-item';
            this.deathBuilder.startDeath(setup);
            this.assert.strictEqual(setup.relocator.autoReviveEnabled, true);
            this.assert.strictEqual(setup.relocator.autoConsumeEnabled, true);
            this.assert.strictEqual(
                setup.relocator.findRestorationItem(setup.playerSchema).key,
                this.deathBuilder.restorationItemKey
            );
            setup.relocator.loadConfig();
            this.assert.strictEqual(setup.relocator.autoReviveEnabled, false);
            this.assert.strictEqual(setup.relocator.autoConsumeEnabled, false);
            this.assert.strictEqual(setup.relocator.findRestorationItem(setup.playerSchema), false);
        });
    }

    async testReviveInTownWithoutEventData()
    {
        await this.test('the town revive does nothing without an event or its player', async () => {
            let setup = await this.deathBuilder.createRelocatorSetup();
            for(let emptyEvent of [null, {}]){
                this.assert.strictEqual(await setup.relocator.reviveInTown(emptyEvent), false);
            }
            this.assert.deepStrictEqual(setup.sceneChanges, []);
        });
    }

    async testReviveWaitSecondsAreRoundedUp()
    {
        await this.test('the revive wait seconds are rounded up and never below one second', async () => {
            let setup = await this.deathBuilder.createRelocatorSetup();
            let waitCases = [
                {reviveAt: Date.now() + 10000, seconds: 10},
                {reviveAt: Date.now() - 5000, seconds: 1},
                {reviveAt: null, seconds: 1}
            ];
            for(let waitCase of waitCases){
                setup.playerSchema.setPrivate(this.privateData.REVIVE_AT, waitCase.reviveAt);
                this.assert.strictEqual(setup.relocator.fetchReviveWaitSeconds(setup.playerSchema), waitCase.seconds);
            }
        });
    }

}

module.exports.TestPlayerDeathAutoRevive = TestPlayerDeathAutoRevive;
