/**
 *
 * Reldens - Test Cross Server Signed Requests
 *
 * Tests the signed requests between the two servers (exclusive group, the second house stored with the server-2
 * address and the town with the server-1 address by CrossServerHouseAssignment): a disconnection token accepted by
 * server-1 is rejected when it is replayed on server-2 (the token names the server it is sent to) and the server-2
 * session is kept until a server-2 token ends it; a server-1 with another signed tokens secret gets its login refused
 * (server-2 answers its disconnection request with no success) while its scene change to the forest on server-1 asks
 * server-2 nothing and goes on (ISSUE #511), and shows the second house unreachable (server-2 answers its status
 * request with an error, seen with the server blocking on); another server that never answers the disconnect route
 * is taken as down after the disconnection request timeout, so the login goes on after asking it once, while a scene
 * change on server-1 never asks it; the server-1 logins and moves keep working while the server-2
 * disconnect route limiter is exhausted from the loopback addresses the servers call each other from; and with the
 * server-2 teams and chat sync limiters exhausted the same way (invalid requests, 429 over the limit), the team of a
 * member crossing to server-2 and a private message from server-1 still reach server-2 (a valid signed request skips
 * the limiter).
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { CrossServerHouseAssignment } = require('./helpers/cross-server-house-assignment');
const { E2eServerInstances } = require('./helpers/e2e-server-instances');
const { LoginServerApi } = require('./helpers/login-server-api');
const { LoginServerState } = require('./helpers/login-server-state');
const { SecurityApi } = require('./helpers/security-api');
const { RoomObjectsApi } = require('./helpers/room-objects-api');
const { GameRoomJoin } = require('./helpers/game-room-join');
const { ChatSteps } = require('./helpers/chat-steps');
const { TeamSteps } = require('./helpers/team-steps');
const { TeamsConst } = require('../../lib/teams/constants');
const { Navigation } = require('./helpers/navigation');
const { Login } = require('./helpers/login');
const { TimeConstants } = require('./helpers/time-constants');
const { Selectors } = require('./selectors');
const { GameConst } = require('../../lib/game/constants');
const { ChatConst } = require('../../lib/chat/constants');
const GameTranslations = require('../../lib/game/client/snippets/en_US');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestCrossServerSignedRequests
{

    static TOKEN_LIFETIME_MS = GameConst.SIGNED_TOKENS.SERVERS_SYNC_EXPIRATION;
    static REFUSAL_TIMEOUT_MS = GameConst.SERVERS_SYNC.REQUEST_TIMEOUT_MS + TimeConstants.SERVER_RESPONSE;
    static LOOPBACK_HOSTS = [GameRoomJoin.IPV4_HOST, GameRoomJoin.IPV6_HOST];

    static async fetchDisconnectAnswers(serversRequests)
    {
        let answers = [];
        for(let [serverConfig, requestBody] of serversRequests){
            let answer = await SecurityApi.request(serverConfig, 'POST', GameConst.ROUTE_PATHS.DISCONNECT_USER, requestBody);
            answers.push(answer.isSuccess);
        }
        return answers;
    }

    static async runReplayedTokenTest(context)
    {
        let {page, gameConfig, longRun} = context;
        let secondServerConfig = E2eServerInstances.forServer(gameConfig, CrossServerHouseAssignment.SECOND_SERVER);
        let secondServerPage = (await Login.openClientPage(page, secondServerConfig)).clientPage;
        await Login.loginRootPlayer(secondServerPage, secondServerConfig, longRun);
        let username = gameConfig.e2eUsername;
        let expiresAt = Date.now() + TestCrossServerSignedRequests.TOKEN_LIFETIME_MS;
        let firstServerRequest = await LoginServerApi.fetchDisconnectRequest(gameConfig, username, expiresAt);
        expect(
            await TestCrossServerSignedRequests.fetchDisconnectAnswers(
                [[gameConfig, firstServerRequest], [secondServerConfig, firstServerRequest]]
            ),
            'The server-1 token is accepted by server-1 and rejected when it is replayed on server-2'
        ).toEqual([true, false]);
        await secondServerPage.waitForTimeout(CrossServerHouseAssignment.QUIET_MS);
        await expect(secondServerPage.locator(Selectors.reloadModal.container), 'The server-2 session is kept').toBeHidden();
        let secondServerRequest = await LoginServerApi.fetchDisconnectRequest(secondServerConfig, username, expiresAt);
        expect(
            await TestCrossServerSignedRequests.fetchDisconnectAnswers([[secondServerConfig, secondServerRequest]]),
            'A server-2 token is accepted by server-2'
        ).toEqual([true]);
        await expect(secondServerPage.locator(Selectors.reloadModal.message), 'The server-2 token ends the server-2 session')
            .toHaveText(GameTranslations.game.errors.sessionEnded, {timeout: TimeConstants.SERVER_RESPONSE});
    }

    static async expectLoginRefused(context, message)
    {
        let {page, gameConfig, longRun} = context;
        await Login.submitLogin(page, gameConfig.e2eUsername, gameConfig.e2ePassword, longRun);
        await expect(page.locator(Selectors.login.error), message).toHaveText(
            GameConst.JOIN_GAME_ERROR_MESSAGE,
            {timeout: TestCrossServerSignedRequests.REFUSAL_TIMEOUT_MS}
        );
    }

    static async runOtherSecretLoginTest(context)
    {
        await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        await LoginServerApi.setSignedTokensSecret(context.gameConfig, true);
        await TestCrossServerSignedRequests.expectLoginRefused(
            context,
            'Server-2 answers the disconnection request signed with another secret with no success: the login is refused'
        );
    }

    static async runOtherSecretJoinTest(context)
    {
        await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        await Login.loginRootPlayer(context.page, context.gameConfig, context.longRun);
        await LoginServerApi.setSignedTokensSecret(context.gameConfig, true);
        await TestCrossServerSignedRequests.expectSameServerSceneChange(
            context,
            'A scene change on server-1 asks server-2 nothing, so its refusal of the other secret never stops the forest join'
        );
    }

    static async expectSameServerSceneChange(context, message)
    {
        let {page, gameConfig} = context;
        await Login.moveThroughChangePoint(page, gameConfig, Login.TOWN_ROOM_NAME, Login.FOREST_ROOM_NAME);
        await page.waitForTimeout(CrossServerHouseAssignment.QUIET_MS);
        expect(
            {room: await Navigation.getCurrentRoomName(page), hasReloadModal: await page.locator(Selectors.reloadModal.container).isVisible()},
            message
        ).toEqual({room: Login.FOREST_ROOM_NAME, hasReloadModal: false});
    }

    static async runOtherSecretStatusTest(context)
    {
        let {page, gameConfig} = context;
        await CrossServerHouseAssignment.loginWithRemoteChecks(context);
        await LoginServerApi.setSignedTokensSecret(gameConfig, true);
        await RoomObjectsApi.placePlayerOnChangePoint(page, gameConfig, Login.TOWN_ROOM_NAME, CrossServerHouseAssignment.SECOND_HOUSE);
        await expect.poll(
            async () => await ChatSteps.fetchTexts(page, ChatConst.TYPES.ERROR),
            {message: 'Server-2 answers the status request with an error: unreachable', timeout: TimeConstants.SERVER_RESPONSE}
        ).toContain(GameConst.ROOM_UNAVAILABLE.SERVER_UNREACHABLE);
        expect(await Navigation.getCurrentRoomName(page), 'The player stays in the town').toBe(Login.TOWN_ROOM_NAME);
    }

    static async setSilentOtherServer(gameConfig)
    {
        await LoginServerApi.setOtherServer(
            gameConfig,
            SecurityApi.baseUrl(gameConfig)+LoginServerState.OTHER_SERVER_SILENT_PATH,
            true
        );
    }

    static async runSilentServerLoginTest(context)
    {
        let {page, gameConfig, longRun} = context;
        await TestCrossServerSignedRequests.setSilentOtherServer(gameConfig);
        await Login.loginToSelection(page, gameConfig.e2eUsername, gameConfig.e2ePassword, longRun);
        expect(
            await LoginServerApi.fetchOtherServerHits(gameConfig),
            'The disconnection request to a server that never answers is aborted after its timeout and the login goes on'
        ).toBe(1);
    }

    static async runSilentServerJoinTest(context)
    {
        await Login.loginRootPlayer(context.page, context.gameConfig, context.longRun);
        await TestCrossServerSignedRequests.setSilentOtherServer(context.gameConfig);
        await TestCrossServerSignedRequests.expectSameServerSceneChange(
            context,
            'A scene change on server-1 asks no other server, so a server that never answers never delays the forest join'
        );
        expect(await LoginServerApi.fetchOtherServerHits(context.gameConfig), 'The silent server was never asked').toBe(0);
    }

    static async exhaustOnLoopbacks(serverConfig, route)
    {
        for(let loopbackHost of TestCrossServerSignedRequests.LOOPBACK_HOSTS){
            await SecurityApi.exhaustRoute(serverConfig, loopbackHost, route);
        }
    }

    static async runExhaustedLimitTest(context)
    {
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        await TestCrossServerSignedRequests.exhaustOnLoopbacks(secondServerConfig, GameConst.ROUTE_PATHS.DISCONNECT_USER);
        await Login.loginRootPlayer(context.page, context.gameConfig, context.longRun);
        await CrossServerHouseAssignment.walkFromTown(context, Login.FOREST_ROOM_NAME);
        expect(await Navigation.getCurrentRoomName(context.page), 'The player moves into the forest').toBe(
            Login.FOREST_ROOM_NAME
        );
    }

    static async runExhaustedSyncLimitTest(context)
    {
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        await TestCrossServerSignedRequests.exhaustOnLoopbacks(secondServerConfig, TeamsConst.SYNC.TEAMS_ROUTE);
        await TestCrossServerSignedRequests.exhaustOnLoopbacks(secondServerConfig, ChatConst.SYNC.ROUTE);
        let [mover, owner] = await TeamSteps.enterPlayers(context, 2);
        await TeamSteps.formTeam(context.gameConfig, owner, [mover]);
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE);
        await expect.poll(
            async () => (await TeamSteps.fetchState(secondServerConfig)).teams?.[owner.playerId]?.playersIds || [],
            {
                message: 'The team update of server-1 reaches server-2 while its teams sync limiter is exhausted',
                timeout: TimeConstants.SERVER_RESPONSE
            }
        ).toEqual(TeamSteps.sortedIds([owner, mover]));
        await ChatSteps.recordChat(mover.page);
        let text = 'e2e-exhausted-sync-private-'+Date.now();
        await ChatSteps.sendText(owner.page, '@'+mover.playerName+' '+text);
        await expect.poll(
            async () => await ChatSteps.fetchTexts(mover.page, ChatConst.TYPES.PRIVATE),
            {
                message: 'The private message of server-1 reaches server-2 while its chat sync limiter is exhausted',
                timeout: TimeConstants.SERVER_RESPONSE
            }
        ).toContain(text);
    }

    static run()
    {
        test.describe('Cross Server Signed Requests', () => {
            test('a disconnection token accepted by server-1 is rejected when it is replayed on server-2', async ({ page, gameConfig, longRun }) => {
                await TestCrossServerSignedRequests.runReplayedTokenTest({page, gameConfig, longRun});
            });
            test('with another signed tokens secret on server-1 its login is refused', async ({ page, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerSignedRequests.runOtherSecretLoginTest({page, gameConfig, e2eGroup, longRun});
            });
            test('with another signed tokens secret on server-1 a scene change on server-1 asks server-2 nothing and goes on', async ({ page, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerSignedRequests.runOtherSecretJoinTest({page, gameConfig, e2eGroup, longRun});
            });
            test('with another signed tokens secret on server-1 the second house is unreachable', async ({ page, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerSignedRequests.runOtherSecretStatusTest({page, gameConfig, e2eGroup, longRun});
            });
            test('an other server that never answers the login disconnection request is taken as down after its timeout', async ({ page, gameConfig, longRun }) => {
                await TestCrossServerSignedRequests.runSilentServerLoginTest({page, gameConfig, longRun});
            });
            test('a scene change on server-1 never asks an other server that never answers and goes on', async ({ page, gameConfig, longRun }) => {
                await TestCrossServerSignedRequests.runSilentServerJoinTest({page, gameConfig, longRun});
            });
            test('logins and moves keep working while the server-2 disconnect route limiter is exhausted', async ({ page, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerSignedRequests.runExhaustedLimitTest({page, gameConfig, e2eGroup, longRun});
            });
            test('team updates and private messages reach server-2 while its teams and chat sync limiters are exhausted', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerSignedRequests.runExhaustedSyncLimitTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
        });
    }

}

TestCrossServerSignedRequests.run();
