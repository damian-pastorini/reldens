/**
 *
 * Reldens - RoomGame
 *
 * Game lobby room that holds all logged users before joining scenes. A join records a new login (users_login row and
 * login count), except on a server change confirmed by the server the player left (its disconnect answer says the user
 * was logged there), which continues the login of that server (its newest users_login row by ID is kept as the row the
 * session end writes its logout on, UserPlayedTimeSaver). Any join ends the other session of the same user
 * already logged in this room (like the session left on this server with server/players/disconnectUsersOnServerChange
 * disabled), so a user never keeps two sessions on one server; an older session whose stored login count is lower than
 * the joining one (the account logged in again on another server) is outdated and ends without saving its player
 * data, so its older position and stats never overwrite the newer ones. A session of the same user added here while
 * the join waited for its login count update (two logins at the same time) is checked again before the join is added:
 * a newer one (higher count) rejects this join, an older one ends as outdated, so only the newest login stays. A
 * previous session that can not be ended (its save fails or its end throws, logged) rejects the join with
 * GameConst.JOIN_GAME_ERROR_MESSAGE and keeps playing, the client never gets the internal error.
 *
 */

const { RoomLogin } = require('./login');
const { RoomsConst } = require('../constants');
const { GameConst } = require('../../game/constants');
const { ErrorManager, Logger, sc } = require('@reldens/utils');

/**
 * @typedef {import('@colyseus/core').Client} Client
 * @typedef {import('../../game/server/health/rooms-availability').RoomsAvailability} RoomsAvailability
 */
class RoomGame extends RoomLogin
{

    /**
     * @param {Object} props
     */
    onCreate(props)
    {
        super.onCreate(props);
        this.roomType = RoomsConst.ROOM_TYPE_GAME;
        /** @type {RoomsAvailability|boolean} */
        this.roomsAvailability = sc.get(props, 'roomsAvailability', false);
        Logger.notice('Created RoomGame: '+this.roomName+' ('+this.roomId+')');
        delete props.roomsManager.creatingInstances[this.roomName];
        this.loginManager.activePlayers.gameRoomInstanceId = this.roomId;
    }

    /**
     * @param {Client} client
     * @param {Object} options
     * @param {Object} userModel
     * @returns {Promise<void>}
     */
    async onJoin(client, options, userModel)
    {
        await this.events.emit('reldens.onJoinRoomGame', client, options, userModel, this);
        let isInitialLogin = !sc.hasOwn(options, 'selectedPlayer');
        let roomsAvailability = isInitialLogin
            ? await this.fetchPlayersRoomsAvailability(userModel.related_players)
            : {};
        if(this.isAutoStartPlayerRoomUnavailable(userModel.related_players, roomsAvailability)){
            Logger.notice('Login rejected, the room of the player is not available.', {username: userModel.username});
            ErrorManager.error(GameConst.PLAYER_ROOM_UNAVAILABLE_MESSAGE);
        }
        let loggedUser = this.activePlayerByUserName(userModel.username, this.roomId, false);
        if(loggedUser){
            //Logger.debug('Disconnecting already logged user: "'+userModel.username+'".');
            // check if the user is already logged and disconnect from all the previous rooms:
            let isOutdatedSession = Number(sc.get(userModel, 'login_count', 0))
                > Number(sc.get(loggedUser.userModel, 'login_count', 0));
            await this.endLoggedSession(loggedUser, userModel, isOutdatedSession);
        }
        if(userModel.isLoginContinued){
            await this.loginManager.usersManager.userPlayedTimeSaver.keepContinuedLoginRowId(userModel.id);
        }
        if(!userModel.isLoginContinued && !await this.loginManager.updateLastLogin(userModel)){
            //Logger.debug('Last login update error on user: "'+userModel.username+'".');
            client.send('*', {[GameConst.ACTION_KEY]: GameConst.LOGIN_UPDATE_ERROR});
            ErrorManager.error(GameConst.JOIN_GAME_ERROR_MESSAGE);
        }
        let userLoggedMeanwhile = this.activePlayerByUserName(userModel.username, this.roomId, false);
        if(userLoggedMeanwhile){
            let loginCount = Number(sc.get(userModel, 'login_count', 0));
            if(Number(sc.get(userLoggedMeanwhile.userModel, 'login_count', 0)) > loginCount){
                Logger.notice('Login rejected, a newer login of the user joined.', {username: userModel.username});
                ErrorManager.error(GameConst.JOIN_GAME_ERROR_MESSAGE);
            }
            await this.endLoggedSession(userLoggedMeanwhile, userModel, true);
        }
        this.loginManager.activePlayers.add(userModel, client, this);
        // we need to send the engine and all the general and client configurations from the storage:
        let storedClientConfig = {client: this.config.client};
        let clientFullConfig = Object.assign({}, this.config.gameEngine, storedClientConfig);
        // @TODO - BETA - Reduce superInitialGameData by passing the data on the initial request.
        let superInitialGameData = {
            [GameConst.ACTION_KEY]: GameConst.START_GAME,
            sessionId: client.sessionId,
            players: userModel.related_players,
            // @NOTE: if multiplayer is disabled then we will use the first one as default:
            player: 0 < sc.length(userModel.related_players) ? userModel.related_players[0] : false,
            gameConfig: clientFullConfig,
            features: this.config.availableFeaturesList,
            userName: userModel.username,
            guestPassword: this.loginManager.isGuestUser(userModel) ? options.password : ''
        };
        await this.events.emit('reldens.beforeSuperInitialGameData', superInitialGameData, this, client, userModel);
        if(isInitialLogin){
            superInitialGameData.roomsAvailability = await this.appendSelectionRoomsAvailability(
                roomsAvailability,
                superInitialGameData.roomSelection
            );
        }
        client.send('*', superInitialGameData);
    }

