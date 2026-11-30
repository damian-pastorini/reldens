/**
 *
 * Reldens - Test Other Servers Disconnect Down And Refusal Answers
 *
 * Tests the answers of the other servers a login and a room join to another server ask to disconnect the user (exclusive
 * group, the other servers of the user disconnection change for the group; the fake disconnect servers of
 * ServersSignedRequestsState, one route per answer mode, count their requests and the logged errors are recorded):
 * with the disconnection on, a down server (a refused connection, a timeout, a 404 page, a 502 and a 503 proxy page, a
 * 403 IP guard text, a 429 limiter text, a 2xx not JSON, a 2xx JSON without a boolean isSuccess) is logged as down with
 * its URL and the login or the join continues, a Reldens not logged or logged out answer continues it (the logged out
 * one on a join is the continued session, no session ended modal), a Reldens refusal (with a 2xx or a 500 status, the
 * real server-2 rejecting our signed requests with another secret, also once its invalid requests limiter trips, or
 * failing to end the session it holds since its player state save fails) is logged as an error and refuses it after
 * every server was asked, with two other servers mixing those answers; with the disconnection off a join continues
 * whatever the other server answers; and a server change asks each other server only once (the game, chat and scene
 * rooms of the destination are joined one after the other, so the join waits the request timeout of a silent server
 * for each of them while every room asks again).
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { Login } = require('./helpers/login');
const { LoginServerApi } = require('./helpers/login-server-api');
const { SecurityApi } = require('./helpers/security-api');
const { CrossServerHouseAssignment } = require('./helpers/cross-server-house-assignment');
const { RoomObjectsApi } = require('./helpers/room-objects-api');
const { Navigation } = require('./helpers/navigation');
const { TimeConstants } = require('./helpers/time-constants');
const { GameConst } = require('../../lib/game/constants');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestOtherServersDisconnectDownAndRefusalAnswers
{

    static REFUSED_CONNECTION_MODE = 'refused-connection';
    static DOWN_MODES = [
        'refused-connection',
        'timeout',
        'not-found-page',
        'proxy-502',
        'proxy-503',
        'ip-guard-403',
        'limiter-429',
        'ok-not-json',
        'ok-string-success',
        'ok-missing-success'
    ];
    static CONTINUING_MODES = ['not-logged', 'logged-out'];
    static REFUSING_MODES = ['refused', 'refused-500'];
    static MIXED_MODES = [
        ['proxy-502', 'not-logged'],
        ['proxy-502', 'refused'],
        ['not-logged', 'refused'],
        ['refused-connection', 'proxy-503'],
        ['refused', 'proxy-502']
    ];
    static OFF_JOIN_MODES = [['refused'], ['refused-500'], ['proxy-502'], ['not-logged']];
    static DESTINATION_ROOMS_COUNT = 3;
    static JOIN_TIMEOUT = TimeConstants.ROOM_TRANSITION
        + TestOtherServersDisconnectDownAndRefusalAnswers.DESTINATION_ROOMS_COUNT * GameConst.SERVERS_SYNC.REQUEST_TIMEOUT_MS;
    static LIMITER_REQUESTS_CAP = 1000;
    static STATE_PATH = '/api/e2e/login-server/fake-disconnect-state';

    static fetchExpectedKind(mode, isDisconnectionOn)
    {
        let expectedKind = 'ok';
        if(TestOtherServersDisconnectDownAndRefusalAnswers.DOWN_MODES.includes(mode)){
            expectedKind = 'down';
        }
        if(TestOtherServersDisconnectDownAndRefusalAnswers.REFUSING_MODES.includes(mode)){
            expectedKind = isDisconnectionOn ? 'refused' : 'answer refused';
        }
        return expectedKind;
    }

    static fetchLoggedKind(loggedErrors, serverUrl)
    {
        let serverErrors = loggedErrors.filter(loggedError => (loggedError+' ').includes(' '+serverUrl+' '));
        let loggedKind = 0 === serverErrors.length ? 'ok' : 'unexpected: '+serverErrors.join(' | ');
        if(serverErrors.some(loggedError => loggedError.includes(' refused (status '))){
            loggedKind = 'answer refused';
        }
        if(serverErrors.some(loggedError => loggedError.includes('User disconnection refused by server: '))){
            loggedKind = 'refused';
        }
        if(serverErrors.some(loggedError => loggedError.includes('the server is down'))){
            loggedKind = 'down';
        }
        return loggedKind;
    }

    static async expectServersAnswers(serverConfig, serversUrls, modes, isDisconnectionOn, isAskedOnce)
    {
        let {hits, loggedErrors} = await SecurityApi.request(
            serverConfig,
            'GET',
            TestOtherServersDisconnectDownAndRefusalAnswers.STATE_PATH
        );
        let askedServers = {};
        let expectedAsked = {};
        for(let mode of modes){
            if(TestOtherServersDisconnectDownAndRefusalAnswers.REFUSED_CONNECTION_MODE === mode){
                continue;
            }
            askedServers[mode] = isAskedOnce ? hits[mode] ?? 0 : 0 < (hits[mode] ?? 0);
            expectedAsked[mode] = isAskedOnce ? 1 : true;
        }
        expect(
            askedServers,
            'Every other server is asked, one after the other'+(isAskedOnce ? ' and only once: ' : ': ')+modes.join(', ')
        ).toEqual(expectedAsked);
        expect(
            serversUrls.map(serverUrl => TestOtherServersDisconnectDownAndRefusalAnswers.fetchLoggedKind(loggedErrors, serverUrl)),
            'Each other server answer is logged with its URL: '+modes.join(', ')
        ).toEqual(modes.map(mode => TestOtherServersDisconnectDownAndRefusalAnswers.fetchExpectedKind(mode, isDisconnectionOn)));
    }

    static async expectLoginResult(context, isRefused, message)
    {
        let {page, gameConfig, longRun} = context;
        if(isRefused){
            expect(
                await Login.submitLoginExpectingError(page, gameConfig.e2eUsername, gameConfig.e2ePassword, longRun),
                message
            ).toBe(GameConst.JOIN_GAME_ERROR_MESSAGE);
            return;
        }
        await Login.loginToSelection(page, gameConfig.e2eUsername, gameConfig.e2ePassword, longRun);
    }

    static async runLoginAnswersTest(context, modes)
    {
        let {serversUrls} = await LoginServerApi.setFakeDisconnectServers(context.gameConfig, context.e2eGroup, modes, false);
        await TestOtherServersDisconnectDownAndRefusalAnswers.expectLoginResult(
            context,
            modes.some(mode => TestOtherServersDisconnectDownAndRefusalAnswers.REFUSING_MODES.includes(mode)),
            'A refusal of an other server refuses the login after every server was asked: '+modes.join(', ')
        );
        await TestOtherServersDisconnectDownAndRefusalAnswers.expectServersAnswers(context.gameConfig, serversUrls, modes, true, true);
    }

    static async walkToSecondHouse(context)
    {
        let placed = await RoomObjectsApi.placePlayerOnChangePoint(
            context.page,
            context.gameConfig,
            Login.TOWN_ROOM_NAME,
            CrossServerHouseAssignment.SECOND_HOUSE
        );
        expect(placed.position, 'The player is placed on the change point to the second house: '+placed.error).toBeTruthy();
        await Navigation.waitForRoom(
            context.page,
            CrossServerHouseAssignment.SECOND_HOUSE,
            TestOtherServersDisconnectDownAndRefusalAnswers.JOIN_TIMEOUT
        );
    }

    static async expectPlayingSecondHouse(context, secondServerConfig, message)
    {
        let arrived = await CrossServerHouseAssignment.fetchHouseArrivalState(
            context.page,
            secondServerConfig,
            context.gameConfig.e2ePlayerName
        );
        expect([arrived.isGameOver, Boolean(arrived.housePlayer.error)], message).toEqual([false, false]);
    }

    static async runJoinAnswersTest(context, modes, isDisconnectionOn, isAskedOnce = false)
    {
        let {page, gameConfig, longRun, e2eGroup} = context;
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        await Login.loginRootPlayer(page, gameConfig, longRun);
        let {serversUrls} = await LoginServerApi.setFakeDisconnectServers(secondServerConfig, e2eGroup, modes, true, isDisconnectionOn);
        let isRefused = isDisconnectionOn
            && modes.some(mode => TestOtherServersDisconnectDownAndRefusalAnswers.REFUSING_MODES.includes(mode));
        if(isRefused){
            await CrossServerHouseAssignment.expectRefusedMove(
                context,
                CrossServerHouseAssignment.SECOND_HOUSE,
                'A refusal of an other server refuses the join of the second house: '+modes.join(', '),
                TestOtherServersDisconnectDownAndRefusalAnswers.JOIN_TIMEOUT
            );
        }
        if(!isRefused){
            await TestOtherServersDisconnectDownAndRefusalAnswers.walkToSecondHouse(context);
            await TestOtherServersDisconnectDownAndRefusalAnswers.expectPlayingSecondHouse(
                context,
                secondServerConfig,
                'The player plays the second house on server-2 with no session ended modal: '+modes.join(', ')
            );
        }
        await TestOtherServersDisconnectDownAndRefusalAnswers.expectServersAnswers(
            secondServerConfig,
            serversUrls,
            modes,
            isDisconnectionOn,
            isAskedOnce
        );
    }

    static async keepServer2AsOnlyOtherServer(context)
    {
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let {otherServersUrls} = await LoginServerApi.setFakeDisconnectServers(context.gameConfig, context.e2eGroup, [], true);
        expect(otherServersUrls, 'Server-1 asks only server-2').toEqual([secondServerConfig.serverBaseUrl]);
        return {secondServerConfig, otherServersUrls};
    }

    static async expectServer2Refusal(context, otherServersUrls)
    {
        await TestOtherServersDisconnectDownAndRefusalAnswers.expectLoginResult(context, true, 'The refusal of server-2 refuses the login');
        let {loggedErrors} = await SecurityApi.request(
            context.gameConfig,
            'GET',
            TestOtherServersDisconnectDownAndRefusalAnswers.STATE_PATH
        );
        expect(
            TestOtherServersDisconnectDownAndRefusalAnswers.fetchLoggedKind(loggedErrors, otherServersUrls[0]),
            'The refusal of server-2 is logged with its URL'
        ).toBe('refused');
        return loggedErrors;
    }

    static async runRejectedSignatureTest(context)
    {
        let {secondServerConfig, otherServersUrls} = await TestOtherServersDisconnectDownAndRefusalAnswers.keepServer2AsOnlyOtherServer(
            context
        );
        await LoginServerApi.setSignedTokensSecret(secondServerConfig, true);
        await TestOtherServersDisconnectDownAndRefusalAnswers.expectServer2Refusal(context, otherServersUrls);
    }

    static async tripInvalidRequestsLimiter(page, secondServerConfig)
    {
        let limitedAnswer = false;
        for(let requestIndex = 0; !limitedAnswer && requestIndex < TestOtherServersDisconnectDownAndRefusalAnswers.LIMITER_REQUESTS_CAP; requestIndex++){
            let answer = await page.request.post(secondServerConfig.serverBaseUrl+GameConst.ROUTE_PATHS.DISCONNECT_USER, {data: {}});
            if(429 === answer.status()){
                limitedAnswer = await answer.json();
            }
        }
        expect(limitedAnswer, 'The invalid requests limiter of server-2 trips and still answers the Reldens refusal').toEqual({
            isSuccess: false
        });
    }

    static async runTrippedLimiterTest(context)
    {
        let {secondServerConfig, otherServersUrls} = await TestOtherServersDisconnectDownAndRefusalAnswers.keepServer2AsOnlyOtherServer(
            context
        );
        await LoginServerApi.setSignedTokensSecret(secondServerConfig, true);
        await TestOtherServersDisconnectDownAndRefusalAnswers.tripInvalidRequestsLimiter(context.page, secondServerConfig);
        let loggedErrors = await TestOtherServersDisconnectDownAndRefusalAnswers.expectServer2Refusal(context, otherServersUrls);
        expect(
            loggedErrors.some(loggedError => loggedError.includes(' refused (status 429). '+otherServersUrls[0])),
            'Server-2 refused with its limiter status, not as a down server'
        ).toBe(true);
    }

    static async runFailedSessionEndTest(context)
    {
        let {page, secondPage, gameConfig, longRun} = context;
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        await Login.loginRootPlayer(page, gameConfig, longRun);
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE);
        await SecurityApi.request(secondServerConfig, 'POST', '/api/e2e/login-server/break-player-state-save', {
            roomName: CrossServerHouseAssignment.SECOND_HOUSE,
            playerName: gameConfig.e2ePlayerName
        });
        let {otherServersUrls} = await LoginServerApi.setFakeDisconnectServers(gameConfig, context.e2eGroup, [], true);
        await TestOtherServersDisconnectDownAndRefusalAnswers.expectServer2Refusal(
            Object.assign({}, context, {page: secondPage}),
            otherServersUrls
        );
        await TestOtherServersDisconnectDownAndRefusalAnswers.expectPlayingSecondHouse(
            context,
            secondServerConfig,
            'Server-2 keeps the player it could not log out playing the second house'
        );
    }

    static registerAnswersTests(modesList, title, runTest)
    {
        for(let modes of modesList){
            test(title+': '+modes.join(' then '), async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await runTest({page, secondPage, gameConfig, e2eGroup, longRun}, modes);
            });
        }
    }

    static run()
    {
        let self = TestOtherServersDisconnectDownAndRefusalAnswers;
        let loginTest = (context, modes) => self.runLoginAnswersTest(context, modes);
        let joinTest = (context, modes) => self.runJoinAnswersTest(context, modes, true);
        test.describe('Other Servers Disconnect Down And Refusal Answers', () => {
            self.registerAnswersTests(self.DOWN_MODES.map(mode => [mode]), 'a login goes on when the other server is down', loginTest);
            self.registerAnswersTests(self.CONTINUING_MODES.map(mode => [mode]), 'a login goes on when the other server answers', loginTest);
            self.registerAnswersTests(self.REFUSING_MODES.map(mode => [mode]), 'a login is refused when the other server answers', loginTest);
            self.registerAnswersTests(self.MIXED_MODES, 'a login with two other servers', loginTest);
            test('a login is refused when server-2 rejects our signed request', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await self.runRejectedSignatureTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a login is refused when the invalid requests limiter of server-2 tripped', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await self.runTrippedLimiterTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a login is refused when server-2 can not end the session it holds', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await self.runFailedSessionEndTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            self.registerAnswersTests(self.DOWN_MODES.map(mode => [mode]), 'a join goes on when an other server is down', joinTest);
            self.registerAnswersTests(self.CONTINUING_MODES.map(mode => [mode]), 'a join goes on when an other server answers', joinTest);
            self.registerAnswersTests(self.REFUSING_MODES.map(mode => [mode]), 'a join is refused when an other server answers', joinTest);
            self.registerAnswersTests(self.MIXED_MODES, 'a join with two more other servers', joinTest);
            self.registerAnswersTests(
                self.OFF_JOIN_MODES,
                'with the disconnection off a join goes on whatever the other server answers',
                (context, modes) => self.runJoinAnswersTest(context, modes, false)
            );
            self.registerAnswersTests(
                [['proxy-502']],
                'a server change asks each other server only once',
                (context, modes) => self.runJoinAnswersTest(context, modes, true, true)
            );
        });
    }

}

TestOtherServersDisconnectDownAndRefusalAnswers.run();
