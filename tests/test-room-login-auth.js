/**
 *
 * Reldens - Test Room Login Auth
 *
 */

const { BaseTest } = require('./base-test');
const { RoomLogin } = require('../lib/rooms/server/login');
const { GameLogin } = require('../lib/game/server/game-login');
const { RoomsConst } = require('../lib/rooms/constants');
const { GameConst } = require('../lib/game/constants');
const { LoginAttempts } = require('../lib/game/server/memory/login-attempts');
const { sc } = require('@reldens/utils');

class TestRoomLoginAuth extends BaseTest
{

    constructor(config)
    {
        super(config);
        this.activeUserModel = {id: 1, username: 'victim', email: 'victim@reldens.com', related_players: []};
        this.request = {headers: {}};
        this.guestRoleId = 3;
    }

    createRoomLogin(loginResult, processedRequests)
    {
        let roomLogin = Object.create(RoomLogin.prototype, {
            roomName: {value: 'test-room'},
            roomId: {value: 'test-room-id'}
        });
        roomLogin.roomType = RoomsConst.ROOM_TYPE_SCENE;
        roomLogin.roomsLoginWindowMs = 60000;
        roomLogin.roomsLoginMaxJoins = 2;
        roomLogin.emittedEvents = [];
        roomLogin.events = {emitSync: async () => true, emit: async (eventName) => roomLogin.emittedEvents.push(eventName)};
        roomLogin.loginManager = {
            gameLogin: {
                processUserRequest: async (options) => {
                    processedRequests.push(options);
                    return loginResult;
                }
            },
            loginAttempts: new LoginAttempts({}),
            isGuestUser: (userModel) => this.guestRoleId === sc.get(userModel, 'role_id', 0),
            activePlayers: {
                fetchByRoomAndUserName: () => ({userModel: this.activeUserModel}),
                fetchByUserNameInAnyRoom: () => sc.get(loginResult, 'isActiveHere', false)
            },
            userDisconnection: {
                broadcastDisconnectionMessage: async (userModel, isServerChange) => {
                    sc.get(loginResult, 'broadcasts', []).push(isServerChange);
                    return sc.get(loginResult, 'disconnectAnswer', {isSuccess: true, wasLogged: false});
                }
            }
        };
        return roomLogin;
    }

    async testOnlyAServerChangeConfirmedByTheLeftServerContinuesTheLogin()
    {
        await this.test('only a server change (any truthy scene change flag) whose left server answers the user was logged there continues the login', async () => {
            let continuedLogins = [];
            let joinCases = [
                {isSceneChange: true, wasLogged: true},
                {isSceneChange: true, wasLogged: false},
                {isSceneChange: false, wasLogged: true},
                {isSceneChange: 'true', wasLogged: true}
            ];
            for(let joinCase of joinCases){
                let loadedUser = {id: 1, username: 'victim', email: 'victim@reldens.com', related_players: []};
                let disconnectAnswer = {isSuccess: true, wasLogged: joinCase.wasLogged};
                let roomLogin = this.createRoomLogin({user: loadedUser, disconnectAnswer}, []);
                let joinOptions = {username: 'victim', password: 'valid', isSceneChange: joinCase.isSceneChange};
                continuedLogins.push((await roomLogin.onAuth({}, joinOptions, this.request)).isLoginContinued);
            }
            let stringFlagContinuesLogin = true;
            this.assert.deepStrictEqual(continuedLogins, [true, false, false, stringFlagContinuesLogin]);
        });
    }