    /**
     * @param {Array<Object>} relatedPlayers
     * @returns {Promise<Object<string, Object>>}
     */
    async fetchPlayersRoomsAvailability(relatedPlayers)
    {
        if(!sc.isArray(relatedPlayers)){
            return {};
        }
        let roomsNames = [];
        for(let player of relatedPlayers){
            roomsNames.push(player?.state?.scene);
        }
        return await this.fetchRoomsAvailability(roomsNames, {});
    }

    /**
     * @param {Array<Object>} relatedPlayers
     * @param {Object<string, Object>} roomsAvailability
     * @returns {boolean}
     */
    isAutoStartPlayerRoomUnavailable(relatedPlayers, roomsAvailability)
    {
        if(!sc.isArray(relatedPlayers)){
            return false;
        }
        if(0 === relatedPlayers.length){
            return false;
        }
        if(this.config.getWithoutLogs('client/players/multiplePlayers/enabled', false)){
            return false;
        }
        if(this.config.getWithoutLogs('client/rooms/selection/allowOnLogin', false)){
            return false;
        }
        let playerRoomAvailability = sc.get(roomsAvailability, [...relatedPlayers].shift()?.state?.scene, false);
        if(!playerRoomAvailability){
            return false;
        }
        return !playerRoomAvailability.isAvailable;
    }

    /**
     * @param {Object<string, Object>} roomsAvailability
     * @param {Array<Object>} roomSelection
     * @returns {Promise<Object<string, Object>>}
     */
    async appendSelectionRoomsAvailability(roomsAvailability, roomSelection)
    {
        if(!sc.isArray(roomSelection)){
            return roomsAvailability;
        }
        let roomsNames = [];
        for(let roomData of roomSelection){
            if(RoomsConst.ROOM_LAST_LOCATION_KEY === roomData.name){
                continue;
            }
            roomsNames.push(roomData.name);
        }
        return await this.fetchRoomsAvailability(roomsNames, roomsAvailability);
    }

    /**
     * @param {Array<string>} roomsNames
     * @param {Object<string, Object>} knownRoomsAvailability
     * @returns {Promise<Object<string, Object>>}
     */
    async fetchRoomsAvailability(roomsNames, knownRoomsAvailability)
    {
        if(!this.roomsAvailability){
            return knownRoomsAvailability;
        }
        return await this.roomsAvailability.fetchRoomsAvailability(roomsNames, knownRoomsAvailability);
    }

    /**
     * @param {Client} client
     * @returns {Promise<void>}
     */
    async onLeave(client)
    {
        let activePlayer = this.activePlayerBySessionId(client.sessionId, this.roomId, false);
        if(!activePlayer){
            return;
        }
        this.loginManager.activePlayers.removeByRoomAndSessionId(activePlayer.sessionId, this.roomId);
    }

    /**
     * @param {Object} userModel
     * @param {boolean} isOutdatedSession
     * @returns {Promise<Object>}
     */
    async disconnectUserFromEveryOtherRoom(userModel, isOutdatedSession)
    {
        return await this.loginManager.userDisconnection.disconnectUserFromEveryRoom(userModel, true, false, isOutdatedSession);
    }

    /**
     * @param {Object} loggedUser
     * @param {Object} userModel
     * @param {boolean} isOutdatedSession
     * @returns {Promise<void>}
     */
    async endLoggedSession(loggedUser, userModel, isOutdatedSession)
    {
        let isEnded = false;
        try {
            isEnded = await this.disconnectUserFromEveryOtherRoom(userModel, isOutdatedSession);
        } catch (error) {
            Logger.error('Previous session end error.', {username: userModel.username, error: error.message});
        }
        if(!isEnded){
            Logger.error('Login rejected, the previous session could not be saved.', {username: userModel.username});
            ErrorManager.error(GameConst.JOIN_GAME_ERROR_MESSAGE);
        }
        this.disconnectBySessionId(loggedUser.sessionId, loggedUser.client);
    }

    /**
     * @param {Client} client
     * @param {Object} message
     * @returns {Promise<void>}
     */
    async handleReceivedMessage(client, message)
    {
        if(!sc.hasOwn(message, 'act') || message.act !== GameConst.CREATE_PLAYER){
            return;
        }
        if(!sc.isString(sc.get(message.formData, 'new-player-name', false))){
            Logger.warning('Invalid create player form data, session ID: '+client.sessionId);
            return;
        }
        message.formData.user_id = client.auth.id;
        let result = await this.loginManager.playerCreation.createNewPlayer(message.formData);
        result.act = GameConst.CREATE_PLAYER_RESULT;
        return client.send('*', result);
    }

}

module.exports.RoomGame = RoomGame;
