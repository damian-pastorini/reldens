/**
 *
 * Reldens - Test Player Death Relocator Failures
 *
 */

const { BaseTest } = require('./base-test');
const { DeathRelocationBuilder } = require('./fixtures/death-relocation-builder');
const { ActionsConst } = require('../lib/actions/constants');
const { AdsConst } = require('../lib/ads/constants');
const { GameConst } = require('../lib/game/constants');
const { ScheduledTimeouts } = require('./fixtures/scheduled-timeouts');
const { LoggerOutputCapture } = require('./fixtures/logger-output-capture');
const { Logger, sc } = require('@reldens/utils');
const timersPromises = require('timers/promises');

class TestPlayerDeathRelocatorFailures extends BaseTest
{

    constructor(config)
    {
        super(config);
        this.deathBuilder = new DeathRelocationBuilder();
        this.roomBuilder = this.deathBuilder.roomBuilder;
        this.deathTimeOutMs = 5;
        this.deathTimeOutWaitMs = 30;
        this.deathTimerKey = ActionsConst.DEATH.PRIVATE_DATA.PLAYER_DEATH_TIMER;
        this.holdKey = ActionsConst.DEATH.PRIVATE_DATA.REVIVE_HOLD_UNTIL;
    }

    assertRevivedInTown(setup)
    {
        this.assert.deepStrictEqual(setup.sceneChanges, this.deathBuilder.townSceneChange);
        this.assert.strictEqual(setup.savedStats, 1);
        this.assert.strictEqual(setup.revivedPlayers, 0);
    }

    async testFailedTownStateSaveRevivesWhereThePlayerDied()
    {
        await this.test('a failed town state save restores the state and revives the player where it died', async () => {
            let setup = await this.deathBuilder.createRelocatorSetup({}, {saveResult: false});
            this.assert.strictEqual(await setup.relocator.resolveDeath(setup.event), true);
            this.assert.strictEqual(setup.savedStates, 1);
            this.assert.deepStrictEqual(setup.playerSchema.state, setup.initialState);
            this.assert.deepStrictEqual(setup.broadcasts, []);
            this.assert.deepStrictEqual(setup.sceneChanges, []);
            this.assert.strictEqual(setup.playerBody.isChangingScene, false);
            this.assert.strictEqual(setup.revivedPlayers, 1);
            this.assert.strictEqual(setup.savedStats, 1);
            this.assert.deepStrictEqual(setup.client.sentMessages, [{act: GameConst.REVIVED, t: 'session-7'}]);
        });
    }

    async testFailedStateSaveInTownStillRevives()
    {
        await this.test('a failed state save in the town still revives the player on the return point', async () => {
            let townRoom = this.roomBuilder.townRoom;
            let setup = await this.deathBuilder.createRelocatorSetup(
                {},
                {currentRoomName: townRoom.roomName, saveResult: false}
            );
            this.assert.strictEqual(await setup.relocator.resolveDeath(setup.event), true);
            this.assert.strictEqual(setup.savedStates, 1);
            this.assert.deepStrictEqual(setup.positionedPlayers, [{
                id: 'session-7',
                x: townRoom.returnPointDefault.x,
                y: townRoom.returnPointDefault.y
            }]);
            this.assert.strictEqual(setup.revivedPlayers, 1);
            this.assert.deepStrictEqual(setup.sceneChanges, []);
        });
    }

    async testUnknownTownRoomRevivesWhereThePlayerDied()
    {
        await this.test('an unknown town room disables the teleport and revives the player where it died', async () => {
            let setup = await this.deathBuilder.createRelocatorSetup(
                {[ActionsConst.DEATH.CONFIG_PATHS.TELEPORT_ROOM_ID]: 999},
                {restorationQty: 1}
            );
            this.assert.strictEqual(setup.isTownRoomLoaded, false);
            this.assert.strictEqual(setup.relocator.townRoom, false);
            this.assert.strictEqual(setup.relocator.teleportEnabled, false);
            this.assert.strictEqual(await setup.relocator.resolveDeath(setup.event), true);
            this.assert.deepStrictEqual(setup.loadedRooms, []);
            this.assert.deepStrictEqual(setup.sceneChanges, []);
            this.assert.strictEqual(setup.savedStates, 0);
            this.assert.strictEqual(setup.revivedPlayers, 1);
            this.assert.deepStrictEqual(setup.playerSchema.inventory.manager.decreasedItems, []);
            this.assert.deepStrictEqual(setup.playerSchema.state, setup.initialState);
        });
    }

