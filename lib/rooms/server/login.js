/**
 *
 * Reldens - RoomLogin
 *
 * Base authenticated room that handles login, authentication, and user validation. With
 * server/rooms/validateRoomOnServer on, a room stored with a server URL is created only on the server whose baseUrl or
 * publicUrl is that address (compared by ServerUrlMatcher, so a trailing slash or the ws scheme do not matter). Every
 * login asks the other servers to disconnect the user; a join sent by a client already logged in the game room of its
 * login server (isSceneChange: its feature rooms and first scene after the game room join, every scene change and the
 * game and feature rooms of the other servers it joins on the way) asks it as a server change, so the other servers end the user rooms there without ending the
 * client session; only the first of those joins on a server asks, a server change join of a user already active in a
 * room of this server asks nothing and continues the login (its first join here already asked, or its login here
 * counted it, so it never counts a new login) keeping the login count of the session here, so an outdated session
 * that changes scene still has its older count and the sessions check ends it, so a server change sends
 * one request to each other server and a scene change on this server none. A guest scene change join is accepted only when the guest is active on this server or another server
 * confirms the guest was logged there (a guest arriving from another server), so an ended guest session never logs in
 * again.
 *
 */

const { SyncServerDriver } = require('../../sync/server/colyseus/sync-server-driver');
const { Room } = SyncServerDriver;
const { RoomsConst } = require('../constants');
const { GameConst } = require('../../game/constants');
const { ServerUrlMatcher } = require('../../game/server-url-matcher');
const { ErrorManager, Logger, sc } = require('@reldens/utils');

/**
 * @typedef {import('@colyseus/core').Client} Client
 * @typedef {import('../../users/server/player').Player} Player
 * @typedef {import('@reldens/utils').EventsManager} EventsManager
 * @typedef {import('@reldens/storage').BaseDataServer} BaseDataServer
 * @typedef {import('../../game/server/config-manager').ConfigManager} ConfigManager
 * @typedef {import('../../game/server/login-manager').LoginManager} LoginManager
 * @typedef {import('../../features/server/manager').FeaturesManager} FeaturesManager
 * @typedef {import('../../game/server/health/server-health-monitor').ServerHealthMonitor} ServerHealthMonitor
 */
class RoomLogin extends Room
{

    /**
     * @param {Object} options
     */
    onCreate(options)
    {
        if(options.roomsManager.creatingInstances[this.roomName]){
            ErrorManager.error(RoomsConst.ERRORS.CREATING_ROOM_AWAIT);
        }
        if(!this.isValidRoomOnServer(options)){
            ErrorManager.error('Invalid server room: '+this.roomName+' ('+this.roomId+').');
        }
        options.roomsManager.creatingInstances[this.roomName] = true;
        /** @type {ServerHealthMonitor|boolean} */
        this.serverHealthMonitor = sc.get(options, 'serverHealthMonitor', false);
        /** @type {string} */
        this.roomType = RoomsConst.ROOM_TYPE_LOGIN;
        /** @type {EventsManager|boolean} */
        this.events = sc.get(options, 'events', false);
        if(!this.events){
            Logger.error('EventsManager undefined in RoomLogin.');
        }
        /** @type {BaseDataServer|boolean} */
        this.dataServer = sc.get(options, 'dataServer', false);
        /** @type {ConfigManager} */
        this.config = options.config;
        /** @type {LoginManager} */
        this.loginManager = options.loginManager;
        /** @type {FeaturesManager} */
        this.featuresManager = options.featuresManager;
        /** @type {boolean} */
        this.validateRoomData = false;
        /** @type {boolean} */
        this.validateRoomsOriginRequest = this.config.getWithoutLogs('server/rooms/validateRoomsOriginRequest', false);
        /** @type {boolean} */
        this.allowRequestsWithoutOrigin = this.config.getWithoutLogs('server/rooms/allowRequestsWithoutOrigin', true);
        /** @type {Array<string>} */
        this.allowedOrigins = this.fetchAllowedOrigins(options);
        /** @type {number} */
        this.gameLoginWindowMs = this.config.getWithoutLogs('server/security/gameLogin/windowMs', 60000);
        /** @type {number} */
        this.gameLoginMaxJoins = this.config.getWithoutLogs('server/security/gameLogin/maxJoins', 20);
        /** @type {number} */
        this.roomsLoginWindowMs = this.config.getWithoutLogs('server/security/roomsLogin/windowMs', 60000);
        /** @type {number} */
        this.roomsLoginMaxJoins = this.config.getWithoutLogs('server/security/roomsLogin/maxJoins', 60);
        /** @type {number} */
        this.maxMessagesPerSecond = this.config.getWithoutLogs(
            'server/rooms/maxMessagesPerSecond',
            RoomsConst.MAX_MESSAGES_PER_SECOND
        );
        this.events.emitSync('reldens.roomLoginOnCreate', {roomLogin: this, options});
        this.onMessage('*', this.handleReceivedMessage.bind(this));
        options.roomsManager.createdInstances[this.roomId] = this;
        options.roomsManager.instanceIdByName[this.roomName] = this.roomId;
    }

