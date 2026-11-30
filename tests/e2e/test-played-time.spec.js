/**
 *
 * Reldens - Test Played Time
 *
 * Tests the played time a session stores (exclusive group, the player in the town): the player plays a few seconds,
 * persists its data once in the middle of the session (a clan creation saves the player data, like a skill cast, an
 * item use or a level up) and leaves; the stored played time grows by the session length once, the time played before
 * that persist is not counted again when the session ends (code audit untested path, users manager played time).
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { TeamSteps } = require('./helpers/team-steps');
const { ClanSteps } = require('./helpers/clan-steps');
const { E2eSeedAndRestoreApi } = require('./helpers/e2e-seed-and-restore-api');
const { LoginServerApi } = require('./helpers/login-server-api');
const { TimeConstants } = require('./helpers/time-constants');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestPlayedTime
{

    static PERSIST_DELAY_MS = 8000;
    static AFTER_PERSIST_MS = 2000;
    static JOIN_MARGIN_SECONDS = 3;

    static async fetchPlayedTime(gameConfig)
    {
        let [storedUser] = await E2eSeedAndRestoreApi.loadRows(gameConfig, 'users', {username: gameConfig.e2eUsername});
        return Number(storedUser.played_time);
    }

    static async runPersistedSessionTest(context)
    {
        let {page, gameConfig, e2eGroup} = context;
        let [player] = await TeamSteps.enterPlayers(context, 1);
        let loggedAt = Date.now();
        let playedBefore = await TestPlayedTime.fetchPlayedTime(gameConfig);
        await page.waitForTimeout(TestPlayedTime.PERSIST_DELAY_MS);
        await ClanSteps.preserveClanRows(gameConfig, e2eGroup, [player]);
        await ClanSteps.createClan(player, 'E2ePlayed'+Date.now());
        await page.waitForTimeout(TestPlayedTime.AFTER_PERSIST_MS);
        await page.goto('about:blank');
        await expect.poll(
            async () => await LoginServerApi.fetchActiveSessionsCount(gameConfig, gameConfig.e2eUsername),
            {message: 'The player left', timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(0);
        let sessionSeconds = Math.round((Date.now() - loggedAt) / 1000);
        let playedSeconds = await TestPlayedTime.fetchPlayedTime(gameConfig) - playedBefore;
        expect(
            sessionSeconds - TestPlayedTime.JOIN_MARGIN_SECONDS <= playedSeconds
                && playedSeconds <= sessionSeconds + TestPlayedTime.JOIN_MARGIN_SECONDS,
            'The stored played time grows by the session once: '+playedSeconds+' s stored for a '+sessionSeconds+' s session'
        ).toBe(true);
    }

    static run()
    {
        test.describe('Played Time', () => {
            test('a session that persisted its data once stores its played time once', async ({ page, gameConfig, e2eGroup, longRun }) => {
                await TestPlayedTime.runPersistedSessionTest({page, gameConfig, e2eGroup, longRun});
            });
        });
    }

}

TestPlayedTime.run();