    async testRestorationItemIsUsedWhileTheAdPlays()
    {
        await this.test('a restoration item is used without waiting the revive hold of a playing resurrection ad', async () => {
            let setup = await this.deathBuilder.createRelocatorSetup({}, {restorationQty: 1});
            setup.playerSchema.setPrivate(this.holdKey, Date.now() + AdsConst.VIDEOS_MAXIMUM_DURATION);
            this.assert.strictEqual(await setup.relocator.resolveDeath(setup.event), true);
            this.deathBuilder.assertRevivedWithRestorationItem(this.assert, setup);
            this.assert.strictEqual(sc.hasOwn(setup.playerSchema.privateData, this.deathTimerKey), false);
        });
    }

    async testUnusableRestorationItemRevivesInTown()
    {
        await this.test('a restoration item that is not configured, missing or without quantity is not used', async () => {
            let itemKeyPath = ActionsConst.DEATH.CONFIG_PATHS.RESTORATION_ITEM_KEY;
            let unusableCases = [
                {setupOptions: {restorationQty: 1}, configValues: {[itemKeyPath]: ''}},
                {setupOptions: {restorationQty: 1}, configValues: {[itemKeyPath]: 'other_item'}},
                {setupOptions: {restorationQty: -1}, configValues: {}},
                {setupOptions: {restorationQty: '0'}, configValues: {}},
                {setupOptions: {restorationQty: 'none'}, configValues: {}}
            ];
            for(let unusableCase of unusableCases){
                let setup = await this.deathBuilder.createRelocatorSetup(
                    unusableCase.configValues,
                    unusableCase.setupOptions
                );
                this.assert.strictEqual(await setup.relocator.resolveDeath(setup.event), true);
                this.assert.deepStrictEqual(setup.playerSchema.inventory.manager.decreasedItems, []);
                this.assertRevivedInTown(setup);
            }
        });
    }

    async testRestorationItemNotConsumedRevivesInTown()
    {
        await this.test('a restoration item the locked inventory does not consume, used automatically or chosen, revives the player in town and never where it died', async () => {
            for(let configValues of [{}, this.deathBuilder.askedRestorationItemConfig]){
                let setup = await this.deathBuilder.createRelocatorSetup(configValues, {restorationQty: 1});
                this.deathBuilder.startDeath(setup);
                setup.relocator.chooseRestorationItem(setup.playerSchema, setup.room, true);
                setup.playerSchema.inventory.manager.decreaseItemQty = async () => false;
                this.assert.deepStrictEqual(
                    [
                        setup.relocator.isRestorationItemUsed(setup.playerSchema),
                        await setup.relocator.resolveDeath(setup.event),
                        setup.relocator.findRestorationItem(setup.playerSchema).qty
                    ],
                    [true, true, 1]
                );
                this.assertRevivedInTown(setup);
            }
        });
    }

    async testPlayerWithoutInventoryRevivesInTown()
    {
        await this.test('a player without inventory revives in town', async () => {
            let setup = await this.deathBuilder.createRelocatorSetup({}, {restorationQty: 1});
            setup.playerSchema.inventory = null;
            this.assert.strictEqual(await setup.relocator.resolveDeath(setup.event), true);
            this.assertRevivedInTown(setup);
        });
    }

    async testAdStartedAtTheMaximumWaitIsNotWaited()
    {
        await this.test('a revive hold that reached its time is not waited', async () => {
            let setup = await this.deathBuilder.createRelocatorSetup();
            setup.playerSchema.setPrivate(this.holdKey, Date.now());
            this.assert.strictEqual(await setup.relocator.resolveDeath(setup.event), true);
            this.assert.strictEqual(sc.hasOwn(setup.playerSchema.privateData, this.deathTimerKey), false);
            this.assertRevivedInTown(setup);
        });
    }

