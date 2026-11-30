/**
 *
 * Reldens - Test Stale Sessions Check Failures
 *
 * Tests the sessions check of server-1 ending several stale users in one run (exclusive group, the sessions checks held
 * for the group, both users playing the town on server-1 with their stored login counts raised so both sessions are
 * outdated): the end of one user throwing never skips the other user, whichever of both is loaded first, and an end
 * that answers false is never reported as closed while the other user is still ended (code audit A8); and an outdated
 * session in a team with members on fake servers (one holding every answer) whose client closes while its end waits for
 * the team leave never saves its data over the newer login data (code audit A9); and two logins of one user at the same
 * time (the first held between its user load and its login count update while the second one logs in, like two servers
 * that can not reach each other) both count, two logins more, and only the newest session is kept (code audit A11);
 * and with the checks not held the sessions check interval of server-1 ends an outdated session by itself within its
 * GameConst.DISCONNECTION.STALE_SESSIONS_CHECK_MS (code audit untested path, login-manager.js interval).
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { Login } = require('./helpers/login');
const { LoginServerApi } = require('./helpers/login-server-api');
const { CrossServerHouseAssignment } = require('./helpers/cross-server-house-assignment');
const { E2eSeedAndRestoreApi } = require('./helpers/e2e-seed-and-restore-api');
const { TeamSteps } = require('./helpers/team-steps');
const { SecurityApi } = require('./helpers/security-api');
const { TimeConstants } = require('./helpers/time-constants');
const { Selectors } = require('./selectors');
const { GameConst } = require('../../lib/game/constants');
const GameTranslations = require('../../lib/game/client/snippets/en_US');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestStaleSessionsCheckFailures
{

    static HELD_UPDATE_PATH = '/api/e2e/login-server/held-login-count-update';
    static BEFORE_COUNT_UPDATE_HOLD = 'before';
    static AFTER_COUNT_UPDATE_HOLD = 'after';
    static STORED_COUNT_UPDATE_HOLD = 'stored';

    static async enterOutdatedUsers(context)
    {
        let {page, secondPage, gameConfig, longRun, e2eGroup} = context;
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        await LoginServerApi.holdStaleSessionsChecks([gameConfig, secondServerConfig], e2eGroup);
        await Login.loginRootPlayer(page, gameConfig, longRun);
        await Login.loginRootPlayer(secondPage, gameConfig, longRun, '2');
        let users = [
            {page, username: gameConfig.e2eUsername},
            {page: secondPage, username: gameConfig.e2eUsername2}
        ];
        for(let user of users){
            await LoginServerApi.raiseStoredLoginCount(Object.assign({}, gameConfig, {e2eUsername: user.username}), e2eGroup);
        }
        return users;
    }

    static async runFailedEndTest(context, failedUserIndex, rejects)
    {
        let {gameConfig, e2eGroup} = context;
        let users = await TestStaleSessionsCheckFailures.enterOutdatedUsers(context);
        let failedUser = users[failedUserIndex];
        let endedUser = users[1 - failedUserIndex];
        await LoginServerApi.failUserDisconnection(gameConfig, e2eGroup, failedUser.username, rejects);
        expect(
            await LoginServerApi.checkStaleSessions(gameConfig, e2eGroup, true),
            'The check ends the other stale user and never reports '+failedUser.username+' whose end '+(rejects ? 'threw' : 'answered false')
        ).toEqual([endedUser.username]);
        await expect(endedUser.page.locator(Selectors.reloadModal.message), 'The ended user gets the session ended alert').toHaveText(
            GameTranslations.game.errors.sessionEnded,
            {timeout: TimeConstants.SERVER_RESPONSE}
        );
        expect(
            (await LoginServerApi.fetchStaleSessionsCheckErrors(gameConfig)).filter(checkError => checkError.includes(failedUser.username)).length,
            'Only an end that threw is logged as a check error, with its username'
        ).toBe(rejects ? 1 : 0);
    }

    static async runLeaveDuringHeldRemoveTest(context)
    {
        let {page, gameConfig, e2eGroup} = context;
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        await LoginServerApi.holdStaleSessionsChecks([gameConfig, secondServerConfig], e2eGroup);
        let [outdated, owner] = await TeamSteps.enterPlayers(context, 2);
        await TeamSteps.formTeam(gameConfig, owner, [outdated]);
        await TeamSteps.setupFakeServers(context, 'teams', owner.playerId);
        await TeamSteps.setFakeServerMode(gameConfig, 'c', 'hold-all');
        await E2eSeedAndRestoreApi.updatePlayerStats(gameConfig, e2eGroup, outdated.playerName, statRow => Number(statRow.value) - 1);
        await LoginServerApi.raiseStoredLoginCount(gameConfig, e2eGroup);
        let newerData = await E2eSeedAndRestoreApi.fetchPlayerData(gameConfig, outdated.playerName);
        let checkResult = LoginServerApi.checkStaleSessions(gameConfig, e2eGroup, true);
        await expect.poll(
            async () => (await TeamSteps.fetchFakeServersState(gameConfig, owner.playerId)).servers.c.held,
            {message: 'The team leave of the ended session waits for the held answer of C', timeout: TimeConstants.SERVER_RESPONSE}
        ).toBeGreaterThan(0);
        await page.goto('about:blank');
        await owner.page.waitForTimeout(CrossServerHouseAssignment.QUIET_MS);
        await TeamSteps.releaseFakeServer(gameConfig, 'c');
        expect(await checkResult, 'The check ends the outdated session').toEqual([gameConfig.e2eUsername]);
        await owner.page.waitForTimeout(CrossServerHouseAssignment.QUIET_MS);
        expect(
            await E2eSeedAndRestoreApi.fetchPlayerData(gameConfig, outdated.playerName),
            'The outdated client closing while its end waits for the team leave never saves over the newer login data'
        ).toEqual(newerData);
    }

    static async runConcurrentLoginsTest(context, holdPoint)
    {
        let {page, secondPage, gameConfig, longRun, e2eGroup} = context;
        let isAfterUpdate = TestStaleSessionsCheckFailures.AFTER_COUNT_UPDATE_HOLD === holdPoint;
        let [storedUser] = await E2eSeedAndRestoreApi.loadRows(gameConfig, 'users', {username: gameConfig.e2eUsername});
        let held = await SecurityApi.request(gameConfig, 'POST', TestStaleSessionsCheckFailures.HELD_UPDATE_PATH, {
            group: e2eGroup,
            holdPoint
        });
        expect(held.calls, 'The next login count update is held').toBe(0);
        let firstLogin = Login.submitLogin(page, gameConfig.e2eUsername, gameConfig.e2ePassword, longRun);
        await expect.poll(
            async () => (await SecurityApi.request(gameConfig, 'GET', TestStaleSessionsCheckFailures.HELD_UPDATE_PATH)).calls,
            {message: 'The first login waits at the '+holdPoint+' hold of its count update', timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(1);
        await Login.loginToSelection(secondPage, gameConfig.e2eUsername, gameConfig.e2ePassword, longRun);
        await SecurityApi.request(gameConfig, 'POST', TestStaleSessionsCheckFailures.HELD_UPDATE_PATH+'/release', {});
        await firstLogin;
        await page.waitForTimeout(CrossServerHouseAssignment.QUIET_MS);
        let [updatedUser] = await E2eSeedAndRestoreApi.loadRows(gameConfig, 'users', {username: gameConfig.e2eUsername});
        expect(
            {
                loginCount: Number(updatedUser.login_count),
                activeSessions: await LoginServerApi.fetchActiveSessionsCount(gameConfig, gameConfig.e2eUsername)
            },
            'Two logins at the same time both count and only the newest session is kept'
        ).toEqual({loginCount: Number(storedUser.login_count) + 2, activeSessions: 1});
        let olderLogin = isAfterUpdate
            ? {locator: page.locator(Selectors.login.error), text: GameConst.JOIN_GAME_ERROR_MESSAGE}
            : {locator: secondPage.locator(Selectors.reloadModal.message), text: GameTranslations.game.errors.sessionEnded};
        await expect(olderLogin.locator, 'The login with the lower count is the one refused or ended')
            .toHaveText(olderLogin.text, {timeout: TimeConstants.SERVER_RESPONSE});
    }

    static async runIntervalCheckTest(context)
    {
        let {page, gameConfig, longRun, e2eGroup} = context;
        await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        await Login.loginRootPlayer(page, gameConfig, longRun);
        await LoginServerApi.raiseStoredLoginCount(gameConfig, e2eGroup);
        test.setTimeout(test.info().timeout + GameConst.DISCONNECTION.STALE_SESSIONS_CHECK_MS);
        await expect(page.locator(Selectors.reloadModal.message), 'The sessions check interval ends the outdated session by itself')
            .toHaveText(GameTranslations.game.errors.sessionEnded, {
                timeout: GameConst.DISCONNECTION.STALE_SESSIONS_CHECK_MS + TimeConstants.SERVER_RESPONSE
            });
    }

    static run()
    {
        test.describe('Stale Sessions Check Failures', () => {
            test('a sessions check whose end of the first user throws still ends the second one', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestStaleSessionsCheckFailures.runFailedEndTest({page, secondPage, gameConfig, e2eGroup, longRun}, 0, true);
            });
            test('a sessions check whose end of the second user throws still ends the first one', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestStaleSessionsCheckFailures.runFailedEndTest({page, secondPage, gameConfig, e2eGroup, longRun}, 1, true);
            });
            test('an outdated client closing while its end waits for the team leave never saves over the newer data', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestStaleSessionsCheckFailures.runLeaveDuringHeldRemoveTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('the sessions check interval ends an outdated session by itself', async ({ page, gameConfig, e2eGroup, longRun }) => {
                await TestStaleSessionsCheckFailures.runIntervalCheckTest({page, gameConfig, e2eGroup, longRun});
            });
            test('two logins at the same time both count and keep only the newest session', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestStaleSessionsCheckFailures.runConcurrentLoginsTest(
                    {page, secondPage, gameConfig, e2eGroup, longRun},
                    TestStaleSessionsCheckFailures.BEFORE_COUNT_UPDATE_HOLD
                );
            });
            test('a login whose count update finished before a newer login of the same user was added is refused', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestStaleSessionsCheckFailures.runConcurrentLoginsTest(
                    {page, secondPage, gameConfig, e2eGroup, longRun},
                    TestStaleSessionsCheckFailures.AFTER_COUNT_UPDATE_HOLD
                );
            });
            test('a login whose read count was raised by another login meanwhile retries and both count', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestStaleSessionsCheckFailures.runConcurrentLoginsTest(
                    {page, secondPage, gameConfig, e2eGroup, longRun},
                    TestStaleSessionsCheckFailures.STORED_COUNT_UPDATE_HOLD
                );
            });
            test('a sessions check never reports a user whose end answered false', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestStaleSessionsCheckFailures.runFailedEndTest({page, secondPage, gameConfig, e2eGroup, longRun}, 0, false);
            });
        });
    }

}

TestStaleSessionsCheckFailures.run();