    /**
     * @param {Client} client
     * @param {Object} options
     * @param {Object} request
     * @returns {Promise<Object>}
     */
    async onAuth(client, options, request)
    {
        if(!options){
            Logger.warning('Auth missing options.');
            ErrorManager.error('Could not connect to the game.');
        }
        if(!this.isValidOriginRequest(request)){
            Logger.warning('Auth invalid origin request.');
            ErrorManager.error('Could not connect to the game.');
        }
        let requestAddress = String(sc.get(request, 'ip', ''));
        if(RoomsConst.ROOM_TYPE_GAME === this.roomType && !options.isSceneChange && this.isServerBlocking()){
            Logger.warning('Game login rejected, the server is overloaded.', {requestAddress});
            ErrorManager.error(GameConst.SERVER_BUSY_MESSAGE);
        }
        if(this.isJoinsLimitReached(requestAddress, String(sc.get(options, 'username', '')))){
            Logger.warning('Auth joins limit reached.', {requestAddress});
            ErrorManager.error(GameConst.INVALID_LOGIN_MESSAGE);
        }
        let loginResult = await this.loginManager.gameLogin.processUserRequest(options, requestAddress);
        if(sc.hasOwn(loginResult, 'error')){
            // @TODO - BETA - Improve login errors, use send message with type and here just return false.
            ErrorManager.error(loginResult.error);
        }
        if(this.isArrivalRejected(loginResult.user.id, options.isSceneChange)){
            Logger.warning('Arrival join rejected, the server is overloaded and the player arrives from another server.', {
                username: loginResult.user.username
            });
            await this.events.emit('reldens.sceneArrivalRejected', {roomLogin: this, userModel: loginResult.user});
            ErrorManager.error(GameConst.SERVER_BUSY_MESSAGE);
        }
        if(sc.hasOwn(options, 'selectedPlayer')){
            let playerModel = sc.fetchByProperty(loginResult.user.related_players, 'id', options.selectedPlayer);
            if(!playerModel){
                Logger.warning('Auth invalid selected player.', {username: loginResult.user.username});
                ErrorManager.error(GameConst.INVALID_LOGIN_MESSAGE);
            }
            loginResult.selectedPlayer = options.selectedPlayer;
            loginResult.user.player = playerModel;
        }
        let result = {confirm: true};
        await this.events.emitSync('reldens.roomLoginOnAuth', {
            roomLogin: this,
            result,
            loginResult,
            client,
            options,
            request
        });
        if(!result.confirm){
            Logger.warning('Connection denied on event result.');
            ErrorManager.error('Could not connect to the game.');
        }
        let userModel = await this.disconnectFromOtherServers(loginResult.user, options.isSceneChange);
        if(this.isUnconfirmedGuestArrival(userModel, options.isSceneChange)){
            Logger.warning('Guest scene change join with no confirmed session.', {username: userModel.username});
            ErrorManager.error(GameConst.INVALID_LOGIN_MESSAGE);
        }
        return userModel;
    }

    /**
     * @param {Object} userModel
     * @param {boolean} isSceneChange
     * @returns {boolean}
     */
    isUnconfirmedGuestArrival(userModel, isSceneChange)
    {
        return isSceneChange
            && this.loginManager.isGuestUser(userModel)
            && !userModel.isLoginContinued
            && !this.loginManager.activePlayers.fetchByUserNameInAnyRoom(userModel.username);
    }

    /**
     * @param {Object} options
     * @returns {boolean}
     */
    isValidRoomOnServer(options)
    {
        let roomServerUrl = sc.get(options.roomData, 'serverUrl', '');
        let serverSelfAddresses = options.loginManager.serverToServerMessengerProps.serverSelfAddresses;
        return !options.validateRoomOnServer
            || !roomServerUrl
            || 0 === serverSelfAddresses.length
            || -1 !== serverSelfAddresses.indexOf(ServerUrlMatcher.fetchServerAddress(roomServerUrl));
    }

    /**
     * @returns {boolean}
     */
    isServerBlocking()
    {
        if(!this.serverHealthMonitor){
            return false;
        }
        return this.serverHealthMonitor.isBlocking;
    }

