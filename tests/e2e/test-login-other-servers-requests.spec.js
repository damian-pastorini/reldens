/**
 *
 * Reldens - Test Login Other Servers Requests
 *
 * Tests the disconnect requests a fresh login sends to the other servers (exclusive group, the other servers of the
 * user disconnection replaced by one fake disconnect server of ServersSignedRequestsState for the group, its requests
 * counted): a login into the game (the game room, the feature rooms like the chat and the first scene) asks the other
 * server only once, and a refusal of the other server after the game room join asked it (its answer mode changed while
 * the player selection shows) never fails the feature rooms joins of that login (code audit A10); and a login refused by
 * a reldens.roomLoginOnAuth listener (result.confirm false) never asks the other server (code audit untested path);
 * and a login on server-1 refused because server-2 could not save the player it plays (its state save broken) keeps
 * every room session of that player on server-2, the scene, the game and the chat ones (ISSUE #499).
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { Login } = require('./helpers/login');
const { LoginServerApi } = require('./helpers/login-server-api');
const { SecurityApi } = require('./helpers/security-api');
const { CrossServerHouseAssignment } = require('./helpers/cross-server-house-assignment');
const { TimeConstants } = require('./helpers/time-constants');
const { GameplayE2eStateApi } = require('./helpers/gameplay-e2e-state-api');
const { Selectors } = require('./selectors');
const { GameConst } = require('../../lib/game/constants');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestLoginOtherServersRequests
{

    static CONTINUING_MODE = 'not-logged';
    static REFUSING_MODE = 'refused';
    static STATE_PATH = '/api/e2e/login-server/fake-disconnect-state';

    static async runSingleRequestTest(context)
    {
        let {page, gameConfig, longRun, e2eGroup} = context;
        await LoginServerApi.setFakeDisconnectServers(gameConfig, e2eGroup, [TestLoginOtherServersRequests.CONTINUING_MODE], false);
        await Login.loginRootPlayer(page, gameConfig, longRun);
        await page.waitForTimeout(CrossServerHouseAssignment.QUIET_MS);
        expect(
            (await SecurityApi.request(gameConfig, 'GET', TestLoginOtherServersRequests.STATE_PATH)).hits[TestLoginOtherServersRequests.CONTINUING_MODE],
            'A login into the game asks the other server only once'
        ).toBe(1);
    }

    static async runLateRefusalTest(context)
    {
        let {page, gameConfig, longRun, e2eGroup} = context;
        await LoginServerApi.setFakeDisconnectServers(gameConfig, e2eGroup, [TestLoginOtherServersRequests.CONTINUING_MODE], false);
        await Login.loginToSelection(page, gameConfig.e2eUsername, gameConfig.e2ePassword, longRun);
        await LoginServerApi.setFakeDisconnectServers(gameConfig, e2eGroup, [TestLoginOtherServersRequests.REFUSING_MODE], false);
        expect(await Login.selectPlayer(page, gameConfig.e2ePlayerName), 'The player is selected').toBe(true);
        await page.click(Selectors.characterSelect.selectorSubmit);
        await page.waitForSelector(Selectors.body.gameEngineStarted, {timeout: TimeConstants.forLongRun(TimeConstants.GAME_START, longRun)});
        await page.waitForTimeout(CrossServerHouseAssignment.QUIET_MS);
        expect(
            {
                refusedHits: (await SecurityApi.request(gameConfig, 'GET', TestLoginOtherServersRequests.STATE_PATH)).hits[TestLoginOtherServersRequests.REFUSING_MODE] ?? 0,
                hasReloadModal: await page.locator(Selectors.reloadModal.container).isVisible()
            },
            'The feature rooms joins of the login never ask the other server again, so its later refusal fails nothing'
        ).toEqual({refusedHits: 0, hasReloadModal: false});
    }

    static async runRefusedOnAuthEventTest(context)
    {
        let {page, gameConfig, longRun, e2eGroup} = context;
        await LoginServerApi.setFakeDisconnectServers(gameConfig, e2eGroup, [TestLoginOtherServersRequests.CONTINUING_MODE], false);
        let cancelled = await GameplayE2eStateApi.cancelEvent(gameConfig, e2eGroup, 'reldens.roomLoginOnAuth', 'result.confirm');
        expect(cancelled.cancelled, 'A listener refuses every room join auth: '+cancelled.error).toBe(true);
        expect(
            await Login.submitLoginExpectingError(page, gameConfig.e2eUsername, gameConfig.e2ePassword, longRun),
            'The login refused by the listener'
        ).toBe(GameConst.JOIN_GAME_ERROR_MESSAGE);
        expect(
            (await SecurityApi.request(gameConfig, 'GET', TestLoginOtherServersRequests.STATE_PATH)).hits[TestLoginOtherServersRequests.CONTINUING_MODE] ?? 0,
            'A join refused by the listener never asks the other servers to disconnect the user'
        ).toBe(0);
    }

    static async runKeptSessionsTest(context)
    {
        let {secondPage, gameConfig, longRun} = context;
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        await Login.loginRootPlayer(context.page, gameConfig, longRun);
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE);
        let playingRooms = (await LoginServerApi.fetchActiveSessions(secondServerConfig, gameConfig.e2eUsername)).rooms.sort();
        expect(playingRooms, 'The player plays the second house on server-2 with its game and chat sessions').toContain(
            CrossServerHouseAssignment.SECOND_HOUSE
        );
        await SecurityApi.request(secondServerConfig, 'POST', '/api/e2e/login-server/break-player-state-save', {
            roomName: CrossServerHouseAssignment.SECOND_HOUSE,
            playerName: gameConfig.e2ePlayerName
        });
        expect(
            await Login.submitLoginExpectingError(secondPage, gameConfig.e2eUsername, gameConfig.e2ePassword, longRun),
            'Server-2 can not save the playing player: the login on server-1 is refused'
        ).toBe(GameConst.JOIN_GAME_ERROR_MESSAGE);
        await secondPage.waitForTimeout(CrossServerHouseAssignment.QUIET_MS);
        expect(
            (await LoginServerApi.fetchActiveSessions(secondServerConfig, gameConfig.e2eUsername)).rooms.sort(),
            'Server-2 keeps every room session of the player it could not save, its chat too'
        ).toEqual(playingRooms);
    }

    static run()
    {
        test.describe('Login Other Servers Requests', () => {
            test('a login refused because server-2 could not save the playing player keeps every room session there', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestLoginOtherServersRequests.runKeptSessionsTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a login into the game asks each other server only once', async ({ page, gameConfig, e2eGroup, longRun }) => {
                await TestLoginOtherServersRequests.runSingleRequestTest({page, gameConfig, e2eGroup, longRun});
            });
            test('a login refused by a roomLoginOnAuth listener never asks the other servers', async ({ page, gameConfig, e2eGroup, longRun }) => {
                await TestLoginOtherServersRequests.runRefusedOnAuthEventTest({page, gameConfig, e2eGroup, longRun});
            });
            test('a refusal of an other server after the game room join never fails the feature rooms joins', async ({ page, gameConfig, e2eGroup, longRun }) => {
                await TestLoginOtherServersRequests.runLateRefusalTest({page, gameConfig, e2eGroup, longRun});
            });
        });
    }

}

TestLoginOtherServersRequests.run();
