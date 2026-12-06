/**
 *
 * Reldens - Test Login Manager Disconnect
 *
 * Tests the disconnect messages a server receives: the message must be signed for the username, the action and this
 * server, it is accepted once, a check only message answers the logged user without disconnecting it, a signed message
 * of this same server instance is answered with no disconnection, and a failed disconnection answers a failed result
 * (an error a failed route answer). The periodic stale sessions check ends the sessions of an account whose stored
 * login count is higher than the newest one of its sessions here (it logged in again on another server), only with
 * the disconnection on and other servers, and a storage error ends nothing; the interval set before the server listens
 * runs it every STALE_SESSIONS_CHECK_MS, logs a failed check once and checks again on the next tick (captured with
 * ScheduledTimeouts, never a real wait); a login keeps the stored login count in
 * its session user. The messages sent to the other servers are tested in TestUserDisconnectionBroadcast.
 *
 */

const { BaseTest } = require('./base-test');
const { UserDisconnectionBuilder } = require('./fixtures/user-disconnection-builder');
const { JsonResponseRecorder } = require('./fixtures/json-response-recorder');
const { ScheduledTimeouts } = require('./fixtures/scheduled-timeouts');
const { LoggerOutputCapture } = require('./fixtures/logger-output-capture');
const { ActivePlayers } = require('../lib/game/server/memory/active-players');
const { GameConst } = require('../lib/game/constants');
const { Logger } = require('@reldens/utils');

class TestLoginManagerDisconnect extends BaseTest
{

    constructor(config)
    {
        super(config);
        this.victimUserModel = {username: 'victim'};
        this.rejected = {isSuccess: false};
    }

    async testTheUserIsNotDisconnectedWithoutAValidSignature()
    {
        await this.test('the user is not disconnected without token, for another username, action or with a status token', async () => {
            let disconnectedUsers = [];
            let userDisconnection = UserDisconnectionBuilder.createForServer(this.victimUserModel, disconnectedUsers);
            let attackerBody = UserDisconnectionBuilder.createRequestBody(userDisconnection, 'attacker');
            let statusToken = userDisconnection.expiringHmacToken.generate(
                [GameConst.HEALTH.STATUS_TOKEN_VALUE, attackerBody.nonce],
                Date.now()+GameConst.SIGNED_TOKENS.SERVER_STATUS_EXPIRATION
            );
            let invalidBodies = [
                {targetId: 'victim', action: GameConst.DISCONNECTION.DISCONNECT},
                Object.assign({}, attackerBody, {targetId: 'victim'}),
                Object.assign({}, attackerBody, {action: GameConst.DISCONNECTION.SERVER_CHANGE}),
                Object.assign({}, attackerBody, {targetId: GameConst.HEALTH.STATUS_TOKEN_VALUE, token: statusToken})
            ];
            let results = [];
            for(let body of invalidBodies){
                results.push(await userDisconnection.receiveRequest({body}));
            }
            this.assert.deepStrictEqual(
                [results, disconnectedUsers],
                [new Array(invalidBodies.length).fill(this.rejected), []]
            );
        });
    }

    async testACheckOnlyRequestAnswersTheLoggedUserWithoutDisconnecting()
    {
        await this.test('a check only message is accepted once, answers the logged user and never disconnects it', async () => {
            let disconnectedUsers = [];
            let userDisconnection = UserDisconnectionBuilder.createForServer(this.victimUserModel, disconnectedUsers);
            let body = UserDisconnectionBuilder.createRequestBody(
                userDisconnection,
                'victim',
                GameConst.DISCONNECTION.CHECK_ONLY
            );
            let answers = [
                await userDisconnection.receiveRequest({body}),
                await userDisconnection.receiveRequest({body}),
                await userDisconnection.receiveRequest({
                    body: Object.assign({}, body, {action: GameConst.DISCONNECTION.DISCONNECT})
                })
            ];
            this.assert.deepStrictEqual(
                [answers, disconnectedUsers],
                [[{isSuccess: true, wasLogged: true}, this.rejected, this.rejected], []]
            );
        });
    }

