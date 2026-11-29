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
 * more; a session with the stored count is kept; a stored count higher than the session one ends it; with the
 * disconnection off or with no other servers the check never runs; an outdated session ends without saving, so its
 * house position and full stats never replace the newer login stored state and stats (ISSUE #513), also after its
 * client leaves; a new login on server-2 while the check waits on the stored counts load is the newest session and is
 * kept (ISSUE #512); a user that leaves during that load ends nothing and logs no error; a failed load ends nothing
 * and is logged; and the outdated session of a player killed in the server-1 forest (auto revive on, a long game over
 * time, a newer login elsewhere stored) ends with no offline revive, so once its game over time passed the stored
 * state and stats are still the ones of its end (ISSUE #514).
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { Login } = require('./helpers/login');
const { LoginServerApi } = require('./helpers/login-server-api');
const { CrossServerHouseAssignment } = require('./helpers/cross-server-house-assignment');
const { E2eSeedAndRestoreApi } = require('./helpers/e2e-seed-and-restore-api');
const { DeathReviveSteps } = require('./helpers/death-revive-steps');
const { ForestEnemyKill } = require('./helpers/forest-enemy-kill');
const { ActionsConst } = require('../../lib/actions/constants');
const { TimeConstants } = require('./helpers/time-constants');
const { Selectors } = require('./selectors');
const GameTranslations = require('../../lib/game/client/snippets/en_US');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestStaleSessionsCheck
{

    static REFUSED_CONNECTION_MODE = 'refused-connection';
    static QUIET_MS = 1500;
    static DEAD_SESSION_GAME_OVER_MS = 15000;

    static async holdSessionsChecks(context, isLoggedIn = true)
    {
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        await LoginServerApi.holdStaleSessionsChecks([context.gameConfig, secondServerConfig], context.e2eGroup);
        if(isLoggedIn){
            await Login.loginRootPlayer(context.page, context.gameConfig, context.longRun);
        }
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

    static async runUnreachableServerSessionTest(context)
    {
        let {page, secondPage, gameConfig, longRun, e2eGroup} = context;
        let secondServerConfig = await TestStaleSessionsCheck.holdSessionsChecks(context);
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE);
        await CrossServerHouseAssignment.storePlayerInTown(context);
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
        await LoginServerApi.raiseStoredLoginCount(gameConfig, e2eGroup);
        expect(
            await LoginServerApi.checkStaleSessions(gameConfig, e2eGroup, true),
            'A stored login count higher than the session one ends the session'
        ).toEqual([gameConfig.e2eUsername]);
        await TestStaleSessionsCheck.expectSessionEnded(page, 'The client gets the session ended alert');
    }

    static async expectCheckEndsNothing(context, run, message)
    {
        await LoginServerApi.raiseStoredLoginCount(context.gameConfig, context.e2eGroup);
        expect(await LoginServerApi.checkStaleSessions(context.gameConfig, context.e2eGroup, run), message).toEqual([]);
    }

    static async runCheckOffTest(context)
    {
        let {page, gameConfig} = context;
        await TestStaleSessionsCheck.holdSessionsChecks(context);
        expect(
            await LoginServerApi.setDisconnectUsersOnServerChange(gameConfig, false),
            'The disconnection is off on server-1'
        ).toBe(false);
        await TestStaleSessionsCheck.expectCheckEndsNothing(context, true, 'With the disconnection off the sessions check never runs');
        await TestStaleSessionsCheck.expectPlaying(page, gameConfig, gameConfig.e2eUsername, 'The session keeps playing');
    }

    static async fetchStoredPlayerData(gameConfig)
    {
        let playerId = await E2eSeedAndRestoreApi.fetchRowId(gameConfig, 'players', {name: gameConfig.e2ePlayerName});
        let {room_id, x, y} = await E2eSeedAndRestoreApi.fetchPlayerState(gameConfig, gameConfig.e2ePlayerName);
        let stats = {};
        for(let statRow of await E2eSeedAndRestoreApi.loadRows(gameConfig, 'playersStats', {player_id: playerId})){
            stats[statRow.stat_id] = Number(statRow.value);
        }
        return {playerId, state: {room_id, x, y}, stats};
    }

    static async setStoredStats(context, valueOfStatRow)
    {
        let {gameConfig, e2eGroup} = context;
        let {playerId} = await TestStaleSessionsCheck.fetchStoredPlayerData(gameConfig);
        for(let statRow of await E2eSeedAndRestoreApi.loadRows(gameConfig, 'playersStats', {player_id: playerId})){
            await E2eSeedAndRestoreApi.updateWithPreserve(
                gameConfig,
                e2eGroup,
                'playersStats',
                {player_id: playerId, stat_id: Number(statRow.stat_id)},
                {value: valueOfStatRow(statRow)}
            );
        }
    }

    static async runNewerDataKeptTest(context)
    {
        let {page, secondPage, gameConfig, longRun, e2eGroup} = context;
        let secondServerConfig = await TestStaleSessionsCheck.holdSessionsChecks(context);
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE);
        await CrossServerHouseAssignment.storePlayerInTown(context);
        await TestStaleSessionsCheck.setStoredStats(context, statRow => Number(statRow.value) - 1);
        await LoginServerApi.setFakeDisconnectServers(gameConfig, e2eGroup, [TestStaleSessionsCheck.REFUSED_CONNECTION_MODE], false);
        await Login.loginRootPlayer(secondPage, gameConfig, longRun);
        let newerData = await TestStaleSessionsCheck.fetchStoredPlayerData(gameConfig);
        expect(
            await LoginServerApi.checkStaleSessions(secondServerConfig, e2eGroup, true),
            'Server-2 ends the outdated session'
        ).toEqual([gameConfig.e2eUsername]);
        await TestStaleSessionsCheck.expectSessionEnded(page, 'The client on server-2 gets the session ended alert');
        await page.waitForTimeout(TestStaleSessionsCheck.QUIET_MS);
        expect(
            await TestStaleSessionsCheck.fetchStoredPlayerData(gameConfig),
            'The outdated session ends without saving, its house position and full stats never replace the newer login data'
        ).toEqual(newerData);
    }

    static async runNewLoginDuringLoadTest(context)
    {
        let {secondPage, gameConfig, longRun, e2eGroup} = context;
        let secondServerConfig = await TestStaleSessionsCheck.holdSessionsChecks(context);
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE);
        expect(
            await LoginServerApi.checkStaleSessions(secondServerConfig, e2eGroup, 'heldLoad'),
            'The server-2 check waits on its stored login counts load'
        ).toEqual([]);
        await Login.loginRootPlayer(secondPage, gameConfig, longRun);
        expect(
            await LoginServerApi.releaseStaleSessionsCheck(secondServerConfig),
            'The new login on server-2 during the load raised the stored count and is the newest session, so it is kept'
        ).toEqual([]);
        await TestStaleSessionsCheck.expectPlaying(
            secondPage,
            secondServerConfig,
            gameConfig.e2eUsername,
            'The new login keeps playing the second house'
        );
    }

    static async runLeftDuringLoadTest(context)
    {
        let {page, gameConfig, e2eGroup} = context;
        await TestStaleSessionsCheck.holdSessionsChecks(context);
        await LoginServerApi.setFakeDisconnectServers(gameConfig, e2eGroup, [], true);
        await TestStaleSessionsCheck.expectCheckEndsNothing(context, 'heldLoad', 'The check waits on the load');
        await page.close();
        await expect.poll(
            async () => await LoginServerApi.fetchActiveSessionsCount(gameConfig, gameConfig.e2eUsername),
            {message: 'The closed client leaves every room during the load', timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(0);
        let closedUsernames = await LoginServerApi.releaseStaleSessionsCheck(gameConfig);
        expect(
            {closedUsernames, checkErrors: await LoginServerApi.fetchStaleSessionsCheckErrors(gameConfig)},
            'A user that left during the load has no session left to end and the check logs no error'
        ).toEqual({closedUsernames: [], checkErrors: []});
    }

    static async runFailedLoadTest(context)
    {
        let {page, gameConfig, e2eGroup} = context;
        await TestStaleSessionsCheck.holdSessionsChecks(context);
        await LoginServerApi.setFakeDisconnectServers(gameConfig, e2eGroup, [], true);
        await TestStaleSessionsCheck.expectCheckEndsNothing(context, 'failedLoad', 'A failed stored login counts load ends nothing');
        let checkErrors = await LoginServerApi.fetchStaleSessionsCheckErrors(gameConfig);
        expect(checkErrors.length, 'The failed load is logged').toBeGreaterThan(0);
        await TestStaleSessionsCheck.expectPlaying(page, gameConfig, gameConfig.e2eUsername, 'The session keeps playing');
    }

    static async runDeadOutdatedSessionTest(context)
    {
        let {page, gameConfig, e2eGroup} = context;
        await TestStaleSessionsCheck.holdSessionsChecks(context, false);
        await DeathReviveSteps.prepareDeath(context, {
            [ActionsConst.DEATH.CONFIG_PATHS.AUTO_REVIVE]: true,
            [ActionsConst.DEATH.CONFIG_PATHS.GAME_OVER_TIME_OUT]: TestStaleSessionsCheck.DEAD_SESSION_GAME_OVER_MS
        });
        await DeathReviveSteps.killPlayerInForest(
            context,
            await DeathReviveSteps.enterForest(context),
            'The player died in the forest on server-1'
        );
        await expect.poll(
            async () => await ForestEnemyKill.fetchStoredLife(gameConfig, gameConfig.e2ePlayerName),
            {message: 'The death of the server-1 session is stored', timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(0);
        await LoginServerApi.raiseStoredLoginCount(gameConfig, e2eGroup);
        expect(
            await LoginServerApi.checkStaleSessions(gameConfig, e2eGroup, true),
            'Server-1 ends the outdated session of the player dead in the forest'
        ).toEqual([gameConfig.e2eUsername]);
        await TestStaleSessionsCheck.expectSessionEnded(page, 'The dead client on server-1 gets the session ended alert');
        await page.waitForTimeout(TestStaleSessionsCheck.QUIET_MS);
        let endedSessionData = await TestStaleSessionsCheck.fetchStoredPlayerData(gameConfig);
        await page.waitForTimeout(TestStaleSessionsCheck.DEAD_SESSION_GAME_OVER_MS);
        expect(
            await TestStaleSessionsCheck.fetchStoredPlayerData(gameConfig),
            'Once the game over time passed no offline revive of the outdated session wrote its life or the town state'
        ).toEqual(endedSessionData);
    }

    static async runNoOtherServersTest(context)
    {
        let {page, gameConfig, e2eGroup} = context;
        await TestStaleSessionsCheck.holdSessionsChecks(context);
        await LoginServerApi.setFakeDisconnectServers(gameConfig, e2eGroup, [], false);
        await TestStaleSessionsCheck.expectCheckEndsNothing(context, true, 'With no other servers the sessions check never runs');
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
            test('the sessions check never runs with no other servers', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await self.runNoOtherServersTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('an outdated session ends without saving over the newer login data', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await self.runNewerDataKeptTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a new login during the stored counts load is kept', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await self.runNewLoginDuringLoadTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a user that leaves during the stored counts load ends nothing and logs no error', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await self.runLeftDuringLoadTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('an outdated session of a dead player never revives offline over the newer login data', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await self.runDeadOutdatedSessionTest({page, secondPage, screenshots, gameConfig, e2eGroup, longRun});
            });
            test('a failed stored counts load ends nothing and is logged', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await self.runFailedLoadTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
        });
    }

}

TestStaleSessionsCheck.run();
