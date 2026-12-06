/**
 *
 * Reldens - Test Increase Score On Kill Failures
 *
 * Tests a failed kill score update of the player kills queue (ISSUE #634): a rejected stored score load is logged as
 * "Score update error." with its error and answers false with no points saved, a rejected top scores load after the
 * save is logged the same way and keeps the saved points, and in both cases the kill queued after the failed one still
 * adds its points and the emptied queue is removed.
 *
 */

const { BaseTest } = require('./base-test');
const { IncreaseScoreOnKillBuilder } = require('./fixtures/increase-score-on-kill-builder');
const { LoggerOutputCapture } = require('./fixtures/logger-output-capture');
const { Logger } = require('@reldens/utils');

class TestIncreaseScoreOnKillFailures extends BaseTest
{

    constructor(config)
    {
        super(config);
        this.killBuilder = new IncreaseScoreOnKillBuilder();
        this.npcScore = this.killBuilder.scoresConfig.obtainedScorePerNpc;
    }

    async killTwiceAfterAFailedLoad(setup, repositoryMethod, loadError)
    {
        let storedMethod = setup.scores[repositoryMethod];
        setup.scores[repositoryMethod] = async () => {
            setup.scores[repositoryMethod] = storedMethod;
            throw loadError;
        };
        let killed = {};
        killed.loggedText = await LoggerOutputCapture.capture(Logger.logLevels.error, async () => {
            killed.results = await Promise.all([this.killBuilder.killTheNpc(setup), this.killBuilder.killTheNpc(setup)]);
        });
        this.assert.deepStrictEqual(killed.results.map(Boolean), [false, true]);
        this.assert.ok(killed.loggedText.includes('Score update error.'), killed.loggedText);
        this.assert.ok(killed.loggedText.includes(loadError.message), killed.loggedText);
        this.assert.deepStrictEqual(setup.increaseScoreOnKill.playersUpdates, {});
        return setup.scores.rows.map(row => [row.id, row.total_score, row.npcs_kills_count]);
    }

    async testARejectedScoreLoadIsLoggedAndTheQueuedKillScores()
    {
        await this.test('a rejected score load is logged, answers false and the kill queued after it still adds its points', async () => {
            let setup = this.killBuilder.createStoredRowSetup();
            this.assert.deepStrictEqual(
                await this.killTwiceAfterAFailedLoad(setup, 'loadOneBy', {message: 'The score could not be loaded.'}),
                [[1, 50 + this.npcScore, 4]]
            );
            this.assert.strictEqual(setup.scoresDetail.createdRows.length, 1);
        });
    }

    async testARejectedTopScoresLoadKeepsTheSavedPoints()
    {
        await this.test('a rejected top scores load after the save is logged, answers false and keeps the saved points', async () => {
            let setup = this.killBuilder.createStoredRowSetup();
            this.assert.deepStrictEqual(
                await this.killTwiceAfterAFailedLoad(
                    setup,
                    'loadWithRelations',
                    {message: 'The top scores could not be loaded.'}
                ),
                [[1, 50 + 2 * this.npcScore, 5]]
            );
            this.assert.strictEqual(setup.scoresDetail.createdRows.length, 2);
        });
    }

}

module.exports.TestIncreaseScoreOnKillFailures = TestIncreaseScoreOnKillFailures;