    async testTheDisconnectRequestErrorAnswersAFailedResult()
    {
        await this.test('an error on the disconnect message answers a failed result instead of rejecting', async () => {
            let userDisconnection = UserDisconnectionBuilder.createForServer(this.victimUserModel, []);
            userDisconnection.disconnectUserFromEveryRoom = async () => Promise.reject({message: 'Storage.'});
            let responses = [];
            await userDisconnection.handleRouteRequest(
                {body: UserDisconnectionBuilder.createRequestBody(userDisconnection, 'victim')},
                new JsonResponseRecorder().create(responses)
            );
            this.assert.deepStrictEqual(responses, [500, this.rejected]);
        });
    }

    async testTheUserIsDisconnectedWithAValidMessageOnce()
    {
        await this.test('a valid message disconnects the user once, its replay is rejected and the expired used ones are dropped', async () => {
            let disconnectedUsers = [];
            let userDisconnection = UserDisconnectionBuilder.createForServer(this.victimUserModel, disconnectedUsers);
            userDisconnection.expiringHmacToken.usedTokens = {'1.expired-used-token': 1};
            let body = UserDisconnectionBuilder.createRequestBody(userDisconnection, 'victim');
            let results = [];
            for(let attempt of [1, 2]){
                results.push(await userDisconnection.receiveRequest({body: Object.assign({attempt}, body)}));
            }
            this.assert.deepStrictEqual(
                [results, disconnectedUsers, Object.keys(userDisconnection.expiringHmacToken.usedTokens)],
                [[{isSuccess: true, wasLogged: true}, this.rejected], ['victim'], [body.token]]
            );
        });
    }

    async testAUserOnlyInASceneRoomIsDisconnected()
    {
        await this.test('a user only in a scene room, with no game room session, is disconnected and an absent one is not', async () => {
            let results = [];
            let disconnectedUsers = [];
            let userDisconnection = UserDisconnectionBuilder.createForServer(this.victimUserModel, disconnectedUsers);
            let activePlayers = new ActivePlayers();
            activePlayers.gameRoomInstanceId = 'game-room';
            activePlayers.add({id: 7, username: 'victim', player: {id: 70, name: 'Victim'}}, {sessionId: 'town'}, {roomId: 'town-room'});
            userDisconnection.activePlayers = activePlayers;
            for(let username of ['victim', 'absent']){
                let body = UserDisconnectionBuilder.createRequestBody(userDisconnection, username);
                results.push(await userDisconnection.receiveRequest({body}));
            }
            this.assert.deepStrictEqual(
                [results, disconnectedUsers],
                [[{isSuccess: true, wasLogged: true}, {isSuccess: true, wasLogged: false}], ['victim']]
            );
        });
    }

    async testAFailedDisconnectionAnswersAFailedResult()
    {
        await this.test('a logged user without its user model or not disconnected from a room answers a failed result', async () => {
            let results = [];
            for(let activePlayer of [{userModel: false}, {userModel: this.victimUserModel}]){
                let userDisconnection = UserDisconnectionBuilder.createForServer(this.victimUserModel, []);
                userDisconnection.activePlayers = {fetchByUserNameInAnyRoom: () => activePlayer};
                userDisconnection.disconnectUserFromEveryRoom = async () => false;
                let body = UserDisconnectionBuilder.createRequestBody(userDisconnection, 'victim');
                results.push(await userDisconnection.receiveRequest({body}));
            }
            this.assert.deepStrictEqual(results, [{isSuccess: false, wasLogged: false}, {isSuccess: false, wasLogged: false}]);
        });
    }

