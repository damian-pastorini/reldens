/**
 *
 * Reldens - Test Battle Revive
 *
 * Tests Battle.revivePlayer with a stubbed room (ISSUE #187): a revive with its stats saved broadcasts REVIVED with the
 * revive position, saves the restored stats once for the player client, activates the player and adds its body back
 * out of the removal queue; a rejected save is logged and the revive still broadcasts REVIVED of the active player; a
 * throw before the save (in the free position search or in the activation) is logged, saves, activates and broadcasts
 * nothing and returns false; a room without world or a player no longer in the room revives nothing.
 *
 */

const { BaseTest } = require('./base-test');
const { LoggerOutputCapture } = require('./fixtures/logger-output-capture');
const { Battle } = require('../lib/actions/server/battle');
const { GameConst } = require('../lib/game/constants');
const { Logger } = require('@reldens/utils');

class TestBattleRevive extends BaseTest
{

    createSetup(roomProps = {}, worldProps = {})
    {
        let setup = {broadcasts: [], addedBodies: [], activatedStates: [], savedStats: [], client: {id: 'client'}};
        setup.body = {id: 'player-body', position: [70, 80]};
        setup.otherBody = {id: 'bullet-body'};
        setup.targetSchema = {
            player_id: 7,
            sessionId: 'revived',
            state: {x: 70, y: 80},
            stats: {hp: 0},
            statsBase: {hp: 100}
        };
        setup.room = Object.assign({
            roomWorld: Object.assign({
                removeBodies: [setup.body, setup.otherBody],
                addBody: (addedBody) => setup.addedBodies.push(addedBody)
            }, worldProps),
            activePlayerBySessionId: () => true,
            activatePlayer: (playerSchema, newState) => {
                if(setup.activationError){
                    throw setup.activationError;
                }
                setup.activatedStates.push(newState);
            },
            savePlayerStats: async (playerSchema, client) => {
                setup.savedStats.push({playerSchema, client, hp: playerSchema.stats.hp});
                if(setup.saveError){
                    throw setup.saveError;
                }
                return true;
            },
            broadcast: (client, message) => setup.broadcasts.push(message)
        }, roomProps);
        return setup;
    }

    async revive(setup, logLevel = Logger.logLevels.error)
    {
        let reviveResult = 'not run';
        setup.loggedLines = await LoggerOutputCapture.capture(logLevel, async () => {
            reviveResult = await new Battle({events: {}}).revivePlayer(
                setup.room,
                setup.body,
                setup.targetSchema,
                'hp',
                setup.client
            );
        });
        return reviveResult;
    }

    assertRevived(setup)
    {
        this.assert.deepStrictEqual(setup.broadcasts, [{act: GameConst.REVIVED, t: 'revived', x: 70, y: 80}]);
        this.assert.deepStrictEqual(
            setup.savedStats,
            [{playerSchema: setup.targetSchema, client: setup.client, hp: 100}]
        );
        this.assert.deepStrictEqual(setup.activatedStates, [GameConst.STATUS.ACTIVE]);
        this.assert.deepStrictEqual(setup.addedBodies, [setup.body]);
        this.assert.deepStrictEqual(setup.room.roomWorld.removeBodies, [setup.otherBody]);
        this.assert.strictEqual(setup.targetSchema.stats.hp, 100);
    }

    assertNotRevived(setup, addedBodies)
    {
        this.assert.deepStrictEqual(
            [setup.broadcasts, setup.savedStats, setup.activatedStates, setup.targetSchema.stats.hp],
            [[], [], [], 0]
        );
        this.assert.deepStrictEqual(setup.addedBodies, addedBodies);
    }

    async testBattleBroadcastsTheRevivePosition()
    {
        await this.test('the battle revive broadcasts where, restores the player and keeps its body out of the removal queue', async () => {
            let setup = this.createSetup();
            this.assert.strictEqual(await this.revive(setup), true);
            this.assertRevived(setup);
            this.assert.strictEqual(setup.loggedLines, '');
        });
    }

    async testARejectedStatsSaveIsLoggedAndTheReviveIsStillBroadcast()
    {
        await this.test('a revive whose stats save is rejected logs it and still broadcasts the revive of the active player', async () => {
            let setup = this.createSetup();
            setup.saveError = new Error('Lost database connection.');
            this.assert.strictEqual(await this.revive(setup), true);
            this.assertRevived(setup);
            this.assert.strictEqual(
                setup.loggedLines.includes('"Revived player stats save error.",7,"Lost database connection."'),
                true
            );
        });
    }

    async testAThrowInTheFreePositionSearchRevivesNothing()
    {
        await this.test('a throw in the free revive position search is logged and saves, activates and broadcasts nothing', async () => {
            let setup = this.createSetup({}, {pathFinder: {}});
            this.assert.strictEqual(await this.revive(setup), false);
            this.assertNotRevived(setup, []);
            this.assert.strictEqual(setup.loggedLines.includes('There was an error trying to revive the player.'), true);
        });
    }

    async testAThrowInTheActivationRevivesNothing()
    {
        await this.test('a throw in the player activation is logged and saves and broadcasts nothing', async () => {
            let setup = this.createSetup();
            setup.activationError = new Error('Activation failed.');
            this.assert.strictEqual(await this.revive(setup), false);
            this.assertNotRevived(setup, [setup.body]);
            this.assert.strictEqual(
                setup.loggedLines.includes('"There was an error trying to revive the player.","Activation failed."'),
                true
            );
        });
    }

    async testARoomWithoutWorldRevivesNothing()
    {
        await this.test('a revive in a room without world logs it and touches nothing', async () => {
            let setup = this.createSetup({roomWorld: false});
            this.assert.strictEqual(await this.revive(setup, Logger.logLevels.critical), false);
            this.assertNotRevived(setup, []);
            this.assert.strictEqual(
                setup.loggedLines.includes('Room world not available to set player death timer.'),
                true
            );
        });
    }

    async testAPlayerNoLongerInTheRoomRevivesNothing()
    {
        await this.test('a revive of a player no longer active in the room touches nothing and logs nothing', async () => {
            let setup = this.createSetup({activePlayerBySessionId: () => false});
            this.assert.strictEqual(await this.revive(setup), false);
            this.assertNotRevived(setup, []);
            this.assert.deepStrictEqual(
                [setup.room.roomWorld.removeBodies, setup.loggedLines],
                [[setup.body, setup.otherBody], '']
            );
        });
    }

}

module.exports.TestBattleRevive = TestBattleRevive;
