/**
 *
 * Reldens - Test Increase Score On Kill
 *
 */

const { BaseTest } = require('./base-test');
const { IncreaseScoreOnKillMapper } = require('../lib/scores/server/mapper/increase-score-on-kill-mapper');
const { IncreaseScoreOnKillBuilder } = require('./fixtures/increase-score-on-kill-builder');
const { LoggerOutputCapture } = require('./fixtures/logger-output-capture');
const { IncreaseScoreOnKill } = require('../lib/scores/server/subscriber/increase-score-on-kill');
const { ScoresConst } = require('../lib/scores/constants');
const { Logger } = require('@reldens/utils');

class TestIncreaseScoreOnKill extends BaseTest
{

    constructor(config)
    {
        super(config);
        this.killBuilder = new IncreaseScoreOnKillBuilder();
        this.scoresConfig = this.killBuilder.scoresConfig;
        this.pendingResetValue = this.killBuilder.pendingResetValue;
    }

    async testQueuedKillsOfASharedMapperKeepTheirOwnData()
    {
        await this.test('queued kills mapped by the same mapper keep their own kill data', async () => {
            let setup = this.killBuilder.createKillSetup([], '2026-10-18', true);
            let sharedMapper = new IncreaseScoreOnKillMapper();
            await Promise.all([
                this.killBuilder.killTheNpc(setup, sharedMapper, {id: 6, killScore: 8}),
                this.killBuilder.killTheNpc(setup, sharedMapper, {id: 7, killScore: 3})
            ]);
            this.assert.strictEqual(setup.scores.rows.length, 1);
            let scoreRow = [...setup.scores.rows].shift();
            this.assert.strictEqual(scoreRow.total_score, 11);
            this.assert.strictEqual(scoreRow.npcs_kills_count, 2);
            this.assert.deepStrictEqual(setup.scoresDetail.createdRows.map(row => row.kill_npc_id), [6, 7]);
            this.assert.deepStrictEqual(setup.scoresDetail.createdRows.map(row => row.obtained_score), [8, 3]);
        });
    }

    async testKillDuringAPendingResetReplacesThePreviousPeriodRow()
    {
        await this.test('a kill during a pending reset replaces the previous period row', async () => {
            let previousRow = {id: 1, player_id: 1, total_score: 50, players_kills_count: 2, npcs_kills_count: 3};
            let setup = this.killBuilder.createKillSetup([previousRow], this.pendingResetValue, true);
            await this.killBuilder.killTheNpc(setup);
            this.assert.deepStrictEqual(setup.scores.deletedIds, [1]);
            this.assert.strictEqual(setup.scores.rows.length, 1);
            let newPeriodRow = [...setup.scores.rows].shift();
            this.assert.strictEqual(newPeriodRow.id, 10);
            this.assert.strictEqual(newPeriodRow.total_score, this.scoresConfig.obtainedScorePerNpc);
            this.assert.strictEqual(newPeriodRow.players_kills_count, 0);
            this.assert.strictEqual(newPeriodRow.npcs_kills_count, 1);
        });
    }

    async testOverlappingKillsDuringAPendingResetShareOneRow()
    {
        await this.test('overlapping kills during a pending reset share one new period row', async () => {
            let previousRow = {id: 1, player_id: 1, total_score: 50, players_kills_count: 2, npcs_kills_count: 3};
            let setup = this.killBuilder.createKillSetup([previousRow], this.pendingResetValue, true);
            await Promise.all([this.killBuilder.killTheNpc(setup), this.killBuilder.killTheNpc(setup)]);
            this.assert.deepStrictEqual(setup.scores.deletedIds, [1]);
            this.assert.strictEqual(setup.scores.rows.length, 1);
            let newPeriodRow = [...setup.scores.rows].shift();
            this.assert.strictEqual(newPeriodRow.total_score, 2 * this.scoresConfig.obtainedScorePerNpc);
            this.assert.strictEqual(newPeriodRow.npcs_kills_count, 2);
        });
    }

