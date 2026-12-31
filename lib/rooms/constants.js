/**
 *
 * Reldens - rooms/constants
 *
 */

module.exports.RoomsConst = {
    ROOM_TYPE_SCENE: 'scene',
    ROOM_TYPE_LOGIN: 'login',
    ROOM_TYPE_GAME: 'game',
    TILE_INDEX: 'i',
    NEXT_SCENE: 'n',
    MAPS_BUCKET: '/assets/maps/',
    ROOM_LAST_LOCATION_KEY: '@lastLocation',
    ROOM_CLOSING: 'rc',
    ROOM_REMOVED: 'rrm',
    MESSAGE_LISTENER_KEY: 'rooms',
    DEFAULT_ROOM_CONFIG_PATH: 'players/initialState/room_id',
    MAX_MESSAGES_PER_SECOND: 60,
    PATCH_RATE_ON_WORLD_STEP: 0,
    DISPOSE_TIMEOUT: 120000,
    RETURN_POINT_KEYS: {
        DIRECTION: 'd',
        X: 'x',
        Y: 'y',
        DEFAULT: 'de',
        PREVIOUS: 'p'
    },
    ERRORS: {
        CREATING_ROOM_AWAIT: 'CREATING-ROOM-AWAIT'
    },
    SYNC: {
        ROUTE: '/reldens-rooms-sync',
        CLOSE_DELETED_ROOMS: 'closeDeletedRooms',
        DELETED_ROOMS_TARGET: 'deletedRooms'
    }
};