    async testAGuestSceneChangeNeedsAnActiveSessionHereOrOnTheLeftServer()
    {
        await this.test('a guest scene change join (any truthy scene change flag) is accepted only when active here or confirmed by the server it left', async () => {
            let joinCases = [
                {role_id: this.guestRoleId, isSceneChange: true, wasLogged: true, isActiveHere: false},
                {role_id: this.guestRoleId, isSceneChange: true, wasLogged: false, isActiveHere: false},
                {role_id: this.guestRoleId, isSceneChange: true, wasLogged: false, isActiveHere: true},
                {role_id: this.guestRoleId, isSceneChange: false, wasLogged: false, isActiveHere: false},
                {role_id: this.guestRoleId, isSceneChange: 'true', wasLogged: false, isActiveHere: false},
                {role_id: 1, isSceneChange: true, wasLogged: false, isActiveHere: false}
            ];
            let joinResults = [];
            for(let joinCase of joinCases){
                let loadedUser = {id: 7, username: 'guest-7', role_id: joinCase.role_id, related_players: []};
                let disconnectAnswer = {isSuccess: true, wasLogged: joinCase.wasLogged};
                let roomLogin = this.createRoomLogin({user: loadedUser, disconnectAnswer, isActiveHere: joinCase.isActiveHere}, []);
                let joinOptions = {username: 'guest-7', password: 'generated', isSceneChange: joinCase.isSceneChange};
                joinResults.push(await roomLogin.onAuth({}, joinOptions, this.request).then(() => true).catch(() => false));
            }
            let stringFlagUnconfirmedJoin = false;
            this.assert.deepStrictEqual(joinResults, [true, false, true, true, stringFlagUnconfirmedJoin, true]);
        });
    }

    async testTheGuestGameLoginAcceptsOnlyAnActiveGuestOrASceneChange()
    {
        await this.test('the guest login check accepts (with a truthy value) a guest active in the game room or joining on a scene change', async () => {
            let gameLogin = Object.create(GameLogin.prototype);
            gameLogin.config = {server: {players: {guestUser: {roleId: this.guestRoleId}}}};
            let guestUser = {username: 'guest-7', role_id: this.guestRoleId};
            let checks = [];
            for(let isActive of [false, true]){
                gameLogin.activePlayers = {gameRoomInstanceId: 'game-room', fetchByRoomAndUserName: () => isActive};
                checks.push(gameLogin.isValidGuestLogin({isGuest: true}, guestUser));
                checks.push(gameLogin.isValidGuestLogin({isGuest: true, isSceneChange: true}, guestUser));
                checks.push(gameLogin.isValidGuestLogin({isGuest: true, isSceneChange: 'true'}, guestUser));
            }
            let stringSceneChangeFlag = 'true';
            this.assert.deepStrictEqual(checks, [false, true, stringSceneChangeFlag, true, true, stringSceneChangeFlag]);
        });
    }

    async testAServerChangeJoinOfAUserActiveHereAsksNoOtherServer()
    {
        await this.test('a server change join of a user active here asks no other server, its first join and a new login do (ISSUE #511)', async () => {
            let askedServers = [];
            for(let [isSceneChange, isActiveHere] of [[true, true], [true, false], [false, true], [false, false]]){
                let broadcasts = [];
                let loadedUser = {id: 1, username: 'victim', email: 'victim@reldens.com', related_players: []};
                let roomLogin = this.createRoomLogin({user: loadedUser, isActiveHere, broadcasts}, []);
                let authUser = await roomLogin.onAuth({}, {username: 'victim', password: 'valid', isSceneChange}, this.request);
                askedServers.push([broadcasts, authUser.isLoginContinued]);
            }
            this.assert.deepStrictEqual(askedServers, [[[], true], [[true], false], [[false], false], [[false], false]]);
        });
    }

    async testASceneChangeJoinKeepsTheLoginCountOfTheSessionHere()
    {
        await this.test('a scene change join of a user active here keeps the login count of the session here, not a raised stored one (ISSUE #520)', async () => {
            let loadedUser = {id: 1, username: 'victim', email: 'victim@reldens.com', related_players: [], login_count: 4};
            let roomLogin = this.createRoomLogin({user: loadedUser, isActiveHere: true}, []);
            roomLogin.loginManager.activePlayers.fetchByUserNameInAnyRoom = () => ({userModel: {login_count: 3}});
            let authUser = await roomLogin.onAuth({}, {username: 'victim', password: 'valid', isSceneChange: true}, this.request);
            this.assert.deepStrictEqual([authUser.login_count, authUser.isLoginContinued], [3, true]);
        });
    }

    async testTheJoinIsRejectedWhenTheOtherServerDoesNotDisconnect()
    {
        await this.test('the join is rejected when another server does not confirm the disconnection', async () => {
            let disconnectAnswer = {isSuccess: false, wasLogged: false};
            let roomLogin = this.createRoomLogin({user: this.activeUserModel, disconnectAnswer}, []);
            await this.assert.rejects(roomLogin.onAuth({}, {username: 'victim', password: 'valid'}, this.request));
        });
    }