    async testOverlappingFirstKillsCreateOneRow()
    {
        await this.test('overlapping first kills of a player without score create one row', async () => {
            let setup = this.killBuilder.createKillSetup([], '2026-10-18', true);
            await Promise.all([this.killBuilder.killTheNpc(setup), this.killBuilder.killTheNpc(setup)]);
            this.assert.strictEqual(setup.scores.rows.length, 1);
            let createdRow = [...setup.scores.rows].shift();
            this.assert.strictEqual(createdRow.total_score, 2 * this.scoresConfig.obtainedScorePerNpc);
        });
    }

    async testRowDeletedAfterTheReadIsSavedAsANewRow()
    {
        await this.test('a score row deleted by a reset after the read is saved as a new row', async () => {
            let previousRow = {id: 1, player_id: 1, total_score: 50, players_kills_count: 0, npcs_kills_count: 3};
            let setup = this.killBuilder.createKillSetup([previousRow], '2026-10-18', true);
            setup.scores.deletesOnUpdate = 1;
            await this.killBuilder.killTheNpc(setup);
            this.assert.strictEqual(setup.scores.rows.length, 1);
            let newPeriodRow = [...setup.scores.rows].shift();
            this.assert.strictEqual(newPeriodRow.id, 10);
            this.assert.strictEqual(newPeriodRow.total_score, this.scoresConfig.obtainedScorePerNpc);
        });
    }

    async testKillWithoutItsDetailRowIsAddedOnce()
    {
        await this.test('a kill whose detail row is not created adds its points to a stored or a new total once and still sends the score update', async () => {
            let storedRow = {id: 1, player_id: 1, total_score: 50, players_kills_count: 0, npcs_kills_count: 3};
            let killsResults = [];
            for(let scoresRows of [[storedRow], []]){
                let setup = this.killBuilder.createKillSetup(scoresRows, '2026-10-18', true);
                setup.scoresDetail.create = async (detailData) => {
                    setup.scoresDetail.createdRows.push(detailData);
                    return false;
                };
                killsResults.push([
                    Boolean(await this.killBuilder.killTheNpc(setup)),
                    setup.scores.rows.map(row => [row.total_score, row.npcs_kills_count]),
                    setup.scoresDetail.createdRows.length
                ]);
            }
            this.assert.deepStrictEqual(killsResults, [[true, [[55, 4]], 1], [true, [[5, 1]], 1]]);
        });
    }

    async testKillDuringAPendingResetKeepsTheNewPeriodRow()
    {
        await this.test('a kill while a reset is pending adds to a row created after the claim', async () => {
            let newPeriodRow = {id: 2, player_id: 1, total_score: 50, players_kills_count: 0, npcs_kills_count: 3};
            let setup = this.killBuilder.createKillSetup([newPeriodRow], this.pendingResetValue, true);
            await this.killBuilder.killTheNpc(setup);
            this.assert.deepStrictEqual(setup.scores.deletedIds, []);
            this.assert.deepStrictEqual(setup.scores.rows.map(row => row.id), [2]);
            this.assert.strictEqual(newPeriodRow.total_score, 50 + this.scoresConfig.obtainedScorePerNpc);
            this.assert.strictEqual(newPeriodRow.npcs_kills_count, 4);
        });
    }

    async testKillWithoutAPendingResetAddsToTheStoredRow()
    {
        await this.test('a kill without a pending reset or a disabled reset adds to the row', async () => {
            let completedSetup = this.killBuilder.createKillSetup(
                [{id: 1, player_id: 1, total_score: 50}],
                '2026-10-18',
                true
            );
            await this.killBuilder.killTheNpc(completedSetup);
            this.assert.deepStrictEqual(completedSetup.scores.deletedIds, []);
            let completedScore = [...completedSetup.scores.rows].shift();
            this.assert.strictEqual(completedScore.total_score, 50 + this.scoresConfig.obtainedScorePerNpc);
            let disabledSetup = this.killBuilder.createKillSetup(
                [{id: 1, player_id: 1, total_score: 50}],
                this.pendingResetValue,
                false
            );
            await this.killBuilder.killTheNpc(disabledSetup);
            this.assert.deepStrictEqual(disabledSetup.scores.deletedIds, []);
            let disabledScore = [...disabledSetup.scores.rows].shift();
            this.assert.strictEqual(disabledScore.total_score, 50 + this.scoresConfig.obtainedScorePerNpc);
        });
    }

