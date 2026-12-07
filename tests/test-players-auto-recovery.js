/**
 *
 * Reldens - Test Players Auto Recovery
 *
 * Tests the players auto recovery of a room tick with the events manager the RoomAutoRecovery passes: a recovery that
 * does not save emits "reldens.autoRecoveryPlayerStatsUpdateClient" (client, playerSchema, room) before the stats are
 * sent to the client, a failing listener rejects the tick before the stats are sent, and the saving recovery sends them
 * through the room savePlayerStats, which emits only its own "reldens.savePlayerStatsUpdateClient" once (ISSUE #588).
 *
 */

const { BaseTest } = require('./base-test');
const { GameplayPlayerBuilder } = require('./fixtures/gameplay-player-builder');
const { PlayersAutoRecovery } = require('../lib/actions/server/players-auto-recovery');
const { RoomScene } = require('../lib/rooms/server/scene');
const { ActionsConst } = require('../lib/actions/constants');
const { GameConst } = require('../lib/game/constants');

class TestPlayersAutoRecovery extends BaseTest
{

    constructor(config)
    {
        super(config);
        this.statsUpdateEvent = 'reldens.autoRecoveryPlayerStatsUpdateClient';
        this.recoveredStats = {act: GameConst.PLAYER_STATS, stats: {hp: 55}, statsBase: {hp: 100}};
    }

    createRoom(playersSchemas, clientsSessionsIds)
    {
        let room = {savedStats: [], clients: {}, emittedEvents: []};
        for(let sessionId of clientsSessionsIds){
            room.clients[sessionId] = GameplayPlayerBuilder.createClient(sessionId);
        }
        room.playersKeysFromState = () => playersSchemas.map(playerSchema => playerSchema.sessionId);
        room.playerBySessionIdFromState = (sessionId) => playersSchemas.find(
            playerSchema => sessionId === playerSchema.sessionId
        );
        room.getClientById = (sessionId) => room.clients[sessionId];
        room.savePlayerStats = async (playerSchema) => {
            room.savedStats.push(playerSchema.sessionId);
            return true;
        };
        room.events = {
            emit: async (eventName, ...eventArgs) => room.emittedEvents.push([eventName, ...eventArgs])
        };
        return room;
    }

    async testMissingOrDisabledConfigRecoversNobody()
    {
        await this.test('a missing or disabled players config recovers nobody', async () => {
            let playerSchema = GameplayPlayerBuilder.createPlayerSchema();
            let room = this.createRoom([playerSchema], [playerSchema.sessionId]);
            let playersAutoRecovery = new PlayersAutoRecovery({events: room.events});
            this.assert.strictEqual(await playersAutoRecovery.recoverRoomPlayers(room, false), 0);
            let disabledConfig = {enabled: false, properties: {hp: 5}};
            this.assert.strictEqual(await playersAutoRecovery.recoverRoomPlayers(room, disabledConfig), 0);
            this.assert.deepStrictEqual(playerSchema.stats, {hp: 50});
            this.assert.deepStrictEqual(room.clients[playerSchema.sessionId].sentMessages, []);
            this.assert.deepStrictEqual(room.emittedEvents, []);
        });
    }

    async testAlivePlayerRecoversAndGetsTheStats()
    {
        await this.test('an alive player recovers the configured stats, its stats event goes before the stats message', async () => {
            let playerSchema = GameplayPlayerBuilder.createPlayerSchema();
            let room = this.createRoom([playerSchema], [playerSchema.sessionId]);
            let client = room.clients[playerSchema.sessionId];
            let sentAtEmit = [];
            let recordEmit = room.events.emit;
            room.events.emit = async (eventName, ...eventArgs) => {
                sentAtEmit.push(client.sentMessages.length);
                return await recordEmit(eventName, ...eventArgs);
            };
            let playersAutoRecovery = new PlayersAutoRecovery({events: room.events});
            let recovered = await playersAutoRecovery.recoverRoomPlayers(room, {enabled: true, properties: {hp: 5}});
            this.assert.deepStrictEqual(
                [
                    recovered,
                    playerSchema.stats,
                    playerSchema.privateData[ActionsConst.AUTO_RECOVERY.PRIVATE_DATA.TICKS],
                    room.emittedEvents,
                    sentAtEmit,
                    client.sentMessages,
                    room.savedStats
                ],
                [1, {hp: 55}, 1, [[this.statsUpdateEvent, client, playerSchema, room]], [0], [this.recoveredStats], []]
            );
        });
    }

