/**
 *
 * Reldens - Test Room Auto Recovery
 *
 */

const { BaseTest } = require('./base-test');
const { GameplayPlayerBuilder } = require('./fixtures/gameplay-player-builder');
const { RoomAutoRecovery } = require('../lib/actions/server/room-auto-recovery');
const { ActionsConst } = require('../lib/actions/constants');
const { ObjectsConst } = require('../lib/objects/constants');
const { GameConst } = require('../lib/game/constants');
const { LoggerOutputCapture } = require('./fixtures/logger-output-capture');
const { Logger } = require('@reldens/utils');

class TestRoomAutoRecovery extends BaseTest
{

    constructor(config)
    {
        super(config);
        this.recoveryConfig = false;
        this.emittedEvents = [];
    }

    createRoom(roomId)
    {
        let playerSchema = GameplayPlayerBuilder.createPlayerSchema();
        let client = GameplayPlayerBuilder.createClient(playerSchema.sessionId);
        let enemy = {
            type: ObjectsConst.TYPE_ENEMY,
            broadcastKey: 'enemy-1',
            stats: {hp: 10},
            initialStats: {hp: 100},
            objectBody: {bodyState: {inState: GameConst.STATUS.ACTIVE}},
            autoRecoveryState: {lastValues: {}, loweredAt: {}}
        };
        let room = {
            roomId,
            roomName: 'room-'+roomId,
            playersAffectedProperty: 'hp',
            playerSchema,
            enemy,
            config: this.recoveryConfig,
            objectsManager: {roomObjects: {enemy1: enemy}}
        };
        room.broadcast = () => true;
        room.playersKeysFromState = () => [playerSchema.sessionId];
        room.playerBySessionIdFromState = () => playerSchema;
        room.getClientById = () => client;
        return room;
    }

    createRoomAutoRecovery()
    {
        this.recoveryConfig = GameplayPlayerBuilder.createConfig({
            [ActionsConst.AUTO_RECOVERY.CONFIG_PATHS.TICK_MS]: 60000,
            [ActionsConst.AUTO_RECOVERY.CONFIG_PATHS.OBJECTS]: {enabled: true, properties: {hp: 5}},
            [ActionsConst.AUTO_RECOVERY.CONFIG_PATHS.PLAYERS]: {enabled: true, properties: {hp: 5}}
        });
        this.emittedEvents = [];
        return new RoomAutoRecovery({
            config: this.recoveryConfig,
            events: {
                emit: async (eventName, client, playerSchema, room) => this.emittedEvents.push([eventName, room.roomId])
            }
        });
    }

    async testConfigIsReadWhenCreated()
    {
        await this.test('the recovery config is read when created and kept until it is loaded again', async () => {
            let roomAutoRecovery = this.createRoomAutoRecovery();
            this.assert.strictEqual(roomAutoRecovery.tickMs, 60000);
            this.recoveryConfig.values[ActionsConst.AUTO_RECOVERY.CONFIG_PATHS.TICK_MS] = 30000;
            this.recoveryConfig.values[ActionsConst.AUTO_RECOVERY.CONFIG_PATHS.OBJECTS] = false;
            this.assert.strictEqual(roomAutoRecovery.tickMs, 60000);
            this.assert.strictEqual(roomAutoRecovery.objectsConfig.enabled, true);
            roomAutoRecovery.loadConfig();
            this.assert.strictEqual(roomAutoRecovery.tickMs, 30000);
            this.assert.strictEqual(roomAutoRecovery.objectsConfig, false);
        });
    }

    async testRoomTicksStartAndStop()
    {
        await this.test('every room gets one recovery interval and its stop clears it', async () => {
            let roomAutoRecovery = this.createRoomAutoRecovery();
            let room = this.createRoom('room-a');
            this.assert.strictEqual(roomAutoRecovery.startRoomTicks(room), true);
            this.assert.strictEqual(roomAutoRecovery.startRoomTicks(room), true);
            this.assert.deepStrictEqual(Object.keys(roomAutoRecovery.roomsIntervals), ['room-a']);
            this.assert.strictEqual(roomAutoRecovery.stopRoomTicks('room-a'), true);
            this.assert.deepStrictEqual(Object.keys(roomAutoRecovery.roomsIntervals), []);
            this.assert.strictEqual(roomAutoRecovery.stopRoomTicks('room-a'), false);
        });
    }

