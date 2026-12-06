/**
 *
 * Reldens - Test Timing Object Cooldown
 *
 * Covers the rest of a timing object with a "timingCooldown" private param: every timing that reaches its end starts
 * the rest once its completion settles (a reward added, no reward rolled, a reward the inventory does not add, a player
 * dead or gone at the end, a rejected completion that is logged), and while it lasts every interaction gets the busy
 * answer (the one of the player that just used the object too) and a hit starts nothing; a rest that ended lets the
 * next hit and interaction start the timing. A timing cancelled or stopped before its end starts no rest, and a missing,
 * zero, negative or not numeric cooldown means no rest at all. The timing end timer and its checks interval are
 * captured (TimingObjectBuilder) and run the way they are due: the end of a timing shorter than the 100 ms check runs
 * before any check, a longer one gets one check and never ends, so no case depends on the machine load (ISSUE #659).
 *
 */

const { BaseTest } = require('./base-test');
const { TimingObjectBuilder } = require('./fixtures/timing-object-builder');
const { LoggerOutputCapture } = require('./fixtures/logger-output-capture');
const { ObjectsConst } = require('../lib/objects/constants');
const { GameConst } = require('../lib/game/constants');
const { Logger, sc } = require('@reldens/utils');

class TestTimingObjectCooldown extends BaseTest
{

    constructor(config)
    {
        super(config);
        this.timingBuilder = new TimingObjectBuilder();
        this.restMs = 60000;
        this.rejectedAddError = 'Storage.';
        this.completedActions = ['timingStart', 'timingComplete'];
        this.cancelledActions = ['timingStart', 'timingCancel'];
        this.startedByBoth = [false, true, true, ['timingStart', 'timingStart']];
    }

    /**
     * @param {Object} privateParams
     * @param {number} timingDuration
     * @param {Function} changeTiming
     * @returns {Promise<Object>}
     */
    async runTiming(privateParams, timingDuration, changeTiming)
    {
        let timingSetup = this.timingBuilder.createTimingSetup(
            Object.assign({}, this.timingBuilder.oreRewards, privateParams),
            timingDuration
        );
        timingSetup.loggedLines = await LoggerOutputCapture.capture(Logger.logLevels.error, async () => {
            await this.timingBuilder.startCapturedTiming(timingSetup);
            await changeTiming(timingSetup);
            timingSetup.endTimerDelay = timingSetup.timers.scheduledTimeouts[0].delayMs;
            timingSetup.endedAt = Date.now();
            if(timingSetup.endTimerDelay < timingSetup.timers.scheduledIntervals[0].delayMs){
                await this.timingBuilder.endTiming(timingSetup);
            }
            this.timingBuilder.runTimingCheck(timingSetup);
        });
        timingSetup.checkedAt = Date.now();
        timingSetup.playerSchema.inState = GameConst.STATUS.ACTIVE;
        timingSetup.playerSchema.state = {x: this.timingBuilder.objectPosition, y: this.timingBuilder.objectPosition};
        timingSetup.roomPlayers = {[this.timingBuilder.sessionId]: timingSetup.playerSchema};
        timingSetup.timingObject.runOnHit = true;
        return timingSetup;
    }

    /**
     * @param {Object} timingSetup
     * @returns {Promise<Array<any>>}
     */
    async interactAndHit(timingSetup)
    {
        let timingObject = timingSetup.timingObject;
        let firstSentCount = timingSetup.client.sentActions.length;
        let isInteractionRefused = false === await timingObject.executeMessageActions(
            timingSetup.client,
            this.timingBuilder.interactionMessage,
            timingSetup.room,
            timingSetup.playerSchema
        );
        let interactionActive = timingObject.isActive;
        timingObject.stopTiming();
        timingObject.onHit({room: timingSetup.room, bodyA: {playerId: this.timingBuilder.sessionId}, bodyB: {}});
        let hitActive = timingObject.isActive;
        timingObject.stopTiming();
        return [isInteractionRefused, interactionActive, hitActive, timingSetup.client.sentActions.slice(firstSentCount)];
    }

    /**
     * @param {Object} timingSetup
     * @param {Object} endCase
     * @returns {Promise<void>}
     */
    async assertRestAfterTheEnd(timingSetup, endCase)
    {
        let restStart = timingSetup.timingObject.cooldownEndTime - this.restMs;
        this.assert.deepStrictEqual(
            [timingSetup.endTimerDelay, timingSetup.endedAt <= restStart, restStart <= timingSetup.checkedAt],
            [this.timingBuilder.shortTimingDuration, true, true]
        );
        this.assert.deepStrictEqual(
            [timingSetup.client.sentActions, timingSetup.addedItems, timingSetup.loggedLines],
            [endCase.endActions, endCase.addedItems, endCase.loggedLines]
        );
        this.assert.deepStrictEqual(await this.interactAndHit(timingSetup), [true, false, false, ['timingBusy']]);
        this.assert.strictEqual(timingSetup.playerSchema.getPrivate(this.timingBuilder.activeTimingKey), null);
        timingSetup.timingObject.cooldownEndTime = Date.now() - 1;
        this.assert.deepStrictEqual(
            await this.interactAndHit(timingSetup),
            this.startedByBoth
        );
    }