    async joinSceneRepeatedly(roomLogin, joinsData)
    {
        let joinResults = [];
        for(let joinData of joinsData){
            joinResults.push(await roomLogin.onAuth(
                {},
                {username: joinData.username, password: 'valid'},
                {ip: joinData.address, headers: {}}
            ).then(() => true).catch(() => false));
        }
        return joinResults;
    }

    async testTheThirdSceneJoinWithTheSameUsernameIsLimited()
    {
        await this.test('the scene joins above the limit are rejected for fixed and rotating addresses', async () => {
            let loadedUser = {id: 1, username: 'victim', email: 'victim@reldens.com', related_players: []};
            let fixedAddressJoins = await this.joinSceneRepeatedly(this.createRoomLogin({user: loadedUser}, []), [
                {username: 'user-1', address: '10.0.0.1'},
                {username: 'user-2', address: '10.0.0.1'},
                {username: 'user-3', address: '10.0.0.1'}
            ]);
            let processedRequests = [];
            let rotatingAddressRoom = this.createRoomLogin({user: loadedUser}, processedRequests);
            let rotatingAddressJoins = await this.joinSceneRepeatedly(rotatingAddressRoom, [
                {username: 'victim', address: '10.0.1.1'},
                {username: 'victim', address: '10.0.1.2'},
                {username: 'victim', address: '10.0.1.3'}
            ]);
            this.assert.deepStrictEqual(fixedAddressJoins, [true, true, false]);
            this.assert.deepStrictEqual(rotatingAddressJoins, [true, true, false]);
            this.assert.strictEqual(processedRequests.length, 2);
        });
    }

    async testTheActiveUserIsRejectedWithoutValidPassword()
    {
        await this.test('an active username is rejected when the credentials are not valid', async () => {
            let processedRequests = [];
            let roomLogin = this.createRoomLogin({error: 'Login, invalid user data.'}, processedRequests);
            await this.assert.rejects(roomLogin.onAuth({}, {username: 'victim'}, this.request));
            this.assert.strictEqual(processedRequests.length, 1);
        });
    }

    async testTheAuthenticatedUserIsTheFreshlyLoadedUser()
    {
        await this.test('the authenticated user is the one loaded by the credentials validation', async () => {
            let loadedUser = {id: 1, username: 'victim', email: 'victim@reldens.com', related_players: []};
            let roomLogin = this.createRoomLogin({user: loadedUser}, []);
            let authResult = await roomLogin.onAuth({}, {username: 'victim', password: 'valid'}, this.request);
            this.assert.strictEqual(authResult, loadedUser);
        });
    }

    isValidOrigin(allowRequestsWithoutOrigin, requestHeaders)
    {
        let roomLogin = Object.create(RoomLogin.prototype);
        roomLogin.validateRoomsOriginRequest = true;
        roomLogin.allowRequestsWithoutOrigin = allowRequestsWithoutOrigin;
        roomLogin.allowedOrigins = ['http://localhost:8080'];
        return roomLogin.isValidOriginRequest({headers: requestHeaders});
    }

    async testTheAllowedOriginWithATrailingSlashIsAccepted()
    {
        await this.test('an allowed origin sent with a trailing slash passes the rooms origin validation', async () => {
            let requestHeaders = {get: (headerName) => 'origin' === headerName ? 'http://localhost:8080/' : null};
            this.assert.strictEqual(this.isValidOrigin(false, requestHeaders), true);
        });
    }

    async testTheForeignOriginIsRejected()
    {
        await this.test('an origin that is not in the allowed origins is rejected', async () => {
            let requestHeaders = {get: (headerName) => 'origin' === headerName ? 'http://attacker.test' : null};
            this.assert.strictEqual(this.isValidOrigin(true, requestHeaders), false);
        });
    }

    async testTheRequestWithoutOriginFollowsTheConfiguration()
    {
        await this.test('a request without origin follows the requests without origin configuration', async () => {
            let requestHeaders = {get: () => null};
            this.assert.strictEqual(this.isValidOrigin(true, requestHeaders), true);
            this.assert.strictEqual(this.isValidOrigin(false, requestHeaders), false);
        });
    }