    /**
     * @param {number} userId
     * @param {boolean} isSceneChange
     * @returns {boolean}
     */
    isArrivalRejected(userId, isSceneChange)
    {
        let isArrivalRoom = RoomsConst.ROOM_TYPE_SCENE === this.roomType
            || (RoomsConst.ROOM_TYPE_GAME === this.roomType && Boolean(isSceneChange));
        if(!isArrivalRoom || !this.isServerBlocking()){
            return false;
        }
        let userSessions = sc.get(this.loginManager.activePlayers.playersSessionsByUserId, userId, {});
        let createdInstances = this.loginManager.roomsManager.createdInstances;
        for(let sessionId of Object.keys(userSessions)){
            if(RoomsConst.ROOM_TYPE_SCENE === createdInstances[userSessions[sessionId]]?.roomType){
                return false;
            }
        }
        return true;
    }

    /**
     * @param {string} requestAddress
     * @param {string} username
     * @returns {boolean}
     */
    isJoinsLimitReached(requestAddress, username)
    {
        let isGameRoom = RoomsConst.ROOM_TYPE_GAME === this.roomType;
        let maxJoins = isGameRoom ? this.gameLoginMaxJoins : this.roomsLoginMaxJoins;
        if(0 >= maxJoins){
            return false;
        }
        let windowMs = isGameRoom ? this.gameLoginWindowMs : this.roomsLoginWindowMs;
        let now = Date.now();
        let loginAttempts = this.loginManager.loginAttempts;
        let roomKeyPart = this.roomType+':';
        let addressKeyPrefix = GameConst.LOGIN_ATTEMPTS_KEYS.JOINS+roomKeyPart;
        if(loginAttempts.isAddressLimitReached(addressKeyPrefix, requestAddress, maxJoins, now, windowMs)){
            return true;
        }
        if('' === username){
            return false;
        }
        return maxJoins < loginAttempts.registerHit(
            loginAttempts.identityKey(username, GameConst.LOGIN_ATTEMPTS_KEYS.JOINS_IDENTITY+roomKeyPart),
            now,
            windowMs
        );
    }

    /**
     * @param {Object} options
     * @returns {Array<string>}
     */
    fetchAllowedOrigins(options)
    {
        let allowedOrigins = [];
        let publicUrl = this.config.getWithoutLogs('server/publicUrl', '');
        if(publicUrl){
            allowedOrigins.push(publicUrl);
        }
        let baseUrl = this.config.getWithoutLogs('server/baseUrl', '');
        if(baseUrl){
            allowedOrigins.push(baseUrl);
        }
        let corsOrigin = String(this.config.getWithoutLogs('server/appServerConfig/corsOrigin', ''));
        if('' !== corsOrigin && '*' !== corsOrigin){
            allowedOrigins.push(...corsOrigin.split(','));
        }
        let roomServerUrl = options?.roomData?.serverUrl;
        if(roomServerUrl){
            allowedOrigins.push(roomServerUrl);
        }
        return allowedOrigins.map((allowedOrigin) => String(allowedOrigin).trim().replace(/\/$/, ''));
    }

    /**
     * @param {Object} request
     * @returns {string}
     */
    fetchRequestOrigin(request)
    {
        let requestHeaders = sc.get(request, 'headers', false);
        if(!sc.isFunction(requestHeaders?.get)){
            Logger.error('The auth request headers have no "get" method, the origin can not be read.', {
                headersType: typeof requestHeaders
            });
            return '';
        }
        let requestOrigin = requestHeaders.get('origin');
        if(!requestOrigin){
            return '';
        }
        return requestOrigin.replace(/\/$/, '');
    }

    /**
     * @param {Object} request
     * @returns {boolean}
     */
    isValidOriginRequest(request)
    {
        if(!this.validateRoomsOriginRequest){
            return true;
        }
        let requestOrigin = this.fetchRequestOrigin(request);
        if('' === requestOrigin){
            return this.allowRequestsWithoutOrigin;
        }
        return -1 !== this.allowedOrigins.indexOf(requestOrigin);
    }

    /**
     * @param {Object} userModel
     * @param {boolean} [isServerChange]
     * @returns {Promise<Object>}
     */
    async disconnectFromOtherServers(userModel, isServerChange = false)
    {
        let activePlayer = isServerChange && this.loginManager.activePlayers.fetchByUserNameInAnyRoom(userModel.username);
        if(activePlayer){
            userModel.login_count = sc.get(activePlayer.userModel, 'login_count', userModel.login_count);
            userModel.isLoginContinued = true;
            return userModel;
        }
        let disconnectResult = await this.loginManager.userDisconnection.broadcastDisconnectionMessage(
            userModel,
            isServerChange
        );
        if(!disconnectResult.isSuccess){
            Logger.warning('Disconnection error on activeUser.', {user: userModel.username}, disconnectResult);
            ErrorManager.error('Could not connect to the game.');
        }
        userModel.isLoginContinued = isServerChange && disconnectResult.wasLogged;
        return userModel;
    }

