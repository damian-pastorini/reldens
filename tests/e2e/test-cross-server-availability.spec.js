/**
 *
 * Reldens - Test Cross Server Availability
 *
 * Tests how server-1 decides a move into the second house of server-2 (exclusive group, the second house stored with
 * the server-2 address by CrossServerHouseAssignment, the player in the town on server-1): with the server-1 blocking
 * on and a reachable status of server-2 cached, server-2 going down (emulated by another signed tokens secret on
 * server-2, so it refuses every signed request of server-1 and the joins of the arriving players like a server that
 * does not answer, since a run can not stop server-2) does not stop the move: the reconnect error modal shows, the
 * state is already stored in the second house and the next login is refused until server-2 is back, then it enters the
 * second house; with the server-1 blocking off and server-2 overloaded, server-1 does not ask server-2, the move goes,
 * the translated busy reconnect modal shows and the state is stored in the second house; and an unreachable server-2
 * keeps the change point rejected with the unreachable chat error while its status is cached, also once it is back,
 * and the move is accepted after the cached status expired; and a guest of server-1 crossing into the second house (a
 * guest room) is accepted by server-2 with its generated password, with no modal and no failed login counted there
 * (a teleport and a death teleport join the next room through the same client reconnection with the same guest data).
 * Two status requests of server-2 refreshed one after the other (the cached status expired) are both answered, each
 * one with its own nonce and one-use token. A team arrival server-2 refuses tells the mover it left, ends its team of two on server-1, and server-1 sends server-2
 * the refused arrival and then the leave of the mover, never an update (ISSUE #522, ISSUE #569).
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { CrossServerHouseAssignment } = require('./helpers/cross-server-house-assignment');
const { E2eSeedAndRestoreApi } = require('./helpers/e2e-seed-and-restore-api');
const { LoginServerApi } = require('./helpers/login-server-api');
const { SecurityApi } = require('./helpers/security-api');
const { RoomObjectsApi } = require('./helpers/room-objects-api');
const { CharacterCreation } = require('./helpers/character-creation');
const { MovementScenario } = require('./helpers/movement-scenario');
const { ChatSteps } = require('./helpers/chat-steps');
const { TeamSteps } = require('./helpers/team-steps');
const { TeamOwnerRemovalSteps } = require('./helpers/team-owner-removal-steps');
const { GameplayE2eStateApi } = require('./helpers/gameplay-e2e-state-api');
const { RoomMessagesRecorder } = require('./helpers/room-messages-recorder');
const { Navigation } = require('./helpers/navigation');
const { Login } = require('./helpers/login');
const { TimeConstants } = require('./helpers/time-constants');
const { Selectors } = require('./selectors');
const { GameConst } = require('../../lib/game/constants');
const { ChatConst } = require('../../lib/chat/constants');
const { TeamsConst } = require('../../lib/teams/constants');
const GameTranslations = require('../../lib/game/client/snippets/en_US');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestCrossServerAvailability
{

    static LONG_CACHE_MS = 600000;
    static REMOTE_STATUS_PATH = '/api/e2e/login-server/remote-status';

    static async crossToSecondHouse(context, playerName)
    {
        let {page, gameConfig, longRun} = context;
        await MovementScenario.placePlayerOnReturnPoint(
            page,
            MovementScenario.createWalkContext(gameConfig, Login.TOWN_ROOM_NAME, playerName, longRun)
        );
        await RoomObjectsApi.placePlayerOnChangePoint(
            page,
            gameConfig,
            Login.TOWN_ROOM_NAME,
            CrossServerHouseAssignment.SECOND_HOUSE
        );
    }

    static async expectUnreachableLines(page, linesCount, message)
    {
        await expect.poll(
            async () => (await ChatSteps.fetchTexts(page, ChatConst.TYPES.ERROR)).filter(
                errorText => GameConst.ROOM_UNAVAILABLE.SERVER_UNREACHABLE === errorText
            ).length,
            {message, timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(linesCount);
        expect(await Navigation.getCurrentRoomName(page), message).toBe(Login.TOWN_ROOM_NAME);
    }

    static async expectStateInSecondHouse(gameConfig)
    {
        expect(
            (await E2eSeedAndRestoreApi.fetchPlayerState(gameConfig, gameConfig.e2ePlayerName)).room_id,
            'The state is already stored in the second house'
        ).toBe((await CrossServerHouseAssignment.fetchHouseArrival(gameConfig)).roomId);
    }

    static async runDownAfterCachedStatusTest(context)
    {
        let {page, gameConfig, longRun} = context;
        let secondServerConfig = await CrossServerHouseAssignment.loginWithRemoteChecks(context);
        let cachedStatus = await SecurityApi.request(gameConfig, 'POST', TestCrossServerAvailability.REMOTE_STATUS_PATH, {
            cacheMs: TestCrossServerAvailability.LONG_CACHE_MS,
            serverUrl: secondServerConfig.serverBaseUrl
        });
        expect(cachedStatus.status.isReachable, 'Server-1 cached a reachable status of server-2').toBe(true);
        await LoginServerApi.setSignedTokensSecret(secondServerConfig, true);
        await TestCrossServerAvailability.crossToSecondHouse(context, gameConfig.e2ePlayerName);
        await expect(page.locator(Selectors.reloadModal.message), 'Server-2 is down: the reconnect error modal').toHaveText(
            GameTranslations.game.errors.reconnectClient,
            {timeout: TimeConstants.ROOM_TRANSITION}
        );
        await TestCrossServerAvailability.expectStateInSecondHouse(gameConfig);
        let nextLoginPage = (await Login.openClientPage(page, gameConfig)).clientPage;
        await Login.submitLogin(nextLoginPage, gameConfig.e2eUsername, gameConfig.e2ePassword, longRun);
        await expect(nextLoginPage.locator(Selectors.login.error), 'The next login is refused while server-2 is down')
            .toHaveText(GameConst.JOIN_GAME_ERROR_MESSAGE, {timeout: TimeConstants.SERVER_RESPONSE});
        await LoginServerApi.setSignedTokensSecret(secondServerConfig, false);
        await Login.loginRootPlayer(nextLoginPage, gameConfig, longRun);
        await Navigation.waitForRoom(nextLoginPage, CrossServerHouseAssignment.SECOND_HOUSE, TimeConstants.ROOM_TRANSITION);
    }

    static async runUncheckedBusyServerTest(context)
    {
        let {page, gameConfig, longRun} = context;
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        await Login.loginRootPlayer(page, gameConfig, longRun);
        await LoginServerApi.setServerOverloaded(secondServerConfig, true);
        await TestCrossServerAvailability.crossToSecondHouse(context, gameConfig.e2ePlayerName);
        await expect(page.locator(Selectors.reloadModal.message), 'Server-2 rejects the arrival as busy').toHaveText(
            GameTranslations.game.errors.roomServerBusy,
            {timeout: TimeConstants.ROOM_TRANSITION}
        );
        await TestCrossServerAvailability.expectStateInSecondHouse(gameConfig);
    }

    static async runCachedUnreachableTest(context)
    {
        let {page, gameConfig} = context;
        await CrossServerHouseAssignment.loginWithRemoteChecks(context);
        await SecurityApi.request(gameConfig, 'POST', TestCrossServerAvailability.REMOTE_STATUS_PATH, {
            cacheMs: TestCrossServerAvailability.LONG_CACHE_MS
        });
        await LoginServerApi.setSignedTokensSecret(gameConfig, true);
        await TestCrossServerAvailability.crossToSecondHouse(context, gameConfig.e2ePlayerName);
        await TestCrossServerAvailability.expectUnreachableLines(page, 1, 'An unreachable server-2 rejects the move');
        await LoginServerApi.setSignedTokensSecret(gameConfig, false);
        await TestCrossServerAvailability.crossToSecondHouse(context, gameConfig.e2ePlayerName);
        await TestCrossServerAvailability.expectUnreachableLines(
            page,
            2,
            'Server-2 back while its unreachable status is cached: the move is still rejected'
        );
        await SecurityApi.request(gameConfig, 'POST', TestCrossServerAvailability.REMOTE_STATUS_PATH, {expire: true});
        await TestCrossServerAvailability.crossToSecondHouse(context, gameConfig.e2ePlayerName);
        await Navigation.waitForRoom(page, CrossServerHouseAssignment.SECOND_HOUSE, TimeConstants.ROOM_TRANSITION);
    }

    static async runRejectedMoveKeepsTeamTest(context)
    {
        let {page, gameConfig} = context;
        await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let [mover, owner] = await TeamSteps.enterPlayers(context, 2);
        await TeamSteps.formTeam(gameConfig, owner, [mover]);
        await CrossServerHouseAssignment.rejectMoveAsUnreachable(gameConfig, page);
        await TeamSteps.expectTeams(
            gameConfig,
            [[owner.playerId, TeamSteps.sortedIds([owner, mover])]],
            'The rejected move keeps the player that stays on server-1 in its team'
        );
    }

    static async runRefreshedStatusesTest(context)
    {
        let {gameConfig} = context;
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let refreshedStatuses = [];
        for(let refreshIndex = 0; 2 > refreshIndex; refreshIndex++){
            let refreshed = await SecurityApi.request(gameConfig, 'POST', TestCrossServerAvailability.REMOTE_STATUS_PATH, {
                expire: true,
                serverUrl: secondServerConfig.serverBaseUrl
            });
            refreshedStatuses.push([refreshed.status.isReachable, refreshed.status.error]);
        }
        expect(
            refreshedStatuses,
            'Two refreshed status requests of server-2 are both answered, each one with its own one-use token'
        ).toEqual([[true, ''], [true, '']]);
    }

    static async runRefusedTeamArrivalTest(context)
    {
        let {page, gameConfig, e2eGroup} = context;
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let [mover, owner] = await TeamSteps.enterPlayers(context, 2);
        await TeamSteps.formTeam(gameConfig, owner, [mover]);
        let teamBox = page.locator('#box-'+TeamsConst.KEY+owner.playerId);
        await expect(teamBox, 'The mover shows its team box before the move').toHaveCount(1, {timeout: TimeConstants.SERVER_RESPONSE});
        await TeamSteps.refuseNextArrival(secondServerConfig, e2eGroup);
        await TeamOwnerRemovalSteps.recordSentRequests(gameConfig, e2eGroup);
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE);
        await TeamSteps.expectTeams(gameConfig, [], 'Server-1 drops the mover whose team arrival was refused and the team of one ends');
        await expect(teamBox, 'The mover whose team arrival was refused is told it left the team').toHaveCount(0, {
            timeout: TimeConstants.SERVER_RESPONSE
        });
        await TeamOwnerRemovalSteps.expectSentRequests(
            gameConfig,
            page,
            [TeamsConst.SYNC.ARRIVE, TeamsConst.SYNC.LEAVE].map(action => ({serverUrl: secondServerConfig.serverBaseUrl, action, targetId: String(owner.playerId)})),
            'Server-1 sends the refused arrival and then the leave of the mover to server-2, never an update (ISSUE #569)'
        );
    }

    static async updateAfterBusyArrival(context, playersCount)
    {
        let {page, gameConfig} = context;
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let [mover, owner, ...stayers] = await TeamSteps.enterPlayers(context, playersCount);
        await TeamSteps.formTeam(gameConfig, owner, [mover, ...stayers]);
        await LoginServerApi.setServerOverloaded(secondServerConfig, true);
        await RoomObjectsApi.placePlayerOnChangePoint(page, gameConfig, Login.TOWN_ROOM_NAME, CrossServerHouseAssignment.SECOND_HOUSE);
        await expect(page.locator(Selectors.reloadModal.message), 'Server-2 rejects the arrival as busy').toHaveText(
            GameTranslations.game.errors.roomServerBusy,
            {timeout: TimeConstants.ROOM_TRANSITION}
        );
        let ownerLife = (await GameplayE2eStateApi.fetchPlayer(gameConfig, Login.TOWN_ROOM_NAME, owner.playerName)).life;
        await TeamSteps.lowerTownLife(gameConfig, owner, ownerLife - 1);
        return {secondServerConfig, owner, stayers};
    }

    static async runDroppedMoverTeamOfOneTest(context)
    {
        let {owner} = await TestCrossServerAvailability.updateAfterBusyArrival(context, 2);
        await TeamSteps.expectTeams(context.gameConfig, [], 'The update answer drops the mover server-2 never got and the team of one ends');
        await expect(owner.page.locator('#box-'+TeamsConst.KEY+owner.playerId), 'The owner left alone is told the team ended')
            .toHaveCount(0, {timeout: TimeConstants.SERVER_RESPONSE});
    }

    static async runStaleArrivalTeamTest(context)
    {
        let {secondServerConfig, owner, stayers} = await TestCrossServerAvailability.updateAfterBusyArrival(context, 3);
        await TeamSteps.expectTeams(
            context.gameConfig,
            [[owner.playerId, TeamSteps.sortedIds([owner, ...stayers])]],
            'Server-1 drops the mover server-2 rejected as busy'
        );
        await LoginServerApi.setServerOverloaded(secondServerConfig, false);
        await TestCrossServerAvailability.disbandAndLoginOnSecondServer(
            context,
            secondServerConfig,
            owner,
            'The next login on server-2 never joins the stale copy of the disbanded team the refused arrival left there'
        );
    }

    static async disbandAndLoginOnSecondServer(context, secondServerConfig, owner, message)
    {
        let {page, gameConfig, longRun} = context;
        await RoomMessagesRecorder.sendMessage(owner.page, {act: TeamsConst.ACTIONS.TEAM_LEAVE});
        await TeamSteps.expectTeams(gameConfig, [], 'The owner disbands its team on server-1');
        await page.reload();
        await Login.loginRootPlayer(page, gameConfig, longRun);
        await Navigation.waitForRoom(page, CrossServerHouseAssignment.SECOND_HOUSE, TimeConstants.ROOM_TRANSITION);
        await page.waitForTimeout(CrossServerHouseAssignment.QUIET_MS);
        expect(
            [
                await page.locator('#box-'+TeamsConst.KEY+owner.playerId).count(),
                Boolean((await TeamSteps.fetchState(secondServerConfig)).teams?.[owner.playerId])
            ],
            message
        ).toEqual([0, false]);
    }

    static async runFailedAuthArrivalTest(context)
    {
        let {page, gameConfig, e2eGroup} = context;
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let [mover, owner, ...stayers] = await TeamSteps.enterPlayers(context, 3);
        await TeamSteps.formTeam(gameConfig, owner, [mover, ...stayers]);
        let failure = await SecurityApi.request(secondServerConfig, 'POST', '/api/e2e/live-objects/entity-method-override', {
            group: e2eGroup,
            entityKey: 'users',
            methodKey: 'loadOneByWithRelations',
            failuresCount: 1,
            rejects: true
        });
        expect(failure.methodKey, 'The next user load of server-2 fails: '+failure.error).toBe('loadOneByWithRelations');
        await RoomObjectsApi.placePlayerOnChangePoint(page, gameConfig, Login.TOWN_ROOM_NAME, CrossServerHouseAssignment.SECOND_HOUSE);
        await expect(page.locator(Selectors.reloadModal.container), 'Server-2 rejects the arriving join with an auth error')
            .toBeVisible({timeout: TimeConstants.ROOM_TRANSITION});
        await TestCrossServerAvailability.disbandAndLoginOnSecondServer(
            context,
            secondServerConfig,
            owner,
            'A login on server-2 before the arrival timer ends never joins the team disbanded after the failed arriving join'
        );
    }

    static async runGuestArrivalTest(context)
    {
        let {page, longRun} = context;
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let guest = await CharacterCreation.enterGuestInGame(page, longRun, Login.TOWN_ROOM_NAME);
        await TestCrossServerAvailability.crossToSecondHouse(context, guest.playerName);
        await Navigation.waitForRoom(page, CrossServerHouseAssignment.SECOND_HOUSE, TimeConstants.ROOM_TRANSITION);
        expect(
            {
                hasModal: await page.locator(Selectors.reloadModal.container).isVisible(),
                failedLogins: (await SecurityApi.fetchIdentityState(secondServerConfig, guest.username)).hits
            },
            'Server-2 accepts the guest with its generated password: no modal and no failed login counted'
        ).toEqual({hasModal: false, failedLogins: 0});
    }

    static run()
    {
        test.describe('Cross Server Availability', () => {
            test('server-2 down after a reachable status was cached lets the move go and blocks the next login until it is back', async ({ page, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerAvailability.runDownAfterCachedStatusTest({page, gameConfig, e2eGroup, longRun});
            });
            test('with the server-1 blocking off a busy server-2 is not checked and rejects the arrival as busy', async ({ page, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerAvailability.runUncheckedBusyServerTest({page, gameConfig, e2eGroup, longRun});
            });
            test('an unreachable server-2 stays rejected while its status is cached and is entered once it expired', async ({ page, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerAvailability.runCachedUnreachableTest({page, gameConfig, e2eGroup, longRun});
            });
            test('a move rejected by an unreachable server-2 keeps the player that stays on server-1 in its team', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerAvailability.runRejectedMoveKeepsTeamTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('two refreshed status requests of server-2 are both answered with their own one-use tokens', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerAvailability.runRefreshedStatusesTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a mover whose team arrival server-2 refuses is told it left the team', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerAvailability.runRefusedTeamArrivalTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a team arrival accepted for a move server-2 then rejects as busy never leaves a stale team for the next login there', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerAvailability.runStaleArrivalTeamTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a team left with only its owner after the update answer drops the mover server-2 never got is ended', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerAvailability.runDroppedMoverTeamOfOneTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a team disbanded after its mover join failed auth on server-2 is never joined by a login there', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerAvailability.runFailedAuthArrivalTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a guest crossing into a guest room of server-2 is accepted there with its generated password', async ({ page, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerAvailability.runGuestArrivalTest({page, gameConfig, e2eGroup, longRun});
            });
        });
    }

}

TestCrossServerAvailability.run();