    async testTheHeadersWithoutTheGetMethodAreHandledWithoutOrigin()
    {
        await this.test('headers without the get method are handled as a request without origin', async () => {
            let requestHeaders = {origin: 'http://localhost:8080'};
            this.assert.strictEqual(this.isValidOrigin(true, requestHeaders), true);
            this.assert.strictEqual(this.isValidOrigin(false, requestHeaders), false);
        });
    }

    async testTheGameLoginIsRejectedWhileTheServerIsOverloaded()
    {
        await this.test('the game login is rejected without loading the user while the server is overloaded', async () => {
            let processedRequests = [];
            let roomLogin = this.createRoomLogin({user: this.activeUserModel}, processedRequests);
            roomLogin.roomType = RoomsConst.ROOM_TYPE_GAME;
            roomLogin.serverHealthMonitor = {isBlocking: true};
            await this.assert.rejects(
                roomLogin.onAuth({}, {username: 'victim', password: 'valid'}, this.request),
                {message: GameConst.SERVER_BUSY_MESSAGE}
            );
            this.assert.strictEqual(processedRequests.length, 0);
        });
    }

    createBlockingSceneRoom(userSessionRoomType)
    {
        let roomLogin = this.createRoomLogin({user: this.activeUserModel}, []);
        roomLogin.serverHealthMonitor = {isBlocking: true};
        roomLogin.loginManager.activePlayers.playersSessionsByUserId = {
            [this.activeUserModel.id]: {'session-in-this-server': 'room-in-this-server'}
        };
        roomLogin.loginManager.roomsManager = {
            createdInstances: {'room-in-this-server': {roomType: userSessionRoomType}}
        };
        return roomLogin;
    }

    async testTheSceneJoinIsAcceptedWhileTheServerIsOverloaded()
    {
        await this.test('a scene join of a player moving between the rooms of this server is accepted while blocking', async () => {
            let roomLogin = this.createBlockingSceneRoom(RoomsConst.ROOM_TYPE_SCENE);
            let authResult = await roomLogin.onAuth({}, {username: 'victim', password: 'valid'}, this.request);
            this.assert.strictEqual(authResult, this.activeUserModel);
        });
    }

    async testTheSceneJoinOfAnArrivingPlayerIsRejectedWhileBlocking()
    {
        await this.test('a scene join of a player arriving from another server is rejected while blocking', async () => {
            let roomLogin = this.createBlockingSceneRoom(RoomsConst.ROOM_TYPE_GAME);
            await this.assert.rejects(
                roomLogin.onAuth({}, {username: 'victim', password: 'valid'}, this.request),
                {message: GameConst.SERVER_BUSY_MESSAGE}
            );
            this.assert.deepStrictEqual(roomLogin.emittedEvents, ['reldens.sceneArrivalRejected']);
        });
    }

    async testAServerChangeGameRoomJoinIsCheckedAsAnArrivalWhileBlocking()
    {
        await this.test('a server change game room join while blocking is rejected as an arrival (ISSUE #523) and accepted for a player of a scene here', async () => {
            let results = [];
            for(let userSessionRoomType of [RoomsConst.ROOM_TYPE_GAME, RoomsConst.ROOM_TYPE_SCENE]){
                let roomLogin = this.createBlockingSceneRoom(userSessionRoomType);
                roomLogin.roomType = RoomsConst.ROOM_TYPE_GAME;
                let joinOptions = {username: 'victim', password: 'valid', isSceneChange: true};
                let authError = '';
                try {
                    await roomLogin.onAuth({}, joinOptions, this.request);
                } catch (error) {
                    authError = error.message;
                }
                results.push([authError, roomLogin.emittedEvents]);
            }
            this.assert.deepStrictEqual(results, [
                [GameConst.SERVER_BUSY_MESSAGE, ['reldens.sceneArrivalRejected']],
                ['', []]
            ]);
        });
    }

    async testTheUncaughtExceptionIsNotRethrown()
    {
        await this.test('an uncaught room exception is logged and not rethrown', async () => {
            let roomLogin = this.createRoomLogin({error: 'unused'}, []);
            this.assert.doesNotThrow(() => roomLogin.onUncaughtException(new Error('Malformed message.'), 'onMessage'));
        });
    }

}

module.exports.TestRoomLoginAuth = TestRoomLoginAuth;
