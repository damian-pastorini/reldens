/**
 *
 * Reldens - Test Double Login Sessions
 *
 * Tests the double login sessions: the old lobby, scene and chat sessions closed and removed, an older session of a
 * newer login ended as outdated, a login of the same user added meanwhile keeping only the newest login (ISSUE #529),
 * a failed end of the old session rejecting the login with the join error (ISSUE #534), and the session ended message
 * shown once on the old tab. The scene session end by session ID is tested in TestSceneSessionEnd.
 *
 */

const { BaseTest } = require('./base-test');
const { ActiveSessionsBuilder } = require('./fixtures/active-sessions-builder');
const { GameRoomsConnections } = require('../lib/game/client/game-rooms-connections');
const { SyncServerDriver } = require('../lib/sync/server/colyseus/sync-server-driver');
const { SyncClientDriver } = require('../lib/sync/client/colyseus/sync-client-driver');
const { GameConst } = require('../lib/game/constants');

class TestDoubleLoginSessions extends BaseTest
{

    constructor(config)
    {
        super(config);
        this.userModel = ActiveSessionsBuilder.createUserModel(1, 'root', 'ImRoot');
        this.consentedCode = SyncServerDriver.CloseCode.CONSENTED;
    }

    joinEveryRoom(setup, sessionPrefix)
    {
        ActiveSessionsBuilder.joinRoom(setup, setup.sceneRoom, sessionPrefix+'-scene', this.userModel);
        ActiveSessionsBuilder.joinRoom(setup, setup.chatRoom, sessionPrefix+'-chat', this.userModel);
        return ActiveSessionsBuilder.joinRoom(setup, setup.gameRoom, sessionPrefix+'-game', this.userModel);
    }

    prepareLobbyJoin(setup)
    {
        setup.otherRoomsDisconnections = [];
        setup.sentMessages = [];
        setup.gameRoom.events = {emit: async () => true};
        setup.gameRoom.roomsAvailability = false;
        setup.gameRoom.config = {
            getWithoutLogs: (path, defaultValue) => defaultValue,
            client: {},
            gameEngine: {},
            availableFeaturesList: []
        };
        Object.assign(setup.gameRoom.loginManager, {
            updateLastLogin: async () => true,
            isGuestUser: () => false,
            userDisconnection: {
                disconnectUserFromEveryRoom: async (userModel, avoidGameRoom, isServerChange, isOutdatedSession) => {
                    return setup.otherRoomsDisconnections.push([userModel.username, avoidGameRoom, isOutdatedSession]);
                }
            }
        });
        let newClient = ActiveSessionsBuilder.createClient(setup, 'new-game');
        newClient.send = (type, message) => setup.sentMessages.push(message);
        return newClient;
    }

    async testTheDoubleLoginClosesTheOldLobbySession()
    {
        await this.test('a double login ends the old tab rooms and closes its lobby session as consented', async () => {
            let setup = ActiveSessionsBuilder.createSetup();
            this.joinEveryRoom(setup, 'old');
            let newClient = this.prepareLobbyJoin(setup);
            await setup.gameRoom.onJoin(newClient, {}, this.userModel);
            this.assert.deepStrictEqual(setup.otherRoomsDisconnections, [['root', true, false]]);
            this.assert.deepStrictEqual(setup.closedSessions, [['old-game', this.consentedCode]]);
            this.assert.strictEqual(
                setup.gameRoom.activePlayerByUserName('root', ActiveSessionsBuilder.GAME_ROOM_ID, false).client,
                newClient
            );
            this.assert.deepStrictEqual(ActiveSessionsBuilder.fetchUserSessions(setup, 1), [
                'old-scene',
                'old-chat',
                'new-game'
            ]);
            this.assert.strictEqual(setup.sentMessages[0][GameConst.ACTION_KEY], GameConst.START_GAME);
        });
    }