    async testPreviousPeriodRowIsKeptWithoutScoreOrReadyUpdater()
    {
        await this.test('the scores reset flag is read once on creation: the previous period row is kept without a score, with the reset disabled or with a not ready updater, and a reset enabled after the creation changes nothing', async () => {
            let previousRow = {id: 1, player_id: 1, total_score: 50};
            let setup = this.killBuilder.createKillSetup([previousRow], this.pendingResetValue, true);
            let increaseScoreOnKill = setup.increaseScoreOnKill;
            let disabledSetup = this.killBuilder.createKillSetup([previousRow], this.pendingResetValue, false);
            disabledSetup.increaseScoreOnKill.config.values[ScoresConst.RESET.CONFIG_PATHS.ENABLED] = true;
            let notReady = {};
            let loggedText = await LoggerOutputCapture.capture(Logger.logLevels.error, async () => {
                notReady.increaseScoreOnKill = new IncreaseScoreOnKill({
                    config: increaseScoreOnKill.config,
                    dataServer: {getEntity: (entityName) => 'scoresDetail' === entityName ? false : setup.scores}
                });
            });
            this.assert.deepStrictEqual(
                [
                    increaseScoreOnKill.isResetEnabled,
                    disabledSetup.increaseScoreOnKill.isResetEnabled,
                    notReady.increaseScoreOnKill.isResetEnabled,
                    await increaseScoreOnKill.releasePreviousPeriodScore(false),
                    await increaseScoreOnKill.releasePreviousPeriodScore(null),
                    await disabledSetup.increaseScoreOnKill.releasePreviousPeriodScore(previousRow),
                    await notReady.increaseScoreOnKill.releasePreviousPeriodScore(previousRow),
                    setup.scores.deletedIds,
                    disabledSetup.scores.deletedIds,
                    setup.scores.rows,
                    loggedText.includes('scoresDetailRepository')
                ],
                [true, false, false, false, null, previousRow, previousRow, [], [], [previousRow], true],
                loggedText
            );
        });
    }

    async testRowClaimedOrDeletedAfterTheUpdateRetriesOnANewRow()
    {
        await this.test('a row updated after a reset claimed it, or deleted by the reset right after the update, retries the kill on a new row', async () => {
            let killsResults = [];
            let killSetups = [
                this.killBuilder.createClaimedAfterReadSetup(),
                this.killBuilder.createDeletedAfterUpdateSetup()
            ];
            for(let setup of killSetups){
                await this.killBuilder.killTheNpc(setup);
                killsResults.push([setup.scores.deletedIds, setup.scores.rows.map(row => [row.id, row.total_score])]);
            }
            let newRow = [[10, this.scoresConfig.obtainedScorePerNpc]];
            this.assert.deepStrictEqual(killsResults, [[[1], newRow], [[], newRow]]);
        });
    }

    async testPlayerKillAddsTheKilledPlayerLevelScore()
    {
        await this.test('a player kill adds the killed player level times the level multiplier', async () => {
            let killedPlayerLevel = 4;
            let scoreProps = new IncreaseScoreOnKillMapper().fromPlayerDeathEvent(
                this.killBuilder.createPlayerDeathEvent(killedPlayerLevel)
            );
            this.assert.strictEqual(scoreProps.killedPlayerLevel, killedPlayerLevel);
            this.assert.strictEqual(
                this.killBuilder.createIncreaseScoreOnKill(this.scoresConfig).determineObtainedScore(scoreProps, true),
                this.scoresConfig.obtainedScorePerPlayer
                    + killedPlayerLevel * this.scoresConfig.obtainedScorePerPlayerLevelMultiplier
            );
        });
    }

    async testPlayerKillWithoutMultiplierKeepsTheFixedScore()
    {
        await this.test('a player kill without level multiplier gives the fixed player score', async () => {
            let scoresConfig = Object.assign({}, this.scoresConfig, {obtainedScorePerPlayerLevelMultiplier: 0});
            let scoreProps = new IncreaseScoreOnKillMapper().fromPlayerDeathEvent(
                this.killBuilder.createPlayerDeathEvent(9)
            );
            this.assert.strictEqual(
                this.killBuilder.createIncreaseScoreOnKill(scoresConfig).determineObtainedScore(scoreProps, true),
                scoresConfig.obtainedScorePerPlayer
            );
        });
    }