    async testARequestOfThisSameServerIsAnsweredWithNoDisconnection()
    {
        await this.test('a disconnect message carrying this server instance ID is answered with no disconnection, also signed for a host alias (ISSUE #500)', async () => {
            let disconnectedUsers = [];
            let userDisconnection = UserDisconnectionBuilder.createForServer(this.victimUserModel, disconnectedUsers);
            let ownInstanceId = userDisconnection.serverInstanceId;
            let aliasUrl = 'http://127.0.0.1:8080';
            let disconnectAction = GameConst.DISCONNECTION.DISCONNECT;
            let bodies = [
                UserDisconnectionBuilder.createRequestBody(userDisconnection, 'victim', disconnectAction, ownInstanceId),
                userDisconnection.createRequestBody(aliasUrl, disconnectAction, 'victim', {senderInstanceId: ownInstanceId}),
                userDisconnection.createRequestBody(aliasUrl, disconnectAction, 'victim', {senderInstanceId: 'another'}),
                UserDisconnectionBuilder.createRequestBody(userDisconnection, 'victim', disconnectAction, '')
            ];
            let results = [];
            for(let body of bodies){
                results.push(await userDisconnection.receiveRequest({body}));
            }
            let otherInstanceId = UserDisconnectionBuilder.createForServer(this.victimUserModel, []).serverInstanceId;
            this.assert.deepStrictEqual(
                [results, disconnectedUsers, /^[\w-]{16,}$/.test(ownInstanceId), ownInstanceId === otherInstanceId],
                [
                    [
                        {isSuccess: true, wasLogged: false},
                        {isSuccess: true, wasLogged: false},
                        this.rejected,
                        {isSuccess: true, wasLogged: true}
                    ],
                    ['victim'],
                    true,
                    false
                ]
            );
        });
    }

    createStaleSessionsCheck(disconnectUsersOnServerChange, roomsServers, storedLoginCount, loadedFilters, isLoginDuringLoad)
    {
        let disconnectedUsers = [];
        let userDisconnection = UserDisconnectionBuilder.createForServer(this.victimUserModel, [], roomsServers);
        userDisconnection.disconnectUsersOnServerChange = disconnectUsersOnServerChange;
        userDisconnection.activePlayers = new ActivePlayers();
        userDisconnection.activePlayers.add({id: 7, username: 'victim', login_count: 3}, {sessionId: 's1'}, {roomId: 'room-1'});
        userDisconnection.activePlayers.add({id: 7, username: 'victim', login_count: 2}, {sessionId: 's2'}, {roomId: 'room-2'});
        userDisconnection.disconnectUserFromEveryRoom = async (userModel, avoidGameRoom, isServerChange, isOutdatedSession) => {
            return 0 < disconnectedUsers.push([userModel.username, isOutdatedSession]);
        };
        userDisconnection.usersManager = {
            usersRepository: this.createStoredUsers(userDisconnection, storedLoginCount, loadedFilters, isLoginDuringLoad)
        };
        return {userDisconnection, disconnectedUsers};
    }

    createStoredUsers(userDisconnection, storedLoginCount, loadedFilters, isLoginDuringLoad)
    {
        let usersRepository = {load: false};
        usersRepository.load = async (filters) => {
            loadedFilters.push(filters);
            if(isLoginDuringLoad){
                userDisconnection.activePlayers.add({id: 7, username: 'victim', login_count: 4}, {sessionId: 's3'}, {roomId: 'room-1'});
            }
            return 'error' === storedLoginCount ? Promise.reject(new Error('Storage.')) : [{id: 7, login_count: storedLoginCount}];
        };
        return usersRepository;
    }

    async testAStaleSessionEndsOnlyWhenItsAccountLoggedInAgainElsewhere()
    {
        await this.test('a session ends without saving when its account logged in again elsewhere, never with the disconnection off, without other servers, on a storage error or for a login here during the load', async () => {
            let otherServers = {town: 'http://server-a:8080'};
            let results = [];
            for(let [disconnectUsersOnServerChange, roomsServers, storedLoginCount, isLoginDuringLoad] of [
                [true, otherServers, 4, false],
                [true, otherServers, 3, false],
                [false, otherServers, 4, false],
                [true, {}, 4, false],
                [true, otherServers, 'error', false],
                [true, otherServers, 4, true]
            ]){
                let loadedFilters = [];
                let check = this.createStaleSessionsCheck(
                    disconnectUsersOnServerChange,
                    roomsServers,
                    storedLoginCount,
                    loadedFilters,
                    isLoginDuringLoad
                );
                results.push([await check.userDisconnection.closeStaleSessions(), check.disconnectedUsers, loadedFilters]);
            }
            let usersFilter = [{id: {operator: 'IN', value: [7]}}];
            this.assert.deepStrictEqual(results, [
                [['victim'], [['victim', true]], usersFilter],
                [[], [], usersFilter],
                [[], [], []],
                [[], [], []],
                [[], [], usersFilter],
                [[], [], usersFilter]
            ]);
        });
    }