    async testTickRecoversTheRoomEnemiesAndPlayers()
    {
        await this.test('a tick recovers the room enemies and players with the configured amounts and the player recovery emits on the given events', async () => {
            let roomAutoRecovery = this.createRoomAutoRecovery();
            let room = this.createRoom('room-a');
            let tickResult = await roomAutoRecovery.runRoomTick(room);
            this.assert.deepStrictEqual(tickResult, {recoveredObjects: 1, recoveredPlayers: 1});
            this.assert.strictEqual(room.enemy.stats.hp, 15);
            this.assert.strictEqual(room.playerSchema.stats.hp, 55);
            this.assert.deepStrictEqual(Object.keys(roomAutoRecovery.runningRooms), []);
            this.assert.deepStrictEqual(this.emittedEvents, [['reldens.autoRecoveryPlayerStatsUpdateClient', 'room-a']]);
        });
    }

    async testTickPassesTheConfiguredStartDelay()
    {
        await this.test('a tick waits the configured start delay of the players and the enemies', async () => {
            let roomAutoRecovery = this.createRoomAutoRecovery();
            let room = this.createRoom('room-a');
            room.config.values[ActionsConst.AUTO_RECOVERY.CONFIG_PATHS.OBJECTS].startDelayMs = 60000;
            room.config.values[ActionsConst.AUTO_RECOVERY.CONFIG_PATHS.PLAYERS].startDelayMs = 60000;
            let tickResult = await roomAutoRecovery.runRoomTick(room);
            this.assert.deepStrictEqual(tickResult, {recoveredObjects: 0, recoveredPlayers: 0});
            this.assert.strictEqual(room.enemy.stats.hp, 10);
            this.assert.strictEqual(room.playerSchema.stats.hp, 50);
        });
    }

    async testTickIsSkippedWhileThePreviousTickRuns()
    {
        await this.test('a tick is skipped while the previous tick of the same room is running', async () => {
            let roomAutoRecovery = this.createRoomAutoRecovery();
            let room = this.createRoom('room-a');
            roomAutoRecovery.runningRooms['room-a'] = true;
            this.assert.strictEqual(await roomAutoRecovery.runRoomTick(room), false);
            this.assert.strictEqual(room.enemy.stats.hp, 10);
            this.assert.strictEqual(room.playerSchema.stats.hp, 50);
        });
    }

    async testFailedTickReleasesTheRoom()
    {
        await this.test('a failed tick is logged, returns false and releases the room for the next tick that recovers it', async () => {
            let roomAutoRecovery = this.createRoomAutoRecovery();
            let room = this.createRoom('room-a');
            let playersKeys = room.playersKeysFromState;
            room.playersKeysFromState = () => {
                room.playersKeysFromState = playersKeys;
                throw new TypeError('Room state not available.');
            };
            let tick = {};
            let loggedText = await LoggerOutputCapture.capture(Logger.logLevels.error, async () => {
                tick.result = await roomAutoRecovery.runRoomTick(room);
            });
            this.assert.strictEqual(tick.result, false);
            this.assert.ok(loggedText.includes('Auto recovery error on room \\"room-room-a\\".'), loggedText);
            this.assert.ok(loggedText.includes('Room state not available.'), loggedText);
            this.assert.deepStrictEqual(Object.keys(roomAutoRecovery.runningRooms), []);
            this.assert.deepStrictEqual(
                await roomAutoRecovery.runRoomTick(room),
                {recoveredObjects: 1, recoveredPlayers: 1}
            );
        });
    }

}

module.exports.TestRoomAutoRecovery = TestRoomAutoRecovery;
