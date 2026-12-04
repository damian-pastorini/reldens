/**
 *
 * Reldens - Test Outdated Session Server Change
 *
 * Tests a server change to a server that still holds an older session of the user (exclusive group, the second house
 * on server-2 and the town on server-1, the sessions checks held for the group): the player plays the second house on
 * server-2, then its account logs in again on server-1 while server-1 can not reach server-2 (a newer login, its stats
 * stored one point lower and its room the town), and that newer session walks into the second house: server-2 ends the
 * older session there without saving it (ISSUE #518), so the arrival keeps the newer stored stats, the older client
 * gets the session ended alert, and the server change continues the login without counting a new one (ISSUE #519);
 * and a server-2 session whose account logged in again on server-1 (server-1 unable to reach server-2) and that then
 * changes scene on server-2 (the second house to the gravity room, both on server-2; its scene join reloads the raised
 * stored login count) is still ended by the server-2 sessions check (code audit A3). A login always starts on the
 * server-1 game room, so a newer login meant to play on server-2 would end the server-1 session as a double login.
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { Login } = require('./helpers/login');
const { LoginServerApi } = require('./helpers/login-server-api');
const { CrossServerHouseAssignment } = require('./helpers/cross-server-house-assignment');
const { E2eSeedAndRestoreApi } = require('./helpers/e2e-seed-and-restore-api');
const { TimeConstants } = require('./helpers/time-constants');
const { Navigation } = require('./helpers/navigation');
const { E2eServerInstances } = require('./helpers/e2e-server-instances');
const { Selectors } = require('./selectors');
const GameTranslations = require('../../lib/game/client/snippets/en_US');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestOutdatedSessionServerChange
{

    static REFUSED_CONNECTION_MODE = 'refused-connection';
    static SECOND_SERVER_NEXT_ROOM = 'reldens-gravity';

    static async fetchLoginCount(gameConfig)
    {
        let [storedUser] = await E2eSeedAndRestoreApi.loadRows(gameConfig, 'users', {username: gameConfig.e2eUsername});
        return Number(storedUser.login_count);
    }

    static async runNewerSessionArrivalTest(context)
    {
        let {page, secondPage, gameConfig, longRun, e2eGroup} = context;
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        await LoginServerApi.holdStaleSessionsChecks([gameConfig, secondServerConfig], e2eGroup);
        await Login.loginRootPlayer(page, gameConfig, longRun);
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE);
        await CrossServerHouseAssignment.storePlayerInTown(context);
        await E2eSeedAndRestoreApi.updatePlayerStats(gameConfig, e2eGroup, gameConfig.e2ePlayerName, row => Number(row.base_value) - 1);
        let {otherServersUrls} = await LoginServerApi.setFakeDisconnectServers(gameConfig, e2eGroup, [], true);
        await LoginServerApi.setFakeDisconnectServers(gameConfig, e2eGroup, [TestOutdatedSessionServerChange.REFUSED_CONNECTION_MODE], false);
        await Login.loginRootPlayer(secondPage, gameConfig, longRun);
        await LoginServerApi.setOtherServers(gameConfig, otherServersUrls, true);
        let newerStats = (await E2eSeedAndRestoreApi.fetchPlayerData(gameConfig, gameConfig.e2ePlayerName)).stats;
        let newerLoginCount = await TestOutdatedSessionServerChange.fetchLoginCount(gameConfig);
        await CrossServerHouseAssignment.walkFromTown(
            Object.assign({}, context, {page: secondPage}),
            CrossServerHouseAssignment.SECOND_HOUSE
        );
        await expect(page.locator(Selectors.reloadModal.message), 'The older server-2 client gets the session ended alert').toHaveText(
            GameTranslations.game.errors.sessionEnded,
            {timeout: TimeConstants.SERVER_RESPONSE}
        );
        await secondPage.waitForTimeout(CrossServerHouseAssignment.QUIET_MS);
        expect(
            {
                stats: (await E2eSeedAndRestoreApi.fetchPlayerData(gameConfig, gameConfig.e2ePlayerName)).stats,
                loginCount: await TestOutdatedSessionServerChange.fetchLoginCount(gameConfig),
                isGameOver: await secondPage.evaluate(() => Boolean(window.reldens.gameOver))
            },
            'The older session ends without saving its full stats and the server change counts no new login'
        ).toEqual({stats: newerStats, loginCount: newerLoginCount, isGameOver: false});
    }

    static async runOutdatedSceneChangeTest(context)
    {
        let {page, secondPage, gameConfig, longRun, e2eGroup} = context;
        let secondServerUrl = E2eServerInstances.forServer(gameConfig, CrossServerHouseAssignment.SECOND_SERVER).serverBaseUrl;
        let secondServerConfig = await CrossServerHouseAssignment.assignRoomsServersUrls(context, {
            [CrossServerHouseAssignment.SECOND_HOUSE]: secondServerUrl,
            [TestOutdatedSessionServerChange.SECOND_SERVER_NEXT_ROOM]: secondServerUrl,
            [Login.TOWN_ROOM_NAME]: E2eServerInstances.fetchAllServersUrls()[0]
        });
        await LoginServerApi.holdStaleSessionsChecks([gameConfig, secondServerConfig], e2eGroup);
        await Login.loginRootPlayer(page, gameConfig, longRun);
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE);
        await CrossServerHouseAssignment.storePlayerInTown(context);
        await LoginServerApi.setFakeDisconnectServers(gameConfig, e2eGroup, [TestOutdatedSessionServerChange.REFUSED_CONNECTION_MODE], false);
        await Login.loginRootPlayer(secondPage, gameConfig, longRun);
        await Login.moveThroughChangePoint(
            page,
            secondServerConfig,
            CrossServerHouseAssignment.SECOND_HOUSE,
            TestOutdatedSessionServerChange.SECOND_SERVER_NEXT_ROOM,
            gameConfig.e2ePlayerName
        );
        await Navigation.waitForRoom(page, TestOutdatedSessionServerChange.SECOND_SERVER_NEXT_ROOM, TimeConstants.ROOM_TRANSITION);
        expect(
            await LoginServerApi.checkStaleSessions(secondServerConfig, e2eGroup, true),
            'The outdated server-2 session that changed scene on server-2 after the newer login on server-1 is still ended'
        ).toEqual([gameConfig.e2eUsername]);
    }

    static run()
    {
        test.describe('Outdated Session Server Change', () => {
            test('an outdated session that changes scene after a newer login elsewhere is still ended by the sessions check', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestOutdatedSessionServerChange.runOutdatedSceneChangeTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a server change ends the older session of the destination without saving it and counts no new login', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestOutdatedSessionServerChange.runNewerSessionArrivalTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
        });
    }

}

TestOutdatedSessionServerChange.run();