    /**
     * @param {string} userName
     * @param {string} roomId
     * @param {boolean} [withPlayer]
     * @returns {Object|boolean}
     */
    activePlayerByUserName(userName, roomId, withPlayer = true)
    {
        return this.loginManager.activePlayers.fetchByRoomAndUserName(userName, roomId, withPlayer);
    }

    /**
     * @param {string} sessionId
     * @param {string} roomId
     * @param {boolean} [withPlayer]
     * @returns {Object|boolean}
     */
    activePlayerBySessionId(sessionId, roomId, withPlayer = true)
    {
        return this.loginManager.activePlayers.fetchByRoomAndSessionId(sessionId, roomId, withPlayer);
    }

    /**
     * @param {number} playerId
     * @param {string} roomId
     * @param {boolean} [withPlayer]
     * @returns {Object|boolean}
     */
    activePlayerByPlayerId(playerId, roomId, withPlayer = true)
    {
        return this.loginManager.activePlayers.fetchByRoomAndPlayerId(playerId, roomId, withPlayer);
    }

    /**
     * @param {string} playerName
     * @param {string} roomId
     * @param {boolean} [withPlayer]
     * @returns {Object|boolean}
     */
    activePlayerByPlayerName(playerName, roomId, withPlayer = true)
    {
        return this.loginManager.activePlayers.fetchByRoomAndPlayerName(playerName, roomId, withPlayer);
    }

    /**
     * @param {Player} playerSchema
     * @param {Client} client
     */
    removeActivePlayer(playerSchema, client)
    {
        if(playerSchema.sessionId !== client.sessionId){
            Logger.error(
                'Player session ID and client session ID are different.',
                playerSchema.sessionId,
                client.sessionId
            );
        }
        this.loginManager.activePlayers.removeByRoomAndSessionId(playerSchema.sessionId, this.roomId);
    }

    /**
     * @param {string} sessionId
     * @param {Client} client
     * @param {Object} [userModel]
     * @param {boolean} [isServerChange]
     * @returns {boolean}
     */
    disconnectBySessionId(sessionId, client, userModel, isServerChange = false)
    {
        this.loginManager.activePlayers.removeByRoomAndSessionId(sessionId, this.roomId);
        client.leave(
            isServerChange ? GameConst.DISCONNECTION.SERVER_CHANGE_CLOSE_CODE : SyncServerDriver.CloseCode.CONSENTED
        );
        return true;
    }

    /**
     * @param {Client} client
     * @param {Object} message
     * @returns {Promise<void>}
     */
    async handleReceivedMessage(client, message)
    {
        Logger.debug('Missing messages handler function.', message);
    }

    /**
     * @param {Error} error
     * @param {string} methodName
     */
    onUncaughtException(error, methodName)
    {
        // @NOTE: colyseus calls this hook to catch errors in room methods, message handlers and timers; without it,
        // a failed async message handler is an unhandled rejection that can stop the server process.
        Logger.error(
            'Uncaught exception on "'+methodName+'" in room "'+this.roomName+'" ('+this.roomId+'): '+error.message,
            sc.get(error, 'cause', error)
        );
    }

    /**
     * @param {string} playerRoomName
     * @param {boolean} isGuest
     * @param {boolean} isChangePointHit
     * @returns {boolean}
     */
    validateRoom(playerRoomName, isGuest, isChangePointHit = false)
    {
        if(
            this.config.server.rooms.validation.enabled
            && !this.config.client.rooms.selection.allowOnRegistration
            && !this.config.client.rooms.selection.allowOnLogin
            && !isChangePointHit
        ){
            this.validRooms = this.config.server.rooms.validation.valid.split(',');
            if(-1 === this.validRooms.indexOf(this.roomName) && playerRoomName !== this.roomName){
                Logger.error('Invalid player room: '+playerRoomName +'. Current room: '+this.roomName);
                return false;
            }
        }
        if(isGuest){
            for(let i of Object.keys(this.loginManager.roomsManager.availableRoomsGuest)){
                let room = this.loginManager.roomsManager.availableRoomsGuest[i];
                if(room?.roomName === playerRoomName){
                    return true;
                }
            }
            Logger.error(
                'Invalid room for guest: '+playerRoomName +'. Current room: '+this.roomName,
                Object.keys(this.loginManager.roomsManager.availableRoomsGuest)
            );
            return false;
        }
        return true;
    }

    /**
     * @returns {Promise<Object>}
     */
    async onDispose()
    {
        let result = {confirm: true};
        let event = {roomName: this.roomName, roomId: this.roomId, result};
        try {
            this.events.emitSync('reldens.onRoomDispose', event);
            Logger.info('Disposed RoomLogin "'+this.roomName+'" (ID: '+this.roomId+').');
        } catch (error) {
            result.confirm = false;
            event.error = error;
        }
        if(!result.confirm){
            throw event;
        }
        return event;
    }

}

module.exports.RoomLogin = RoomLogin;
