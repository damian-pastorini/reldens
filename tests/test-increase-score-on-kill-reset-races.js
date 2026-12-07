/**
 *
 * Reldens - Test Increase Score On Kill Reset Races
 *
 * Tests a kill score update racing a scores period reset (ISSUE #582): a stored row read before the reset claim and
 * updated after it (the claim covers that row, so the reset delete would remove the updated points) is not kept, the
 * kill is retried, the claimed row is deleted and the kill points go to a new row once with one detail row; and a
 * stored row the reset deleted right after the update (read with no claim yet) is not kept either, the kill points go
 * to a new row once with one detail row. A kept update with no claim and a claimed row updated with the reset disabled
 * are tested in test-increase-score-on-kill.js.
 *
 */

const { BaseTest } = require('./base-test');
const { IncreaseScoreOnKillBuilder } = require('./fixtures/increase-score-on-kill-builder');

class TestIncreaseScoreOnKillResetRaces extends BaseTest
{

    constructor(config)
    {
        super(config);
        this.killBuilder = new IncreaseScoreOnKillBuilder();
    }

    async assertKillPointsMovedToANewRow(setup)
    {
        this.assert.deepStrictEqual(
            [
                Boolean(await this.killBuilder.killTheNpc(setup)),
                setup.scores.deletedIds,
                setup.scores.rows.map(row => [row.id, row.total_score, row.npcs_kills_count]),
                setup.scoresDetail.createdRows.length
            ],
            [true, [1], [[10, this.killBuilder.scoresConfig.obtainedScorePerNpc, 1]], 1]
        );
    }

    async testARowClaimedAfterItsReadMovesTheKillToANewRow()
    {
        await this.test('a stored row read before the reset claim and updated after it is not kept, the kill points go to a new row once (ISSUE #582)', async () => {
            let setup = this.killBuilder.createStoredRowSetup();
            let configRepository = setup.increaseScoreOnKill.scoresUpdater.dataServer.getEntity('config');
            configRepository.loadOne = async () => {
                configRepository.loadOne = async () => ({id: 390, value: this.killBuilder.pendingResetValue});
                return {id: 390, value: '2026-10-18'};
            };
            await this.assertKillPointsMovedToANewRow(setup);
        });
    }

    async testARowDeletedAfterItsUpdateMovesTheKillToANewRow()
    {
        await this.test('a stored row the reset deleted right after the update is not kept, the kill points go to a new row once (ISSUE #582)', async () => {
            let setup = this.killBuilder.createStoredRowSetup();
            let storedUpdate = setup.scores.update;
            setup.scores.update = async (filters, scoreData) => {
                setup.scores.update = storedUpdate;
                return await storedUpdate(filters, scoreData) && await setup.scores.deleteById(filters.id);
            };
            await this.assertKillPointsMovedToANewRow(setup);
        });
    }

}

module.exports.TestIncreaseScoreOnKillResetRaces = TestIncreaseScoreOnKillResetRaces;