    async testEveryTimingThatReachedItsEndRestsTheObject()
    {
        await this.test('every timing that reached its end rests the object, even with no reward or a failed end', async () => {
            let rejectedLine = sc.toJsonString(
                ['ERROR -', 'Timing object "'+this.timingBuilder.objectKey+'" completion error: '+this.rejectedAddError]
            );
            let endCases = [
                {changeTiming: () => true, addedItems: ['ore']},
                {privateParams: {rewards: []}, changeTiming: () => true},
                {privateParams: {timingCooldown: String(this.restMs)}, changeTiming: () => true, addedItems: ['ore']},
                {changeTiming: (timingSetup) => {
                    timingSetup.playerSchema.inventory.manager.addItem = async () => false;
                }, endActions: this.cancelledActions},
                {changeTiming: (timingSetup) => {
                    timingSetup.playerSchema.inState = GameConst.STATUS.DEATH;
                }, endActions: this.cancelledActions},
                {changeTiming: (timingSetup) => {
                    timingSetup.roomPlayers = {};
                }, endActions: ['timingStart']},
                {changeTiming: (timingSetup) => {
                    timingSetup.playerSchema.inventory.manager.addItem = async () => Promise.reject(
                        {message: this.rejectedAddError}
                    );
                }, endActions: ['timingStart'], loggedLines: rejectedLine}
            ];
            for(let endCaseProps of endCases){
                let endCase = Object.assign(
                    {privateParams: {}, endActions: this.completedActions, addedItems: [], loggedLines: ''},
                    endCaseProps
                );
                let timingSetup = await this.runTiming(
                    Object.assign({timingCooldown: this.restMs}, endCase.privateParams),
                    this.timingBuilder.shortTimingDuration,
                    endCase.changeTiming
                );
                await this.assertRestAfterTheEnd(timingSetup, endCase);
            }
        });
    }

    async testCompletionWithoutRewardTellsTheClientAndRests()
    {
        await this.test('a completion that rolls no reward sends rewarded false and still rests the object', async () => {
            let timingSetup = await this.runTiming(
                {timingCooldown: this.restMs, rewards: []},
                this.timingBuilder.shortTimingDuration,
                () => true
            );
            this.assert.deepStrictEqual(
                [...timingSetup.client.sentMessages].pop(),
                {act: 'timingComplete', id: this.timingBuilder.objectId, key: this.timingBuilder.objectKey, rewarded: false}
            );
            this.assert.strictEqual(timingSetup.timingObject.cooldownEndTime > Date.now(), true);
        });
    }

    async testCancelledOrStoppedTimingStartsNoRest()
    {
        await this.test('a timing cancelled or stopped before its end starts no rest and the object starts at once', async () => {
            let objectPosition = this.timingBuilder.objectPosition;
            let outOfReachPosition = this.timingBuilder.outOfReachPosition;
            let stopCases = [
                {privateParams: {cancelOnMove: true}, changeTiming: (timingSetup) => {
                    timingSetup.playerSchema.state = {x: objectPosition + 1, y: objectPosition};
                }},
                {privateParams: {cancelOnHit: true}, changeTiming: (timingSetup) => {
                    timingSetup.playerSchema.stats[this.timingBuilder.affectedProperty] = this.timingBuilder.startHp - 10;
                }},
                {privateParams: {cancelOnOutOfRange: true}, changeTiming: (timingSetup) => {
                    timingSetup.playerSchema.state = {x: outOfReachPosition, y: outOfReachPosition};
                }},
                {changeTiming: (timingSetup) => {
                    timingSetup.playerSchema.inState = GameConst.STATUS.DEATH;
                }},
                {changeTiming: async (timingSetup) => timingSetup.timingObject.executeMessageActions(
                    timingSetup.client,
                    {act: ObjectsConst.TIMING_CANCEL_REQUEST, id: this.timingBuilder.objectId},
                    timingSetup.room,
                    timingSetup.playerSchema
                )},
                {changeTiming: (timingSetup) => {
                    timingSetup.roomPlayers = {};
                }, endActions: ['timingStart']}
            ];
            for(let stopCaseProps of stopCases){
                let stopCase = Object.assign({privateParams: {}, endActions: this.cancelledActions}, stopCaseProps);
                let timingSetup = await this.runTiming(
                    Object.assign({timingCooldown: this.restMs}, stopCase.privateParams),
                    this.timingBuilder.timingDuration,
                    stopCase.changeTiming
                );
                this.assert.deepStrictEqual(
                    [timingSetup.client.sentActions, timingSetup.timingObject.cooldownEndTime, timingSetup.addedItems],
                    [stopCase.endActions, 0, []]
                );
                this.assert.deepStrictEqual(
                    await this.interactAndHit(timingSetup),
                    this.startedByBoth
                );
            }
        });
    }

    async testNoCooldownValueMeansNoRest()
    {
        await this.test('a missing, zero, negative or not numeric cooldown lets the object start right after its end', async () => {
            for(let restParams of [{}, {timingCooldown: 0}, {timingCooldown: -this.restMs}, {timingCooldown: 'never'}]){
                let timingSetup = await this.runTiming(restParams, this.timingBuilder.shortTimingDuration, () => true);
                this.assert.deepStrictEqual(
                    [timingSetup.client.sentActions, timingSetup.addedItems],
                    [this.completedActions, ['ore']]
                );
                this.assert.deepStrictEqual(
                    await this.interactAndHit(timingSetup),
                    this.startedByBoth
                );
            }
        });
    }

}

module.exports.TestTimingObjectCooldown = TestTimingObjectCooldown;
