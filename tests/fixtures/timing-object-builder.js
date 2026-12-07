/**
 *
 * Reldens - TimingObjectBuilder
 *
 * Builds a timing object with the given private params, duration and config values (the locked config enables
 * server/objects/timing/lockPlayer), placed with its interaction area, and the setup around it: the player schema in
 * reach with its stats, private data, states and a body that records its stops, an inventory that records the added
 * items, a client that records the sent actions and messages and the room that finds the player and the client by the
 * session and records the cleared movement intervals. The timing end timer and its checks interval are captured
 * (ScheduledTimeouts, the setup timers) instead of started, so every test runs them when it needs: one check of the
 * running timing (never after it ended, its interval is cleared then) and the end timer, with no real wait. It runs a
 * timing with a player change and one check, starts and ends a reward timing with the given item add (every add records
 * the object and player timing state at the moment it runs, the busy state while the reward is added), and asserts a
 * busy timing and a timing end that freed the object and the player.
 *
 */

const { GameplayPlayerBuilder } = require('./gameplay-player-builder');
const { ScheduledTimeouts } = require('./scheduled-timeouts');
const { TimingObject } = require('../../lib/objects/server/object/type/timing-object');
const { ObjectsConst } = require('../../lib/objects/constants');
const { GameConst } = require('../../lib/game/constants');
const { sc } = require('@reldens/utils');

class TimingObjectBuilder
{

    constructor()
    {
        this.affectedProperty = 'hp';
        this.startHp = 100;
        this.timingDuration = 5000;
        this.shortTimingDuration = 50;
        this.objectId = 1;
        this.objectKey = 'timing_object';
        this.secondObjectKey = 'second_timing_object';
        this.objectPosition = 100;
        this.outOfReachPosition = 300;
        this.sessionId = 'session-1';
        this.activeTimingKey = ObjectsConst.ACTIVE_TIMING_KEY;
        this.interactionMessage = {act: ObjectsConst.OBJECT_INTERACTION, id: this.objectId};
        this.freePlayer = {inState: GameConst.STATUS.ACTIVE, runningTiming: false};
        this.oreRewards = {rewards: [{key: 'ore', rate: 100}]};
        this.configValues = {
            'client/actions/skills/affectedProperty': this.affectedProperty,
            'server/objects/actions/interactionsDistance': 50
        };
        this.lockedConfigValues = Object.assign({'server/objects/timing/lockPlayer': true}, this.configValues);
    }

    /**
     * @param {Object} privateParams
     * @param {number} [timingDuration]
     * @param {string} [objectKey]
     * @param {Object} [configValues]
     * @returns {TimingObject}
     */
    createTimingObject(
        privateParams,
        timingDuration = this.timingDuration,
        objectKey = this.objectKey,
        configValues = this.configValues
    ){
        let timingObject = new TimingObject({
            events: {},
            config: {
                get: (path) => configValues[path],
                getWithoutLogs: (path, defaultValue) => sc.get(configValues, path, defaultValue)
            },
            dataServer: {},
            client_key: objectKey,
            id: this.objectId,
            client_params: sc.toJsonString({timingDuration}),
            private_params: sc.toJsonString(privateParams)
        });
        timingObject.setupInteractionArea(false, this.objectPosition, this.objectPosition);
        return timingObject;
    }

    /**
     * @param {Object} privateParams
     * @param {number} [timingDuration]
     * @param {Object} [configValues]
     * @returns {Object}
     */
    createTimingSetup(privateParams, timingDuration = this.timingDuration, configValues = this.configValues)
    {
        let timingSetup = {
            timingObject: this.createTimingObject(privateParams, timingDuration, this.objectKey, configValues),
            client: {sessionId: this.sessionId, sentActions: [], sentMessages: []},
            timers: new ScheduledTimeouts(),
            addedItems: [],
            bodyStops: [],
            clearedIntervals: [],
            playerSchema: GameplayPlayerBuilder.createPlayerSchema({
                sessionId: this.sessionId,
                stats: {[this.affectedProperty]: this.startHp},
                physicalBody: {
                    isChangingScene: false,
                    stopMove: () => timingSetup.bodyStops.push('stopMove'),
                    resetAuto: () => timingSetup.bodyStops.push('resetAuto')
                }
            })
        };
        timingSetup.client.send = (type, data) => {
            timingSetup.client.sentMessages.push(data);
            timingSetup.client.sentActions.push(data.act);
        };
        timingSetup.playerSchema.state = {x: this.objectPosition, y: this.objectPosition};
        timingSetup.playerSchema.inventory = {
            manager: {
                createItemInstance: (itemKey) => ({key: itemKey}),
                addItem: async (item) => timingSetup.addedItems.push(item.key)
            }
        };
        timingSetup.roomPlayers = {[timingSetup.client.sessionId]: timingSetup.playerSchema};
        timingSetup.room = {
            config: timingSetup.timingObject.config,
            playerBySessionIdFromState: (sessionId) => sc.get(timingSetup.roomPlayers, sessionId, false),
            getClientById: (sessionId) => sessionId === timingSetup.client.sessionId ? timingSetup.client : false,
            clearMovementIntervals: (playerId) => timingSetup.clearedIntervals.push(playerId)
        };
        return timingSetup;
    }

