/**
 *
 * Reldens - Test Played Time
 *
 * Tests the played time a session stores (exclusive group, the player in the town): the player plays a few seconds,
 * persists its data once in the middle of the session (a clan creation saves the player data, like a skill cast, an
 * item use or a level up) and leaves; the stored played time grows by the session length once, the time played before
 * that persist is not counted again when the session ends (code audit untested path, users manager played time). The
 * session end writes its logout date on the users_login row of its own login, never on a newer login row of the account
 * (a row with a later login date created before the session ends, like a login on another server sharing the storage,
 * ISSUE #655): a session on server-1 writes the row its login created, and a session moved to server-2 (the second house
 * on server-2 set by CrossServerHouseAssignment, a continued login that creates no row, kept by the server-2 game room
 * join) writes the row of its server-1 login when it ends there (the logout the server-1 leave wrote at the move is
 * cleared first, preserved and restored by the group reset, so only the server-2 write sets it again).
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { TeamSteps } = require('./helpers/team-steps');
const { ClanSteps } = require('./helpers/clan-steps');
const { CrossServerHouseAssignment } = require('./helpers/cross-server-house-assignment');
const { E2eSeedAndRestoreApi } = require('./helpers/e2e-seed-and-restore-api');
const { LoginServerApi } = require('./helpers/login-server-api');
const { Login } = require('./helpers/login');
const { TimeConstants } = require('./helpers/time-constants');
const { GameConst } = require('../../lib/game/constants');
const { sc } = require('@reldens/utils');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestPlayedTime
{

    static PERSIST_DELAY_MS = 8000;
    static AFTER_PERSIST_MS = 2000;
    static JOIN_MARGIN_SECONDS = 3;
    static NEWER_LOGIN_AHEAD_MS = 60000;

    static async fetchPlayedTime(gameConfig)
    {
        let [storedUser] = await E2eSeedAndRestoreApi.loadRows(gameConfig, 'users', {username: gameConfig.e2eUsername});
        return Number(storedUser.played_time);
    }

    static async leave(page, gameConfig, serverConfig)
    {
        await page.goto('about:blank');
        await expect.poll(
            async () => await LoginServerApi.fetchActiveSessionsCount(serverConfig, gameConfig.e2eUsername),
            {message: 'The player left', timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(0);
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
        await TestPlayedTime.leave(page, gameConfig, gameConfig);
        let sessionSeconds = Math.round((Date.now() - loggedAt) / 1000);
        let playedSeconds = await TestPlayedTime.fetchPlayedTime(gameConfig) - playedBefore;
        expect(
            sessionSeconds - TestPlayedTime.JOIN_MARGIN_SECONDS <= playedSeconds
                && playedSeconds <= sessionSeconds + TestPlayedTime.JOIN_MARGIN_SECONDS,
            'The stored played time grows by the session once: '+playedSeconds+' s stored for a '+sessionSeconds+' s session'
        ).toBe(true);
    }

    static async fetchLoginRows(gameConfig)
    {
        let [storedUser] = await E2eSeedAndRestoreApi.loadRows(gameConfig, 'users', {username: gameConfig.e2eUsername});
        let loginRowsRecord = {userId: storedUser.id, newestId: 0, logoutsById: {}};
        for(let loginRow of await E2eSeedAndRestoreApi.loadRows(gameConfig, 'usersLogin', {user_id: storedUser.id})){
            loginRowsRecord.newestId = Math.max(loginRowsRecord.newestId, Number(loginRow.id));
            loginRowsRecord.logoutsById[loginRow.id] = loginRow.logout_date;
        }
        return loginRowsRecord;
    }

    static async addNewerLoginRow(context)
    {
        let loginRows = await TestPlayedTime.fetchLoginRows(context.gameConfig);
        loginRows.newerRow = await E2eSeedAndRestoreApi.createRow(context.gameConfig, context.e2eGroup, 'usersLogin', {
            user_id: loginRows.userId,
            login_date: sc.formatDate(new Date(Date.now() + TestPlayedTime.NEWER_LOGIN_AHEAD_MS))
        });
        return loginRows;
    }

    static async waitForLogout(gameConfig, loginRowId, message)
    {
        await expect.poll(
            async () => null !== (await TestPlayedTime.fetchLoginRows(gameConfig)).logoutsById[loginRowId],
            {message, timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(true);
        return await TestPlayedTime.fetchLoginRows(gameConfig);
    }

    static async runOwnLoginRowLogoutTest(context)
    {
        let {page, gameConfig} = context;
        await Login.loginRootPlayer(page, gameConfig, context.longRun);
        let loggedIn = await TestPlayedTime.addNewerLoginRow(context);
        await TestPlayedTime.leave(page, gameConfig, gameConfig);
        let left = await TestPlayedTime.waitForLogout(
            gameConfig,
            loggedIn.newestId,
            'The session end writes its logout on the row its own login created'
        );
        expect(
            [loggedIn.logoutsById[loggedIn.newestId], left.logoutsById[loggedIn.newerRow.id]],
            'The session row had no logout before its end and the newer login row of the account gets none'
        ).toEqual([null, null]);
    }

    static async runContinuedLoginLogoutTest(context)
    {
        let {page, gameConfig, e2eGroup} = context;
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        await Login.loginRootPlayer(page, gameConfig, context.longRun);
        let sessionRowId = (await TestPlayedTime.fetchLoginRows(gameConfig)).newestId;
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE);
        await expect.poll(
            async () => (await LoginServerApi.fetchActiveSessions(secondServerConfig, gameConfig.e2eUsername)).rooms,
            {message: 'The moved session joined the server-2 game room (its login row kept)', timeout: TimeConstants.SERVER_RESPONSE}
        ).toContain(GameConst.ROOM_GAME);
        await TestPlayedTime.waitForLogout(gameConfig, sessionRowId, 'The server-1 room left by the move writes its logout');
        await E2eSeedAndRestoreApi.updateWithPreserve(gameConfig, e2eGroup, 'usersLogin', {id: sessionRowId}, {logout_date: null});
        let moved = await TestPlayedTime.addNewerLoginRow(context);
        await TestPlayedTime.leave(page, gameConfig, secondServerConfig);
        let left = await TestPlayedTime.waitForLogout(
            gameConfig,
            sessionRowId,
            'The session end on server-2 writes its logout on the login row of its server-1 login'
        );
        expect(
            [moved.newestId, moved.logoutsById[sessionRowId], left.logoutsById[moved.newerRow.id]],
            'The move created no login row and the newer login row of the account gets no logout'
        ).toEqual([sessionRowId, null, null]);
    }

    static run()
    {
        test.describe('Played Time', () => {
            test('a session that persisted its data once stores its played time once', async ({ page, gameConfig, e2eGroup, longRun }) => {
                await TestPlayedTime.runPersistedSessionTest({page, gameConfig, e2eGroup, longRun});
            });
            test('a session end writes its logout on its own login row, never on a newer login row of the account (ISSUE #655)', async ({ page, gameConfig, e2eGroup, longRun }) => {
                await TestPlayedTime.runOwnLoginRowLogoutTest({page, gameConfig, e2eGroup, longRun});
            });
            test('a session moved to server-2 writes its logout there on its server-1 login row, never on a newer row (ISSUE #655)', async ({ page, gameConfig, e2eGroup, longRun }) => {
                await TestPlayedTime.runContinuedLoginLogoutTest({page, gameConfig, e2eGroup, longRun});
            });
        });
    }

}

TestPlayedTime.run();