    async testAFailingRecoveredListenerRejectsBeforeTheStatsAreSent()
    {
        await this.test('a failing stats update listener rejects the tick before the stats are sent to the client', async () => {
            let playerSchema = GameplayPlayerBuilder.createPlayerSchema();
            let room = this.createRoom([playerSchema], [playerSchema.sessionId]);
            room.events.emit = async () => {
                throw {message: 'The stats listener failed.'};
            };
            let playersAutoRecovery = new PlayersAutoRecovery({events: room.events});
            await this.assert.rejects(
                playersAutoRecovery.recoverRoomPlayers(room, {enabled: true, properties: {hp: 5}}),
                {message: 'The stats listener failed.'}
            );
            this.assert.deepStrictEqual(
                [
                    playerSchema.stats,
                    playerSchema.privateData[ActionsConst.AUTO_RECOVERY.PRIVATE_DATA.TICKS],
                    room.clients[playerSchema.sessionId].sentMessages
                ],
                [{hp: 55}, 1, []]
            );
        });
    }

    async testStatsAreSavedEveryPersistTicks()
    {
        await this.test('the stats are saved on every persist ticks recoveries, the saving tick leaves the emit to the room save and the count restarts', async () => {
            let playerSchema = GameplayPlayerBuilder.createPlayerSchema();
            let room = this.createRoom([playerSchema], [playerSchema.sessionId]);
            let playersAutoRecovery = new PlayersAutoRecovery({events: room.events});
            let playersConfig = {enabled: true, persistEveryTicks: 2, properties: {hp: 5}};
            await playersAutoRecovery.recoverRoomPlayers(room, playersConfig);
            this.assert.deepStrictEqual(room.savedStats, []);
            await playersAutoRecovery.recoverRoomPlayers(room, playersConfig);
            this.assert.deepStrictEqual(room.savedStats, ['session-7']);
            this.assert.strictEqual(playerSchema.privateData[ActionsConst.AUTO_RECOVERY.PRIVATE_DATA.TICKS], 0);
            this.assert.deepStrictEqual(playerSchema.stats, {hp: 60});
            this.assert.strictEqual(room.clients[playerSchema.sessionId].sentMessages.length, 1);
            let emittedSessions = room.emittedEvents.map(emitted => [emitted[0], emitted[2].sessionId]);
            this.assert.deepStrictEqual(emittedSessions, [[this.statsUpdateEvent, playerSchema.sessionId]]);
        });
    }

    async testNotRecoverablePlayersAreSkipped()
    {
        await this.test('the dead, disabled, changing scene, disconnected and full players are skipped', async () => {
            let deadPlayer = GameplayPlayerBuilder.createPlayerSchema({sessionId: 'dead', inState: GameConst.STATUS.DEATH});
            let disabledState = GameConst.STATUS.DISABLED;
            let disabledPlayer = GameplayPlayerBuilder.createPlayerSchema({sessionId: 'disabled', inState: disabledState});
            let changingPlayer = GameplayPlayerBuilder.createPlayerSchema({
                sessionId: 'changing',
                physicalBody: {isChangingScene: true}
            });
            let disconnectedPlayer = GameplayPlayerBuilder.createPlayerSchema({sessionId: 'disconnected'});
            let fullPlayer = GameplayPlayerBuilder.createPlayerSchema({sessionId: 'full', stats: {hp: 100}});
            let playersSchemas = [deadPlayer, disabledPlayer, changingPlayer, disconnectedPlayer, fullPlayer];
            let room = this.createRoom(playersSchemas, ['dead', 'disabled', 'changing', 'full']);
            let recovered = await new PlayersAutoRecovery({events: room.events}).recoverRoomPlayers(
                room,
                {enabled: true, properties: {hp: 5}}
            );
            this.assert.strictEqual(recovered, 0);
            let lifeValues = playersSchemas.map(playerSchema => playerSchema.stats.hp);
            this.assert.deepStrictEqual(lifeValues, [50, 50, 50, 50, 100]);
            this.assert.deepStrictEqual(room.savedStats, []);
            this.assert.deepStrictEqual(room.emittedEvents, []);
        });
    }

    createDelayedRecoveryCase(playersSchemas)
    {
        let room = this.createRoom(playersSchemas, playersSchemas.map(playerSchema => playerSchema.sessionId));
        let delayedCase = {room, playersAutoRecovery: new PlayersAutoRecovery({events: room.events})};
        delayedCase.recoverAt = async (now) => await delayedCase.playersAutoRecovery.recoverRoomPlayers(
            delayedCase.room,
            {enabled: true, startDelayMs: 1000, properties: {hp: 5}},
            now
        );
        return delayedCase;
    }

