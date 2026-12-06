/**
 *
 * Reldens - Test Enemy Object
 *
 */

const { Body } = require('p2');
const { BaseTest } = require('./base-test');
const { EnemyObjectBuilder } = require('./fixtures/enemy-object-builder');
const { EnemyObject } = require('../lib/objects/server/object/type/enemy-object');
const { Pve } = require('../lib/actions/server/pve');
const { GameConst } = require('../lib/game/constants');
const { LoggerOutputCapture } = require('./fixtures/logger-output-capture');
const { Logger } = require('@reldens/utils');

class TestEnemyObject extends BaseTest
{

    createKilledEnemy()
    {
        let enemyObject = Object.create(EnemyObject.prototype);
        let objectBody = {world: {bodyTypes: {DYNAMIC: 1}}, bodyState: {inState: GameConst.STATUS.DEATH}};
        let battle = new Pve({});
        battle.targetObject = enemyObject;
        battle.isBattleEndProcessing = true;
        return Object.assign(enemyObject, {
            objectBody,
            objectIndex: 'enemy_1',
            initialStats: {hp: 10},
            stats: {hp: 0},
            battle
        });
    }

    async testPrivateParamsSetTheEnemyBattle()
    {
        await this.test('the enemy private params set its battle time off, chase multiple and chase time out over the config', async () => {
            let defaultEnemy = EnemyObjectBuilder.createEnemy({});
            let customEnemy = EnemyObjectBuilder.createEnemy({battleTimeOff: 5000, chaseMultiple: true, chaseTimeOut: 3000});
            this.assert.deepStrictEqual(
                [defaultEnemy, customEnemy].map(enemy => [
                    enemy.battle.battleTimeOff,
                    enemy.battle.chaseMultiple,
                    enemy.battle.fetchChaseTimeOut()
                ]),
                [[20000, false, 0], [5000, true, 3000]]
            );
        });
    }

    async testRestoredEnemyIsNotEndingItsPreviousBattle()
    {
        await this.test('a restored enemy can be killed again before it attacks anyone', async () => {
            let enemyObject = this.createKilledEnemy();
            enemyObject.onBeforeRestore({objectsManager: {roomObjects: {enemy_1: enemyObject}}});
            this.assert.strictEqual(enemyObject.battle.isBattleEndProcessing, false);
            this.assert.deepStrictEqual(enemyObject.stats, {hp: 10});
        });
    }

    async testEnemyWithoutLifeBumpedStartsNoBattle()
    {
        await this.test('a bump without room (logged), player body or player in the state, or into an enemy without life resolves false and starts no battle, with life it resolves the started battle; every start answers a promise', async () => {
            let enemyObject = this.createKilledEnemy();
            let startedBattles = [];
            enemyObject.battle.startBattleWith = async (playerSchema) => startedBattles.push(playerSchema.sessionId);
            let room = {
                config: {get: (path, defaultValue) => defaultValue},
                playerBySessionIdFromState: (sessionId) => 'session-1' === sessionId ? {sessionId} : false
            };
            enemyObject.defaultAffectedProperty = 'hp';
            let bumpProps = {room, bodyA: {playerId: 'session-1'}, bodyB: enemyObject.objectBody};
            let refusedProps = [
                {bodyA: {playerId: 'session-1'}, bodyB: enemyObject.objectBody},
                {room, bodyA: {}, bodyB: false},
                {room, bodyA: {playerId: 'session-2'}, bodyB: enemyObject.objectBody},
                bumpProps
            ];
            let refusedResults = [];
            let loggedText = await LoggerOutputCapture.capture(Logger.logLevels.error, async () => {
                for(let props of refusedProps){
                    let battleStart = enemyObject.startBattleWithPlayer(props);
                    refusedResults.push([battleStart instanceof Promise, await battleStart]);
                }
            });
            let startedBeforeLife = [...startedBattles];
            enemyObject.stats = Object.assign({}, enemyObject.initialStats);
            let battleStart = enemyObject.startBattleWithPlayer(bumpProps);
            this.assert.deepStrictEqual(
                [
                    refusedResults,
                    startedBeforeLife,
                    loggedText.includes('Required room not found to start battle'),
                    battleStart instanceof Promise,
                    await battleStart,
                    startedBattles
                ],
                [new Array(4).fill([true, false]), [], true, true, 1, ['session-1']],
                loggedText
            );
        });
    }

    async testARejectedBattleStartIsLogged()
    {
        await this.test('a rejected battle start of a bumped enemy is logged with its error and resolves', async () => {
            let enemyObject = this.createKilledEnemy();
            enemyObject.stats = Object.assign({}, enemyObject.initialStats);
            enemyObject.defaultAffectedProperty = 'hp';
            enemyObject.battle.startBattleWith = async () => {
                throw {message: 'The battle could not start.'};
            };
            let room = {
                config: {get: (path, defaultValue) => defaultValue},
                playerBySessionIdFromState: (sessionId) => ({sessionId})
            };
            let started = {};
            let loggedText = await LoggerOutputCapture.capture(Logger.logLevels.error, async () => {
                started.result = await enemyObject.startBattleWithPlayer(
                    {room, bodyA: {playerId: 'session-1'}, bodyB: enemyObject.objectBody}
                );
            });
            this.assert.strictEqual(typeof started.result, 'undefined');
            this.assert.ok(loggedText.includes('The battle could not start.'), loggedText);
        });
    }

    async testKilledEnemyDoesNotCollideWithThePlayers()
    {
        await this.test('a killed enemy waiting its respawn stops and does not collide with the players', async () => {
            let enemyObject = this.createKilledEnemy();
            let steps = [];
            Object.assign(enemyObject.objectBody, {
                type: Body.DYNAMIC,
                collisionResponse: true,
                resetAuto: () => steps.push('resetAuto'),
                stopMove: () => steps.push('stopMove')
            });
            enemyObject.objectBody.world.bodyTypes = {STATIC: Body.STATIC, DYNAMIC: Body.DYNAMIC};
            enemyObject.respawnBehavior = {execute: async () => steps.push('respawn')};
            await enemyObject.respawn({});
            this.assert.deepStrictEqual(steps, ['resetAuto', 'stopMove', 'respawn']);
            this.assert.deepStrictEqual(
                [enemyObject.objectBody.collisionResponse, enemyObject.objectBody.type, enemyObject.originalType],
                [false, Body.STATIC, Body.DYNAMIC]
            );
        });
    }

}

module.exports.TestEnemyObject = TestEnemyObject;
