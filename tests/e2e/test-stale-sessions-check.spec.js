/**
 *
 * Reldens - Test Stale Sessions Check
 *
 * Tests the sessions check every server runs on its interval (closeStaleSessions, held for the spec group so the
 * interval never runs during a test, and run on request): it compares users.login_count of the shared database with the
 * login count of the active sessions of the server (exclusive group, the second house assigned to server-2): a player
 * playing on server-2 whose account logs in again on server-1 while server-1 can not reach server-2 (its only other
 * server is a refused connection, and its stored room is the town of server-1 like another player of the account
 * would be, so the new login plays on server-1) gets its server-2 session ended with the session ended alert, while
 * the new login keeps playing; a continued login (the server change arrival in the second house) never raises the count, so its
 * session is kept; a double login on the same server is still ended by the double login and the check finds nothing
 * more; a session with the stored count is kept; a stored count higher than the session one ends it; and with the
 * disconnection off the check never runs.
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { Login } = require('./helpers/login');
const { LoginServerApi } = require('./helpers/login-server-api');
const { CrossServerHouseAssignment } = require('./helpers/cross-server-house-assignment');
const { E2eSeedAndRestoreApi } = require('./helpers/e2e-seed-and-restore-api');
const { ChangePointsSteps } = require('./helpers/change-points-steps');
const { TimeConstants } = require('./helpers/time-constants');
const { Selectors } = require('./selectors');
const GameTranslations = require('../../lib/game/client/snippets/en_US');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestStaleSessionsCheck
{

    static REFUSED_CONNECTION_MODE = 'refused-connection';
    static QUIET_MS = 1500;

    static async holdSessionsChecks(context)
    {
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        for(let serverConfig of [context.gameConfig, secondServerConfig]){
            await LoginServerApi.checkStaleSessions(serverConfig, context.e2eGroup, false);
        }
        await Login.loginRootPlayer(context.page, context.gameConfig, context.longRun);
        return secondServerConfig;
    }

    static async expectSessionEnded(page, message)
    {
        await expect(page.locator(Selectors.reloadModal.message), message).toHaveText(
            GameTranslations.game.errors.sessionEnded,
            {timeout: TimeConstants.SERVER_RESPONSE}
        );
    }

    static async expectPlaying(page, serverConfig, username, message)
    {
        await page.waitForTimeout(TestStaleSessionsCheck.QUIET_MS);
        expect(
            [
                await page.locator(Selectors.reloadModal.container).isVisible(),
                0 < await LoginServerApi.fetchActiveSessionsCount(serverConfig, username)
            ],
            message
        ).toEqual([false, true]);
    }

    static async raiseStoredLoginCount(context)
    {
        let gameConfig = context.gameConfig;
        let [storedUser] = await E2eSeedAndRestoreApi.loadRows(gameConfig, 'users', {username: gameConfig.e2eUsername});
        await E2eSeedAndRestoreApi.updateWithPreserve(
            gameConfig,
            context.e2eGroup,
            'users',
            {username: gameConfig.e2eUsername},
            {login_count: Number(storedUser.login_count) + 1}
        );
    }

    static async storePlayerInTown(context)
    {
        let {gameConfig, e2eGroup} = context;
        let townArrival = ChangePointsSteps.fetchArrival(
            await ChangePointsSteps.loadTopology(gameConfig),
            Login.TOWN_ROOM_NAME,
            CrossServerHouseAssignment.SECOND_HOUSE
        );
        await E2eSeedAndRestoreApi.updateWithPreserve(gameConfig, e2eGroup, 'playersState', {
            player_id: await E2eSeedAndRestoreApi.fetchRowId(gameConfig, 'players', {name: gameConfig.e2ePlayerName})
        }, {room_id: townArrival.roomId, x: townArrival.x, y: townArrival.y});
    }

    static async runUnreachableServerSessionTest(context)
    {
        let {page, secondPage, gameConfig, longRun, e2eGroup} = context;
        let secondServerConfig = await TestStaleSessionsCheck.holdSessionsChecks(context);
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE);
        await TestStaleSessionsCheck.storePlayerInTown(context);
        await LoginServerApi.setFakeDisconnectServers(gameConfig, e2eGroup, [TestStaleSessionsCheck.REFUSED_CONNECTION_MODE], false);
        await Login.loginRootPlayer(secondPage, gameConfig, longRun);
        expect(
            await LoginServerApi.checkStaleSessions(secondServerConfig, e2eGroup, true),
            'Server-2 ends the session of the account that logged in again on server-1 while server-1 could not reach it'
        ).toEqual([gameConfig.e2eUsername]);
        await TestStaleSessionsCheck.expectSessionEnded(page, 'The client on server-2 gets the session ended alert');
        await TestStaleSessionsCheck.expectPlaying(secondPage, gameConfig, gameConfig.e2eUsername, 'The new login on server-1 keeps playing');
    }

    static async runContinuedLoginKeptTest(context)
    {
        let {page, gameConfig, e2eGroup} = context;
        let secondServerConfig = await TestStaleSessionsCheck.holdSessionsChecks(context);
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE);
        expect(
            await LoginServerApi.checkStaleSessions(secondServerConfig, e2eGroup, true),
            'The continued login of the arrival never raises the login count, so server-2 ends nothing'
        ).toEqual([]);
        await TestStaleSessionsCheck.expectPlaying(page, secondServerConfig, gameConfig.e2eUsername, 'The player keeps playing the second house');
    }

    static async runDoubleLoginSameServerTest(context)
    {
        let {page, secondPage, gameConfig, longRun, e2eGroup} = context;
        await TestStaleSessionsCheck.holdSessionsChecks(context);
        await Login.loginRootPlayer(secondPage, gameConfig, longRun);
        await TestStaleSessionsCheck.expectSessionEnded(page, 'The double login on server-1 ends the first session');
        expect(
            await LoginServerApi.checkStaleSessions(gameConfig, e2eGroup, true),
            'The sessions check finds nothing more to end after the double login'
        ).toEqual([]);
        await TestStaleSessionsCheck.expectPlaying(secondPage, gameConfig, gameConfig.e2eUsername, 'The newest session keeps playing');
    }

    static async runEqualLoginCountTest(context)
    {
        let {page, gameConfig, e2eGroup} = context;
        await TestStaleSessionsCheck.holdSessionsChecks(context);
        expect(
            await LoginServerApi.checkStaleSessions(gameConfig, e2eGroup, true),
            'A session with the stored login count is kept'
        ).toEqual([]);
        await TestStaleSessionsCheck.expectPlaying(page, gameConfig, gameConfig.e2eUsername, 'The session keeps playing');
    }

    static async runHigherLoginCountTest(context)
    {
        let {page, gameConfig, e2eGroup} = context;
        await TestStaleSessionsCheck.holdSessionsChecks(context);
        await TestStaleSessionsCheck.raiseStoredLoginCount(context);
        expect(
            await LoginServerApi.checkStaleSessions(gameConfig, e2eGroup, true),
            'A stored login count higher than the session one ends the session'
        ).toEqual([gameConfig.e2eUsername]);
        await TestStaleSessionsCheck.expectSessionEnded(page, 'The client gets the session ended alert');
    }

    static async runCheckOffTest(context)
    {
        let {page, gameConfig, e2eGroup} = context;
        await TestStaleSessionsCheck.holdSessionsChecks(context);
        expect(
            await LoginServerApi.setDisconnectUsersOnServerChange(gameConfig, false),
            'The disconnection is off on server-1'
        ).toBe(false);
        await TestStaleSessionsCheck.raiseStoredLoginCount(context);
        expect(
            await LoginServerApi.checkStaleSessions(gameConfig, e2eGroup, true),
            'With the disconnection off the sessions check never runs'
        ).toEqual([]);
        await TestStaleSessionsCheck.expectPlaying(page, gameConfig, gameConfig.e2eUsername, 'The session keeps playing');
    }

    static run()
    {
        let self = TestStaleSessionsCheck;
        test.describe('Stale Sessions Check', () => {
            test('the sessions check ends a session whose account logged in again on a server that could not reach it', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await self.runUnreachableServerSessionTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('the sessions check keeps the continued login of a server change arrival', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await self.runContinuedLoginKeptTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('the sessions check finds nothing more after a double login on the same server', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await self.runDoubleLoginSameServerTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('the sessions check keeps a session with the stored login count', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await self.runEqualLoginCountTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('the sessions check ends a session whose stored login count is higher', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await self.runHigherLoginCountTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('the sessions check never runs with the disconnection off', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await self.runCheckOffTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
        });
    }

}

TestStaleSessionsCheck.run();