    /**
     * @param {Object} privateParams
     * @param {Object} playerCase
     * @returns {Object}
     */
    createPlayerCaseSetup(privateParams, playerCase)
    {
        let timingSetup = this.createTimingSetup(privateParams);
        timingSetup.playerSchema.inState = playerCase.inState;
        timingSetup.playerSchema.setPrivate(this.activeTimingKey, playerCase.runningTiming);
        return timingSetup;
    }

    /**
     * @param {Object} privateParams
     * @param {Function} changePlayer
     * @param {Object} [configValues]
     * @returns {Promise<Object>}
     */
    async runTimingWithPlayerChange(privateParams, changePlayer, configValues = this.configValues)
    {
        let timingSetup = this.createTimingSetup(privateParams, this.timingDuration, configValues);
        await this.startCapturedTiming(timingSetup);
        await changePlayer(timingSetup.playerSchema, timingSetup);
        this.runTimingCheck(timingSetup);
        return {
            sentActions: timingSetup.client.sentActions,
            isActive: timingSetup.timingObject.isActive,
            activeTiming: timingSetup.playerSchema.getPrivate(this.activeTimingKey),
            movementLocked: timingSetup.playerSchema.getPrivate(ObjectsConst.TIMING_MOVEMENT_LOCKED)
        };
    }

    /**
     * @param {Object} timingSetup
     * @returns {Promise<void>}
     */
    async startCapturedTiming(timingSetup)
    {
        await timingSetup.timers.capture(() => timingSetup.timingObject.startTiming(
            timingSetup.client,
            timingSetup.room,
            timingSetup.playerSchema
        ));
    }

    /**
     * @param {Object} timingSetup
     */
    runTimingCheck(timingSetup)
    {
        if(!timingSetup.timingObject.isActive){
            return;
        }
        timingSetup.timers.scheduledIntervals[0].intervalCallback();
    }

    /**
     * @param {Object} timingSetup
     * @returns {Promise<void>}
     */
    async endTiming(timingSetup)
    {
        let endTimer = timingSetup.timers.scheduledTimeouts.shift();
        await endTimer.timeoutCallback();
    }

    /**
     * @param {Function|false} [addItem]
     * @returns {Promise<Object>}
     */
    async startRewardTiming(addItem = false)
    {
        let timingSetup = this.createTimingSetup(this.oreRewards, this.shortTimingDuration);
        let settleAdd = addItem || timingSetup.playerSchema.inventory.manager.addItem;
        timingSetup.addTimingStates = [];
        timingSetup.playerSchema.inventory.manager.addItem = async (item) => {
            timingSetup.addTimingStates.push([
                timingSetup.timingObject.isActive,
                timingSetup.timingObject.timingPlayer === timingSetup.playerSchema,
                timingSetup.playerSchema.getPrivate(this.activeTimingKey)
            ]);
            return await settleAdd(item);
        };
        await this.startCapturedTiming(timingSetup);
        return timingSetup;
    }

    /**
     * @param {Function|false} [addItem]
     * @returns {Promise<Object>}
     */
    async runRewardTiming(addItem = false)
    {
        let timingSetup = await this.startRewardTiming(addItem);
        await this.endTiming(timingSetup);
        return timingSetup;
    }

    /**
     * @param {Object} assert
     * @param {Object} timingSetup
     */
    assertBusyTiming(assert, timingSetup)
    {
        assert.strictEqual(timingSetup.timingObject.isActive, true);
        assert.strictEqual(timingSetup.timingObject.timingPlayer, timingSetup.playerSchema);
        assert.strictEqual(timingSetup.playerSchema.getPrivate(this.activeTimingKey), this.objectKey);
    }

    /**
     * @param {Object} assert
     * @param {Object} timingSetup
     * @param {Array<string>} sentActions
     */
    assertFreedTiming(assert, timingSetup, sentActions)
    {
        assert.deepStrictEqual(timingSetup.client.sentActions, sentActions);
        assert.strictEqual(timingSetup.timingObject.isActive, false);
        assert.strictEqual(timingSetup.timingObject.timingPlayer, null);
        assert.strictEqual(timingSetup.playerSchema.getPrivate(this.activeTimingKey), null);
    }

}

module.exports.TimingObjectBuilder = TimingObjectBuilder;