    async testAnOlderSessionOfANewerLoginEndsAsOutdated()
    {
        await this.test('a join with a higher stored login count than the session kept here ends it as outdated, an equal count ends it saving (ISSUE #518)', async () => {
            let outdatedFlags = [];
            for(let joiningLoginCount of [4, 3]){
                let setup = ActiveSessionsBuilder.createSetup();
                let oldUserModel = Object.assign({}, this.userModel, {login_count: 3});
                ActiveSessionsBuilder.joinRoom(setup, setup.sceneRoom, 'old-scene', oldUserModel);
                ActiveSessionsBuilder.joinRoom(setup, setup.gameRoom, 'old-game', oldUserModel);
                let newClient = this.prepareLobbyJoin(setup);
                await setup.gameRoom.onJoin(newClient, {}, Object.assign({}, this.userModel, {login_count: joiningLoginCount}));
                outdatedFlags.push(setup.otherRoomsDisconnections);
            }
            this.assert.deepStrictEqual(outdatedFlags, [[['root', true, true]], [['root', true, false]]]);
        });
    }

    async testALoginOfTheSameUserJoinedMeanwhileKeepsOnlyTheNewest()
    {
        await this.test('a login of the same user added while the join waits for its count update keeps only the newest login (ISSUE #529)', async () => {
            let results = [];
            for(let meanwhileLoginCount of [6, 4]){
                let setup = ActiveSessionsBuilder.createSetup();
                let newClient = this.prepareLobbyJoin(setup);
                let joiningUser = Object.assign({}, this.userModel, {login_count: 4});
                setup.gameRoom.loginManager.updateLastLogin = async (userModel) => {
                    ActiveSessionsBuilder.joinRoom(setup, setup.gameRoom, 'meanwhile-game', Object.assign({}, this.userModel, {login_count: meanwhileLoginCount}));
                    userModel.login_count = 5;
                    return true;
                };
                let joinError = '';
                try {
                    await setup.gameRoom.onJoin(newClient, {}, joiningUser);
                } catch (error) {
                    joinError = error.message;
                }
                results.push([joinError, setup.otherRoomsDisconnections, ActiveSessionsBuilder.fetchUserSessions(setup, 1)]);
            }
            this.assert.deepStrictEqual(results, [
                [GameConst.JOIN_GAME_ERROR_MESSAGE, [], ['meanwhile-game']],
                ['', [['root', true, true]], ['new-game']]
            ]);
        });
    }

    async testAFailedEndOfTheOldSessionRejectsTheLoginWithoutItsError()
    {
        await this.test('a login whose old session end throws or answers false is rejected with the join error and keeps the old session (ISSUE #534)', async () => {
            let results = [];
            for(let endResult of ['throw', false]){
                let setup = ActiveSessionsBuilder.createSetup();
                this.joinEveryRoom(setup, 'old');
                let newClient = this.prepareLobbyJoin(setup);
                setup.gameRoom.loginManager.userDisconnection.disconnectUserFromEveryRoom = async () => {
                    return 'throw' === endResult ? Promise.reject(new Error('Internal storage error.')) : endResult;
                };
                await this.assert.rejects(setup.gameRoom.onJoin(newClient, {}, this.userModel), {message: GameConst.JOIN_GAME_ERROR_MESSAGE});
                results.push([setup.closedSessions, ActiveSessionsBuilder.fetchUserSessions(setup, 1)]);
            }
            let keptSessions = [[], ['old-scene', 'old-chat', 'old-game']];
            this.assert.deepStrictEqual(results, [keptSessions, keptSessions]);
        });
    }

    async testTheFirstLoginClosesNoSession()
    {
        await this.test('a first login closes no session and disconnects no other room', async () => {
            let setup = ActiveSessionsBuilder.createSetup();
            let newClient = this.prepareLobbyJoin(setup);
            await setup.gameRoom.onJoin(newClient, {}, this.userModel);
            this.assert.deepStrictEqual(setup.otherRoomsDisconnections, []);
            this.assert.deepStrictEqual(setup.closedSessions, []);
            this.assert.deepStrictEqual(ActiveSessionsBuilder.fetchUserSessions(setup, 1), ['new-game']);
        });
    }