    async testPlayerRecoveryWaitsTheStartDelay()
    {
        await this.test('a player recovers only when the start delay passed since its life was lowered', async () => {
            let playerSchema = GameplayPlayerBuilder.createPlayerSchema();
            let delayedCase = this.createDelayedRecoveryCase([playerSchema]);
            this.assert.strictEqual(await delayedCase.recoverAt(0), 0);
            this.assert.strictEqual(await delayedCase.recoverAt(999), 0);
            this.assert.deepStrictEqual(playerSchema.stats, {hp: 50});
            this.assert.deepStrictEqual(delayedCase.room.clients[playerSchema.sessionId].sentMessages, []);
            this.assert.deepStrictEqual(delayedCase.room.emittedEvents, []);
            this.assert.strictEqual(await delayedCase.recoverAt(1000), 1);
            this.assert.deepStrictEqual(playerSchema.stats, {hp: 55});
            this.assert.deepStrictEqual(
                delayedCase.room.clients[playerSchema.sessionId].sentMessages,
                [this.recoveredStats]
            );
            this.assert.deepStrictEqual(
                playerSchema.privateData[ActionsConst.AUTO_RECOVERY.PRIVATE_DATA.STATE],
                {lastValues: {hp: 55}, loweredAt: {hp: 0}}
            );
        });
    }

    async testDamagedPlayerWaitsTheStartDelayAgain()
    {
        await this.test('a player damaged after recovering waits the whole start delay again', async () => {
            let playerSchema = GameplayPlayerBuilder.createPlayerSchema();
            let delayedCase = this.createDelayedRecoveryCase([playerSchema]);
            await delayedCase.recoverAt(0);
            await delayedCase.recoverAt(1000);
            playerSchema.stats.hp = 20;
            this.assert.strictEqual(await delayedCase.recoverAt(1500), 0);
            this.assert.strictEqual(await delayedCase.recoverAt(2499), 0);
            this.assert.deepStrictEqual(playerSchema.stats, {hp: 20});
            this.assert.strictEqual(await delayedCase.recoverAt(2500), 1);
            this.assert.deepStrictEqual(playerSchema.stats, {hp: 25});
            this.assert.deepStrictEqual(delayedCase.room.clients[playerSchema.sessionId].sentMessages.length, 2);
        });
    }

    async testEveryPlayerKeepsItsOwnRecoveryState()
    {
        await this.test('every player waits the start delay of its own lowered life', async () => {
            let firstPlayer = GameplayPlayerBuilder.createPlayerSchema({sessionId: 'first'});
            let secondPlayer = GameplayPlayerBuilder.createPlayerSchema({sessionId: 'second'});
            let delayedCase = this.createDelayedRecoveryCase([firstPlayer, secondPlayer]);
            await delayedCase.recoverAt(0);
            secondPlayer.stats.hp = 30;
            this.assert.strictEqual(await delayedCase.recoverAt(1000), 1);
            this.assert.deepStrictEqual([firstPlayer.stats.hp, secondPlayer.stats.hp], [55, 30]);
            this.assert.deepStrictEqual(
                delayedCase.room.emittedEvents.map(emitted => [emitted[0], emitted[2].sessionId]),
                [[this.statsUpdateEvent, 'first']]
            );
        });
    }

    async testSkippedPlayerKeepsItsRecoveryState()
    {
        await this.test('a dead player is skipped without touching its recovery state', async () => {
            let playerSchema = GameplayPlayerBuilder.createPlayerSchema();
            let delayedCase = this.createDelayedRecoveryCase([playerSchema]);
            await delayedCase.recoverAt(0);
            playerSchema.inState = GameConst.STATUS.DEATH;
            this.assert.strictEqual(await delayedCase.recoverAt(1000), 0);
            this.assert.deepStrictEqual(
                playerSchema.privateData[ActionsConst.AUTO_RECOVERY.PRIVATE_DATA.STATE],
                {lastValues: {hp: 50}, loweredAt: {hp: 0}}
            );
            this.assert.deepStrictEqual(playerSchema.stats, {hp: 50});
        });
    }

    async testPlayerWithoutStatsIsNotRecoverable()
    {
        await this.test('a missing player or a player without stats is not recoverable', async () => {
            let playersAutoRecovery = new PlayersAutoRecovery({events: {}});
            this.assert.strictEqual(playersAutoRecovery.isRecoverablePlayer(false), false);
            let playerSchema = GameplayPlayerBuilder.createPlayerSchema({stats: false});
            this.assert.strictEqual(playersAutoRecovery.isRecoverablePlayer(playerSchema), false);
        });
    }