    createTwoUsersStaleCheck(endResults, endedUsers)
    {
        let userDisconnection = UserDisconnectionBuilder.createForServer(this.victimUserModel, [], {town: 'http://server-a:8080'});
        userDisconnection.disconnectUsersOnServerChange = true;
        userDisconnection.activePlayers = new ActivePlayers();
        userDisconnection.activePlayers.add({id: 7, username: 'victim', login_count: 2}, {sessionId: 's1'}, {roomId: 'room-1'});
        userDisconnection.activePlayers.add({id: 8, username: 'other', login_count: 2}, {sessionId: 's2'}, {roomId: 'room-1'});
        userDisconnection.usersManager = {usersRepository: {load: async () => [{id: 7, login_count: 3}, {id: 8, login_count: 3}]}};
        userDisconnection.disconnectUserFromEveryRoom = async (userModel) => {
            endedUsers.push(userModel.username);
            return 'throw' === endResults[userModel.username]
                ? Promise.reject(new Error('Room.'))
                : endResults[userModel.username];
        };
        return userDisconnection;
    }

    async testAFailedSessionEndNeverSkipsTheNextUsers()
    {
        await this.test('a sessions check whose end of one user throws or answers false still ends the next users and reports only the ended ones (ISSUE #525)', async () => {
            let results = [];
            for(let endResults of [{victim: 'throw', other: true}, {victim: false, other: true}, {victim: true, other: 'throw'}]){
                let endedUsers = [];
                let userDisconnection = this.createTwoUsersStaleCheck(endResults, endedUsers);
                results.push([await userDisconnection.closeStaleSessions(), endedUsers]);
            }
            this.assert.deepStrictEqual(results, [
                [['other'], ['victim', 'other']],
                [['other'], ['victim', 'other']],
                [['victim'], ['victim', 'other']]
            ]);
        });
    }

    async testAFailedStaleSessionsCheckIsLoggedAndTheNextOneRuns()
    {
        await this.test('the stale sessions interval logs a failed check once and its next tick checks again (ISSUE #566)', async () => {
            let listeners = {};
            let loginManager = UserDisconnectionBuilder.createLoginManager(listeners);
            let app = {post: () => true, get: () => true, use: () => true};
            let appServerFactory = {rateLimitConfigurer: {createHomeLimiter: () => () => true, createLimiter: () => () => true}};
            let scheduledTimeouts = new ScheduledTimeouts();
            await scheduledTimeouts.capture(
                async () => await listeners['reldens.serverBeforeListen']({serverManager: {app, appServerFactory}})
            );
            let runChecks = 0;
            loginManager.userDisconnection.closeStaleSessions = async () => {
                runChecks++;
                return 1 === runChecks ? Promise.reject(new Error('Stale check storage.')) : ['victim'];
            };
            let [staleSessionsInterval] = scheduledTimeouts.scheduledIntervals;
            let loggedErrors = await LoggerOutputCapture.capture(Logger.logLevels.error, async () => {
                await staleSessionsInterval.intervalCallback();
                await staleSessionsInterval.intervalCallback();
            });
            this.assert.deepStrictEqual(
                [
                    scheduledTimeouts.scheduledIntervals.length,
                    staleSessionsInterval.delayMs,
                    runChecks,
                    loggedErrors.split('Stale sessions check error.').length - 1,
                    loggedErrors.includes('Stale check storage.')
                ],
                [1, GameConst.DISCONNECTION.STALE_SESSIONS_CHECK_MS, 2, 1, true]
            );
        });
    }

    async testALoginKeepsItsNewLoginCountInTheSession()
    {
        await this.test('a login keeps the stored login count in its session user, a failed update keeps the previous one', async () => {
            let loginManager = UserDisconnectionBuilder.createLoginManager({});
            let loginCounts = [];
            for(let updatedUser of [{login_count: 5}, false]){
                let userModel = {id: 7, login_count: 4};
                loginManager.usersManager = {updateUserLastLogin: async () => updatedUser};
                await loginManager.updateLastLogin(userModel);
                loginCounts.push(userModel.login_count);
            }
            this.assert.deepStrictEqual(loginCounts, [5, 4]);
        });
    }

}

module.exports.TestLoginManagerDisconnect = TestLoginManagerDisconnect;