    async testFailedResurrectionAdIsNotWaited()
    {
        await this.test('a revive hold released by a failed resurrection ad is not waited and the player revives in town', async () => {
            let setup = await this.deathBuilder.createRelocatorSetup();
            setup.playerSchema.setPrivate(this.holdKey, 0);
            this.assert.strictEqual(await setup.relocator.resolveDeath(setup.event), true);
            this.assert.strictEqual(sc.hasOwn(setup.playerSchema.privateData, this.deathTimerKey), false);
            this.assertRevivedInTown(setup);
        });
    }

    async testScheduledResolutionRevivesAfterTheTimeOut()
    {
        await this.test('the scheduled death resolution revives the player in town after the game over time', async () => {
            let setup = await this.deathBuilder.createRelocatorSetup();
            setup.event.reviveDelayMs = this.deathTimeOutMs;
            this.assert.strictEqual(setup.relocator.scheduleRevive(setup.event), true);
            this.assert.deepStrictEqual(setup.sceneChanges, []);
            await timersPromises.setTimeout(this.deathTimeOutWaitMs);
            this.assertRevivedInTown(setup);
        });
    }

    async testNewDeathReplacesThePendingResolution()
    {
        await this.test('a new death replaces the pending death resolution so it runs once', async () => {
            let setup = await this.deathBuilder.createRelocatorSetup();
            setup.event.reviveDelayMs = this.deathTimeOutMs;
            setup.relocator.scheduleRevive(setup.event);
            setup.relocator.scheduleRevive(setup.event);
            await timersPromises.setTimeout(this.deathTimeOutWaitMs);
            this.assertRevivedInTown(setup);
            this.assert.strictEqual(setup.client.sentMessages.length, 1);
        });
    }

    async testRejectedResolutionIsCaught()
    {
        await this.test('a rejected scheduled death resolution is caught and never revives the player', async () => {
            let setup = await this.deathBuilder.createRelocatorSetup({}, {restorationQty: 1});
            setup.event.reviveDelayMs = this.deathTimeOutMs;
            setup.playerSchema.inventory.manager.decreaseItemQty = async () => Promise.reject({message: 'Storage.'});
            this.assert.strictEqual(setup.relocator.scheduleRevive(setup.event), true);
            let loggedText = await LoggerOutputCapture.capture(Logger.logLevels.error, async () => {
                await timersPromises.setTimeout(this.deathTimeOutWaitMs);
            });
            this.assert.ok(loggedText.includes('Death resolution error, the revive can be resolved again.'), loggedText);
            this.assert.ok(loggedText.includes('Storage.'), loggedText);
            this.assert.strictEqual(setup.revivedPlayers, 0);
            this.assert.deepStrictEqual(setup.sceneChanges, []);
            this.assert.strictEqual(setup.savedStats, 0);
            clearTimeout(setup.playerSchema.getPrivate(this.deathTimerKey));
        });
    }

    async testARejectedDeathTimerActionIsLogged()
    {
        await this.test('a rejected death timer action is logged with its error', async () => {
            let setup = await this.deathBuilder.createRelocatorSetup();
            let scheduledTimeouts = new ScheduledTimeouts();
            await scheduledTimeouts.capture(async () => setup.relocator.scheduleDeathTimer(
                setup.event,
                this.deathTimeOutMs,
                async () => {
                    throw {message: 'The death timer failed.'};
                }
            ));
            let loggedText = await LoggerOutputCapture.capture(Logger.logLevels.error, async () => {
                this.assert.deepStrictEqual(scheduledTimeouts.runAll(), [this.deathTimeOutMs]);
                await timersPromises.setImmediate();
            });
            this.assert.ok(loggedText.includes('Death resolution error.'), loggedText);
            this.assert.ok(loggedText.includes('The death timer failed.'), loggedText);
        });
    }