    async testNpcKillScoreComesFromTheObject()
    {
        await this.test('an npc kill gives the object kill score', async () => {
            let killScore = 8;
            let scoreProps = new IncreaseScoreOnKillMapper().fromBattleEndedEvent({
                room: {},
                playerSchema: {player_id: 1},
                pve: {targetObject: {id: 6, killScore}}
            });
            this.assert.strictEqual(scoreProps.obtainedNpcCustomScore, killScore);
            this.assert.strictEqual(scoreProps.killedPlayerLevel, 0);
            this.assert.strictEqual(
                this.killBuilder.createIncreaseScoreOnKill(this.scoresConfig).determineObtainedScore(scoreProps, false),
                killScore
            );
        });
    }

    async testNpcWithoutKillScoreGivesTheDefaultNpcScore()
    {
        await this.test('an npc kill without kill score gives the configured npc score', async () => {
            let scoreProps = new IncreaseScoreOnKillMapper().fromBattleEndedEvent({
                room: {},
                playerSchema: {player_id: 1},
                pve: {targetObject: {id: 7}}
            });
            this.assert.strictEqual(
                this.killBuilder.createIncreaseScoreOnKill(this.scoresConfig).determineObtainedScore(scoreProps, false),
                this.scoresConfig.obtainedScorePerNpc
            );
        });
    }

    async testNpcWithZeroKillScoreGivesNoPoints()
    {
        await this.test('an npc kill with a zero kill score gives no points', async () => {
            let scoreProps = new IncreaseScoreOnKillMapper().fromBattleEndedEvent({
                room: {},
                playerSchema: {player_id: 1},
                pve: {targetObject: {id: 6, killScore: 0, useNpcCustomScore: 3}}
            });
            this.assert.strictEqual(scoreProps.obtainedNpcCustomScore, 0);
            this.assert.strictEqual(
                this.killBuilder.createIncreaseScoreOnKill(this.scoresConfig).determineObtainedScore(scoreProps, false),
                0
            );
        });
    }

    async testNpcWithInvalidKillScoreGivesTheDefaultNpcScore()
    {
        await this.test('an npc kill with an invalid kill score gives the configured npc score', async () => {
            let scoreProps = new IncreaseScoreOnKillMapper().fromBattleEndedEvent({
                room: {},
                playerSchema: {player_id: 1},
                pve: {targetObject: {id: 6, killScore: 'many'}}
            });
            this.assert.strictEqual(
                this.killBuilder.createIncreaseScoreOnKill(this.scoresConfig).determineObtainedScore(scoreProps, false),
                this.scoresConfig.obtainedScorePerNpc
            );
        });
    }

    async testNpcKillScoreIsIgnoredWithoutTheCustomScoreConfig()
    {
        await this.test('the npc kill score is ignored while the npc custom score is disabled', async () => {
            let scoresConfig = Object.assign({}, this.scoresConfig, {useNpcCustomScore: false});
            let scoreProps = new IncreaseScoreOnKillMapper().fromBattleEndedEvent({
                room: {},
                playerSchema: {player_id: 1},
                pve: {targetObject: {id: 6, killScore: 0}}
            });
            this.assert.strictEqual(
                this.killBuilder.createIncreaseScoreOnKill(scoresConfig).determineObtainedScore(scoreProps, false),
                scoresConfig.obtainedScorePerNpc
            );
        });
    }

    async testMapperResetsThePreviousEventData()
    {
        await this.test('the mapper resets the data of the previous event', async () => {
            let mapper = new IncreaseScoreOnKillMapper();
            mapper.fromPlayerDeathEvent(this.killBuilder.createPlayerDeathEvent(4));
            mapper.fromBattleEndedEvent({room: {}, playerSchema: {player_id: 1}, pve: {targetObject: {id: 7}}});
            this.assert.strictEqual(mapper.killPlayerId, null);
            this.assert.strictEqual(mapper.killedPlayerLevel, 0);
            this.assert.strictEqual(mapper.killNpcId, 7);
        });
    }

}

module.exports.TestIncreaseScoreOnKill = TestIncreaseScoreOnKill;
