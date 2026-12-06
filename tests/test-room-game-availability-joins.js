/**
 *
 * Reldens - Test Room Game Availability Joins
 *
 * Tests the game room join with the rooms availability: a login without player selection is rejected before any login
 * is recorded when the room of the player is not available, a login with the player selection sends the availability
 * of the players rooms and of the selection rooms, and the join of an already selected player requests no availability
 * and records its login.
 *
 */

const { BaseTest } = require('./base-test');
const { ServerMessengerPropsBuilder } = require('./fixtures/server-messenger-props-builder');
const { RoomGame } = require('../lib/rooms/server/game');
const { RoomsAvailability } = require('../lib/game/server/health/rooms-availability');
const { GameConst } = require('../lib/game/constants');
const { RoomsConst } = require('../lib/rooms/constants');
const { sc } = require('@reldens/utils');

class TestRoomGameAvailabilityJoins extends BaseTest
{

    async joinGameRoomWithAvailability(joinSetupValues, options)
    {
        let joinSetup = Object.assign(
            {configValues: {}, roomSelection: [], requestedRooms: [], lastLoginUpdates: [], sentMessages: []},
            joinSetupValues
        );
        let roomGame = new RoomGame();
        roomGame.roomId = 'game-room';
        roomGame.loginManager = {
            updateLastLogin: async () => joinSetup.lastLoginUpdates.push(true),
            activePlayers: {add: () => true},
            isGuestUser: () => false
        };
        roomGame.events = {
            emit: async (eventName, eventData) => {
                if('reldens.beforeSuperInitialGameData' === eventName){
                    eventData.roomSelection = joinSetup.roomSelection;
                }
            }
        };
        roomGame.config = {
            client: {},
            gameEngine: {},
            availableFeaturesList: [],
            getWithoutLogs: (path, defaultValue) => sc.get(joinSetup.configValues, path, defaultValue)
        };
        roomGame.activePlayerByUserName = () => false;
        roomGame.roomsAvailability = new RoomsAvailability({
            serverHealthMonitor: {blockingEnabled: true, isBlocking: true},
            remoteServersStatus: {fetchStatuses: async () => ({})},
            isRoomCreated: (roomName) => {
                joinSetup.requestedRooms.push(roomName);
                return sc.get(sc.get(joinSetup.availabilityByRoom, roomName, {}), 'isAvailable', false);
            },
            serverToServerMessengerProps: ServerMessengerPropsBuilder.createShared('', {}, '')
        });
        let userModel = {
            username: 'player',
            related_players: [{id: 1, state: {scene: 'reldens-bots-forest'}}, {id: 2, state: {scene: 'reldens-town'}}]
        };
        joinSetup.joinError = '';
        try {
            await roomGame.onJoin(
                {sessionId: 'session-a', send: (type, message) => joinSetup.sentMessages.push(message)},
                options,
                userModel
            );
        } catch(error) {
            joinSetup.joinError = error.message;
        }
        return joinSetup;
    }

    async testTheAutoStartLoginIsRejectedWhenThePlayerRoomIsNotAvailable()
    {
        await this.test('the login without player selection is rejected when the player room is not available', async () => {
            let joinSetup = await this.joinGameRoomWithAvailability(
                {
                    availabilityByRoom: {
                        'reldens-bots-forest': {isAvailable: false, reason: GameConst.ROOM_UNAVAILABLE.SERVER_BUSY},
                        'reldens-town': {isAvailable: true, reason: ''}
                    }
                },
                {password: 'player-password'}
            );
            this.assert.strictEqual(joinSetup.joinError, GameConst.PLAYER_ROOM_UNAVAILABLE_MESSAGE);
            this.assert.strictEqual(joinSetup.lastLoginUpdates.length, 0);
            this.assert.strictEqual(joinSetup.sentMessages.length, 0);
        });
    }

    async testTheSelectionLoginSendsTheRoomsAvailability()
    {
        await this.test('the login with player selection sends the players and selection rooms availability', async () => {
            let busyRoom = {isAvailable: false, reason: GameConst.ROOM_UNAVAILABLE.SERVER_BUSY};
            let availableRoom = {isAvailable: true, reason: ''};
            let joinSetup = await this.joinGameRoomWithAvailability(
                {
                    configValues: {'client/players/multiplePlayers/enabled': true},
                    roomSelection: [
                        {name: RoomsConst.ROOM_LAST_LOCATION_KEY, title: 'Last Location'},
                        {name: 'reldens-town', title: 'Town'},
                        {name: 'reldens-forest', title: 'Forest'}
                    ],
                    availabilityByRoom: {
                        'reldens-bots-forest': busyRoom,
                        'reldens-town': availableRoom,
                        'reldens-forest': availableRoom
                    }
                },
                {password: 'player-password'}
            );
            this.assert.strictEqual(joinSetup.joinError, '');
            this.assert.deepStrictEqual(joinSetup.requestedRooms, ['reldens-bots-forest', 'reldens-town', 'reldens-forest']);
            this.assert.deepStrictEqual([...joinSetup.sentMessages].pop().roomsAvailability, {
                'reldens-bots-forest': busyRoom,
                'reldens-town': availableRoom,
                'reldens-forest': availableRoom
            });
        });
    }

    async testTheJoinOfASelectedPlayerSkipsTheLoginAvailability()
    {
        await this.test('the game room join of an already selected player does not request the availability', async () => {
            let joinSetup = await this.joinGameRoomWithAvailability(
                {availabilityByRoom: {}},
                {password: 'player-password', selectedPlayer: 1}
            );
            this.assert.strictEqual(joinSetup.joinError, '');
            this.assert.strictEqual(joinSetup.requestedRooms.length, 0);
            this.assert.strictEqual(joinSetup.lastLoginUpdates.length, 1);
        });
    }

}

module.exports.TestRoomGameAvailabilityJoins = TestRoomGameAvailabilityJoins;