    captureScheduledRetries(setup)
    {
        let scheduledRetries = [];
        setup.relocator.scheduleDeathTimer = (event, delayMs, timerAction) => {
            scheduledRetries.push({event, delayMs, timerAction});
            return true;
        };
        return scheduledRetries;
    }

    async testFailedAutomaticTownReviveIsRetried()
    {
        await this.test('a failed automatic town revive keeps the player dead and is retried until it works', async () => {
            let setup = await this.deathBuilder.createRelocatorSetup();
            let scheduledRetries = this.captureScheduledRetries(setup);
            setup.room.savePlayerStats = async () => Promise.reject({message: 'Storage.'});
            this.assert.strictEqual(await setup.relocator.resolveDeath(setup.event), false);
            this.assert.strictEqual(setup.playerSchema.isDeath(), true);
            this.assert.strictEqual(setup.playerSchema.privateData[ActionsConst.DEATH.PRIVATE_DATA.DEATH_RESOLVING], false);
            this.assert.deepStrictEqual(setup.sceneChanges, []);
            this.assert.deepStrictEqual(setup.client.sentMessages, []);
            this.assert.deepStrictEqual(
                scheduledRetries.map(retry => retry.delayMs),
                [ActionsConst.DEATH.DEFAULTS.REVIVE_RETRY_MS]
            );
            this.assert.strictEqual([...scheduledRetries].shift().event, setup.event);
            this.assert.strictEqual(await scheduledRetries.shift().timerAction(), false);
            this.assert.strictEqual(scheduledRetries.length, 1);
            setup.room.savePlayerStats = async () => true;
            this.assert.strictEqual(await scheduledRetries.shift().timerAction(), true);
            this.assert.deepStrictEqual(scheduledRetries, []);
            this.assert.deepStrictEqual(setup.sceneChanges, this.deathBuilder.townSceneChange);
            this.assert.deepStrictEqual(setup.client.sentMessages, [{act: GameConst.REVIVED, t: 'session-7'}]);
        });
    }

    async testUnresolvedAutomaticReviveIsRetried()
    {
        await this.test('an automatic revive that returns false without an error is retried', async () => {
            let setup = await this.deathBuilder.createRelocatorSetup({}, {restorationQty: 1});
            let scheduledRetries = this.captureScheduledRetries(setup);
            setup.event.revivePlayerCallback = async () => false;
            this.assert.strictEqual(await setup.relocator.resolveDeath(setup.event), false);
            this.assert.strictEqual(scheduledRetries.length, 1);
        });
    }

    async testFailedManualReviveIsNotRetried()
    {
        await this.test('a failed revive with the auto revive disabled waits for the player to ask again', async () => {
            let setup = await this.deathBuilder.createRelocatorSetup(this.deathBuilder.manualReviveConfig);
            let scheduledRetries = this.captureScheduledRetries(setup);
            setup.room.savePlayerStats = async () => Promise.reject({message: 'Storage.'});
            this.assert.strictEqual(await setup.relocator.resolveDeath(setup.event), false);
            this.assert.deepStrictEqual(scheduledRetries, []);
        });
    }

    async testRetryOfAPlayerThatLeftOrIsAliveDoesNothing()
    {
        await this.test('the retry of a player that left or is alive revives nothing and stops retrying', async () => {
            for(let setupOptions of [{activePlayers: []}, {inState: GameConst.STATUS.ACTIVE}]){
                let setup = await this.deathBuilder.createRelocatorSetup({}, setupOptions);
                let scheduledRetries = this.captureScheduledRetries(setup);
                this.assert.strictEqual(await setup.relocator.resolveDeath(setup.event), false);
                this.assert.deepStrictEqual(scheduledRetries, []);
                this.assert.deepStrictEqual(setup.sceneChanges, []);
                this.assert.strictEqual(setup.revivedPlayers, 0);
            }
        });
    }

}

module.exports.TestPlayerDeathRelocatorFailures = TestPlayerDeathRelocatorFailures;