    async testPlayerFoughtByAnEnemyRecoversAfterTheBattleDelay()
    {
        await this.test('a player fought by an enemy never recovers and waits the delay after the battle', async () => {
            let playerSchema = GameplayPlayerBuilder.createPlayerSchema();
            let delayedCase = this.createDelayedRecoveryCase([playerSchema]);
            let enemyBattle = {inBattleWithPlayers: {[playerSchema.player_id]: true}};
            delayedCase.room.objectsManager = {roomObjects: {enemy1: {battle: enemyBattle}, npc1: {}}};
            this.assert.strictEqual(await delayedCase.recoverAt(0), 0);
            this.assert.strictEqual(await delayedCase.recoverAt(5000), 0);
            enemyBattle.inBattleWithPlayers = {};
            this.assert.strictEqual(await delayedCase.recoverAt(6000), 0);
            this.assert.strictEqual(await delayedCase.recoverAt(6999), 0);
            this.assert.deepStrictEqual(playerSchema.stats, {hp: 50});
            this.assert.strictEqual(await delayedCase.recoverAt(7000), 1);
            this.assert.deepStrictEqual(playerSchema.stats, {hp: 55});
        });
    }

    async testPlayersInPvpBattlesDoNotRecover()
    {
        await this.test('the attacker and the target of an open PvP battle never recover, the others do', async () => {
            let attacker = GameplayPlayerBuilder.createPlayerSchema({sessionId: 'attacker', playerId: 1});
            let target = GameplayPlayerBuilder.createPlayerSchema({sessionId: 'target', playerId: 2});
            let bystander = GameplayPlayerBuilder.createPlayerSchema({sessionId: 'bystander', playerId: 3});
            attacker.actions = {pvp: {inBattleWith: {targetKey: {target, time: 0}}}};
            let delayedCase = this.createDelayedRecoveryCase([attacker, target, bystander]);
            this.assert.strictEqual(await delayedCase.recoverAt(0), 0);
            this.assert.strictEqual(await delayedCase.recoverAt(1000), 1);
            this.assert.deepStrictEqual(
                [attacker.stats.hp, target.stats.hp, bystander.stats.hp],
                [50, 50, 55]
            );
            attacker.actions.pvp.inBattleWith = {};
            this.assert.strictEqual(await delayedCase.recoverAt(2000), 1);
            this.assert.strictEqual(await delayedCase.recoverAt(3000), 3);
            this.assert.deepStrictEqual([attacker.stats.hp, target.stats.hp, bystander.stats.hp], [55, 55, 65]);
        });
    }

    async testDisabledBattleRuleRecoversPlayersInBattle()
    {
        await this.test('with the out of battle rule disabled a player in battle recovers', async () => {
            let playerSchema = GameplayPlayerBuilder.createPlayerSchema();
            playerSchema.actions = {pvp: {inBattleWith: {targetKey: {target: {sessionId: 'other'}}}}};
            let room = this.createRoom([playerSchema], [playerSchema.sessionId]);
            let playersConfig = {enabled: true, onlyOutOfBattle: false, properties: {hp: 5}};
            this.assert.strictEqual(
                await new PlayersAutoRecovery({events: room.events}).recoverRoomPlayers(room, playersConfig),
                1
            );
            this.assert.deepStrictEqual(playerSchema.stats, {hp: 55});
        });
    }

    async testThePersistTickSendsTheStatsOnceThroughTheRoomSave()
    {
        await this.test('the persist tick saves the stats and the room save sends them once with its own event only (ISSUE #588)', async () => {
            let playerSchema = GameplayPlayerBuilder.createPlayerSchema();
            let room = this.createRoom([playerSchema], [playerSchema.sessionId]);
            room.savePlayerStats = RoomScene.prototype.savePlayerStats;
            room.events.emitSync = () => true;
            room.config = {client: {players: {initialStats: {hp: {id: 1}}}}};
            room.loginManager = {usersManager: {
                updatePlayerStatByIds: async (playerId, statId, statPatch) => room.savedStats.push([statId, statPatch])
            }};
            let client = room.clients[playerSchema.sessionId];
            let playersConfig = {enabled: true, persistEveryTicks: 1, properties: {hp: 5}};
            this.assert.strictEqual(
                await new PlayersAutoRecovery({events: room.events}).recoverRoomPlayers(room, playersConfig),
                1
            );
            this.assert.deepStrictEqual(room.savedStats, [[1, {value: 55, base_value: 100}]]);
            let expectedEmits = [['reldens.savePlayerStatsUpdateClient', client, playerSchema, room]];
            this.assert.deepStrictEqual(room.emittedEvents, expectedEmits, 'only the room save emits on the persist tick');
            this.assert.deepStrictEqual(client.sentMessages, [this.recoveredStats]);
        });
    }

}

module.exports.TestPlayersAutoRecovery = TestPlayersAutoRecovery;