    async testTheOldTabLobbyLeaveKeepsTheNewTabSessions()
    {
        await this.test('the old tab lobby leave removes only its session and keeps the new tab sessions', async () => {
            let setup = ActiveSessionsBuilder.createSetup();
            let oldGameClient = ActiveSessionsBuilder.joinRoom(setup, setup.gameRoom, 'old-game', this.userModel);
            let newGameClient = this.joinEveryRoom(setup, 'new');
            await setup.gameRoom.onLeave(oldGameClient);
            this.assert.deepStrictEqual(
                ActiveSessionsBuilder.fetchUserSessions(setup, 1),
                ['new-scene', 'new-chat', 'new-game']
            );
            this.assert.strictEqual(
                setup.gameRoom.activePlayerByUserName('root', ActiveSessionsBuilder.GAME_ROOM_ID, false).client,
                newGameClient
            );
        });
    }

    async testASceneLeaveRemovesOnlyItsOwnSession()
    {
        await this.test('a scene leave removes only its session, the lobby and chat leaves remove theirs', async () => {
            let setup = ActiveSessionsBuilder.createSetup();
            setup.chatRoom.config = {getWithoutLogs: (path, defaultValue) => defaultValue};
            this.joinEveryRoom(setup, 'tab');
            let sceneClient = setup.sceneRoom.activePlayerBySessionId('tab-scene', 'scene-room').client;
            setup.sceneRoom.removeActivePlayer({sessionId: 'tab-scene', userId: 1}, sceneClient);
            this.assert.deepStrictEqual(ActiveSessionsBuilder.fetchUserSessions(setup, 1), ['tab-chat', 'tab-game']);
            await setup.gameRoom.onLeave(setup.gameRoom.activePlayerBySessionId('tab-game', 'game-room', false).client);
            await setup.chatRoom.onLeave(setup.chatRoom.activePlayerBySessionId('tab-chat', 'chat-room').client, true);
            this.assert.deepStrictEqual(ActiveSessionsBuilder.fetchUserSessions(setup, 1), []);
        });
    }

    createClientGameManager(gameOver)
    {
        let gameManager = {gameOver, alerts: [], services: {translator: {t: (snippetKey) => 'translated:'+snippetKey}}};
        gameManager.gameDom = {alertReload: (message) => gameManager.alerts.push(message)};
        return gameManager;
    }

    async testTheClosedOldLobbyShowsTheSessionEnded()
    {
        await this.test('the old lobby closed by the double login shows the session ended message once', async () => {
            let gameManager = this.createClientGameManager(false);
            let roomsConnections = new GameRoomsConnections(gameManager);
            let consentedCode = SyncClientDriver.CloseCode.CONSENTED;
            this.assert.strictEqual(roomsConnections.endSessionOnGameRoomLeave(consentedCode), true);
            this.assert.deepStrictEqual(gameManager.alerts, ['translated:game.errors.sessionEnded']);
            this.assert.strictEqual(gameManager.gameOver, true);
            this.assert.strictEqual(roomsConnections.endSessionOnGameRoomLeave(consentedCode), false);
            this.assert.strictEqual(gameManager.alerts.length, 1);
        });
    }

    async testTheGameOverTabIsNotAlertedByTheLobbyClose()
    {
        await this.test('a tab already showing the game over message is not alerted by the lobby close', async () => {
            let gameManager = this.createClientGameManager(true);
            this.assert.strictEqual(
                new GameRoomsConnections(gameManager).endSessionOnGameRoomLeave(SyncClientDriver.CloseCode.CONSENTED),
                false
            );
            this.assert.deepStrictEqual(gameManager.alerts, []);
        });
    }

    async testOtherLobbyClosesShowNothing()
    {
        await this.test('a lobby close that is not consented shows nothing and keeps the game running', async () => {
            let closeCodes = SyncClientDriver.CloseCode;
            for(let code of [closeCodes.NORMAL_CLOSURE, closeCodes.ABNORMAL_CLOSURE, closeCodes.SERVER_SHUTDOWN]){
                let gameManager = this.createClientGameManager(false);
                this.assert.strictEqual(new GameRoomsConnections(gameManager).endSessionOnGameRoomLeave(code), false);
                this.assert.deepStrictEqual(gameManager.alerts, []);
                this.assert.strictEqual(gameManager.gameOver, false);
            }
        });
    }

}

module.exports.TestDoubleLoginSessions = TestDoubleLoginSessions;
