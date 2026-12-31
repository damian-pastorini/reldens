/**
 *
 * Reldens - GameConst
 *
 * Core game constants object containing all shared constant values used across the Reldens platform.
 * Includes action types, room names, player states, UI selectors, CSS classes, route paths, message types,
 * file structure paths, DOM selectors for forms and UI elements, player status codes, graphics settings,
 * and animation types. Provides centralized constant definitions to avoid hardcoded strings throughout
 * the codebase.
 *
 */

module.exports.GameConst = {
    // @TODO - BETA - Move all the actions like "START_GAME" into ACTIONS property.
    START_GAME: 's',
    ACTION_KEY: 'act',
    CREATE_PLAYER: 'cp',
    CREATE_PLAYER_RESULT: 'cps',
    CHANGING_SCENE: 'cgs',
    CHANGED_SCENE: 'cs',
    RECONNECT: 'r',
    // @TODO - BETA - Move into "rooms" plugin.
    ROOM_GAME: 'room_game',
    ROOM_CREATE_RETRY_DELAY_MS: 500,
    HTTP_PROTOCOLS_BY_WEB_SOCKET_PROTOCOL: {
        'ws:': 'http:',
        'wss:': 'https:'
    },
    ROOM_NAME_MAP: 'Map',
    SCENE_PRELOADER: 'ScenePreloader',
    PLAYER_STATS: 'ps',
    ICON_STATS: 'player-stats',
    CLIENT_JOINED: 'cj',
    UI: 'ui',
    CLOSE_UI_ACTION: 'closeUi',
    TYPE_PLAYER: 'pj',
    GAME_OVER: 'go',
    REVIVED: 'rv',
    BUTTON_OPTION: 'btn-opt',
    UI_BOX: 'box',
    UI_CLOSE: '-close',
    UI_OPEN: '-open',
    // @TODO - BETA - Move into DIRECTIONS property.
    UP: 'up',
    LEFT: 'left',
    DOWN: 'down',
    RIGHT: 'right',
    STOP: 'stop',
    POINTER: 'mp',
    ARROW_DOWN: 'ard',
    IMAGE_PLAYER: 'player',
    IMAGE_PLAYER_BASE: 'player-base.png',
    LOADING_BACKGROUND: 'loading-background',
    LOADING: {
        DEFAULTS: {
            SHOW: true,
            BACKGROUND_IMAGE: '',
            BAR_WIDTH_PERCENT: 50,
            BAR_HEIGHT: 50,
            BAR_COLOR: '#ffffff',
            BAR_BACKGROUND_COLOR: '#222222'
        },
        PERCENT_TEXT_OFFSET_Y: 5
    },
    MINIMAP: {
        DEFAULTS: {
            SHOW_CHANGE_POINTS: false,
            CHANGE_POINTS_COLOR: '#ffcc00',
            CHANGE_POINTS_RADIUS: 3,
            SHOW_NPCS: false,
            NPCS_COLOR: '#33ccff',
            NPCS_RADIUS: 3
        }
    },
    MAP_FOOT_ROWS: {
        PROPERTY: 'overPlayerFootRows',
        MARGIN: 4
    },
    ENGINE: {
        SMOOTH_STEP: false
    },
    STEADY_TIME: {
        SAMPLES_LIMIT: 30,
        FRAMES_ERROR_SHARE: 0.12,
        PATCHES_EARLY_SHARE: 0.2,
        PATCHES_LATE_SHARE: 0.2
    },
    INTERPOLATION: {
        ENABLED: true,
        SPEED: 0.1,
        TIME: 100,
        MAX_DISTANCE: 128,
        POSITION_DECIMALS: 2,
        WHOLE_PIXEL_DECIMALS: 0
    },
    PLAYER_SIZE: {
        WIDTH: 52,
        HEIGHT: 72
    },
    CHARACTER_ANIMATIONS: {
        CONFIG_PATHS: {
            WALK_INTERRUPTS: 'client/general/animations/walkInterruptsCharacterAnimations'
        },
        DEFAULTS: {
            WALK_INTERRUPTS: false
        },
        IDLE_KEY: 'idle',
        INFINITE_REPEAT: -1,
        FRAMES_SUFFIX: 'Frames',
        DIR: {
            ALL: 1,
            VERTICAL: 2,
            HORIZONTAL: 3
        }
    },
    ACTIONS: {
        LOGIN_UPDATE_ERROR: 'luer'
    },
    STATUS: {
        ACTIVE: 1,
        DISABLED: 2,
        DEATH: 3,
        AVOID_INTERPOLATION: 4
    },
    KEY_STATES: {
        PRESSED: 'pressed',
        SUPERSEDED: 'superseded'
    },
    STRUCTURE: {
        DEFAULT: 'default',
        ASSETS: 'assets',
        CSS: 'css',
        DIST: 'dist',
        THEME: 'theme',
        LIB: 'lib',
        SERVER: 'server',
        CLIENT: 'client',
        PLUGINS: 'plugins',
        INDEX: 'index.html',
        SCSS_FILE: 'styles.scss',
        CSS_FILE: 'styles.css',
        ADMIN: 'admin',
        TEMPLATES: 'templates',
        ADMIN_JS_FILE: 'js/reldens-admin-client.js',
        ADMIN_CSS_FILE: 'reldens-admin-client.css',
        INSTALLER_FOLDER: 'install',
        INSTALL_LOCK: 'install.lock'
    },
    ROUTE_PATHS: {
        DISCONNECT_USER: '/reldens-disconnect-user',
        TERMS_AND_CONDITIONS: '/terms-and-conditions',
        MAILER: '/reldens-mailer-enabled',
        FIREBASE: '/reldens-firebase',
        RESET_PASSWORD: '/reset-password',
        SERVER_STATUS: '/reldens-server-status',
        CHECK_USER_NAME: '/reldens-check-user-name',
        CHECK_PLAYER_NAME: '/reldens-check-player-name'
    },
    SIGNED_TOKENS: {
        RESET_PASSWORD_EXPIRATION: 3600000,
        SERVER_STATUS_EXPIRATION: 60000,
        SERVERS_SYNC_EXPIRATION: 10000,
        SERVERS_SYNC_MAX_LIFETIME: 20000,
        SERVERS_SYNC_MAX_PAYLOAD_LENGTH: 524288
    },
    NAMES_CHECK: {
        LOCAL_HOLD_MS: 60000,
        REMOTE_HOLD_MS: 10000,
        HOLD_ID_LENGTH: 32,
        CHECK_ACTION: 'check',
        RELEASE_ACTION: 'release'
    },
    SERVERS_SYNC: {
        REQUEST_TIMEOUT_MS: 5000,
        NONCE_BYTES: 16
    },
    DISCONNECTION: {
        INSTANCE_ID_BYTES: 32,
        DISCONNECT: 'disconnect',
        CHECK_ONLY: 'checkOnly',
        SERVER_CHANGE: 'serverChange',
        SERVER_CHANGE_CLOSE_CODE: 4100,
        STALE_SESSIONS_CHECK_MS: 30000
    },
    HEALTH: {
        DEFAULTS: {
            BLOCKING_ENABLED: true,
            CHECK_INTERVAL_MS: 5000,
            MAX_MEMORY_PERCENT: 90,
            MAX_CPU_PERCENT: 90,
            MAX_EVENT_LOOP_DELAY_MS: 1000,
            REMOTE_STATUS_TIMEOUT_MS: 3000,
            EVENT_LOOP_RESOLUTION_MS: 20
        },
        LIMITS_CHECKS: [
            {limitKey: 'maxMemoryPercent', usageKey: 'memoryPercent'},
            {limitKey: 'maxCpuPercent', usageKey: 'cpuPercent'},
            {limitKey: 'maxEventLoopDelayMs', usageKey: 'eventLoopDelayMs'}
        ],
        STATUS_TOKEN_VALUE: 'reldens-server-status',
        ACTIVE_USER_KEY_PREFIX: 'reldens-active-user:'
    },
    LOGGABLE_USER_DATA_PROPERTIES: ['username', 'email', 'isGuest', 'isNewUser', 'isFirebaseLogin', 'selectedScene'],
    INVALID_LOGIN_MESSAGE: 'Invalid user data, please check your credentials.',
    JOIN_GAME_ERROR_MESSAGE: 'Could not connect to the game.',
    SERVER_BUSY_MESSAGE: 'The server is busy right now, please try again in a few minutes.',
    PLAYER_ROOM_UNAVAILABLE_MESSAGE: 'The area of your player is not available right now, please try again in a few'
        +' minutes.',
    ROOM_UNAVAILABLE: {
        SERVER_BUSY: 'game.errors.roomServerBusy',
        SERVER_UNREACHABLE: 'game.errors.roomServerUnreachable',
        LABEL: 'game.roomUnavailableLabel'
    },
    LOGIN_ATTEMPTS_KEYS: {
        IDENTITY: 'identity:',
        ADDRESS: 'address:',
        JOINS: 'joins:',
        JOINS_IDENTITY: 'joinsIdentity:',
        GUESTS: 'guests:',
        REGISTRATION: 'registration:',
        FORGOT_ADDRESS: 'forgotAddress:'
    },
    ADMIN_CSRF_TOKEN_COOKIE: 'reldens-admin-csrf-token',
    BANNED_USER_STATUS: '0',
    DUMMY_PASSWORD_HASH: 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90'
        +':a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90'
        +'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90',
    SELECTORS: {
        BODY: 'body',
        CANVAS: 'CANVAS',
        INPUT: 'input',
        FORMS_CONTAINER: '.forms-container',
        REGISTER_FORM: '#register-form',
        GUEST_FORM: '#guest-form',
        LOGIN_FORM: '#login-form',
        FORGOT_PASSWORD_FORM: '#forgot-form',
        PLAYER_CREATE_FORM: '.player-create-form',
        PLAYER_SELECTION: '#player-selection',
        PLAYER_SELECTION_FORM: '#player-selector-form',
        PLAYER_SELECT_ELEMENT: '#player-select-element',
        PLAYER_SELECTION_ADDITIONAL_INFO: '.player-selection-additional-info',
        PLAYER_SELECTION_ERRORS: '.player-selection-form-errors',
        PLAYER_STATS_CONTAINER: '#player-stats-container',
        FULL_SCREEN_BUTTON: '#full-screen-btn',
        RESPONSE_ERROR: '.response-error',
        LOADING_CONTAINER: '.loading-container',
        REGISTRATION: {
            PASSWORD: '#reg-password',
            RE_PASSWORD: '#reg-re-password',
            EMAIL: '#reg-email',
            USERNAME: '#reg-username'
        },
        GUEST: {
            USERNAME: '#guest-username'
        },
        LOGIN: {
            USERNAME: '#username',
            PASSWORD: '#password',
        },
        FORGOT_PASSWORD: {
            EMAIL: '#forgot-email',
            CONTAINER: '.forgot-password-container',
        },
        TERMS: {
            BOX: '#terms-and-conditions',
            CONTAINER: '.terms-and-conditions-container',
            LINK_CONTAINER: '.terms-and-conditions-link-container',
            LINK: '.terms-and-conditions-link',
            ACCEPT: '#accept-terms-and-conditions',
            ACCEPT_LABEL: '.accept-terms-and-conditions-label',
            HEADING: '.terms-heading',
            BODY: '.terms-body',
            CLOSE: '.terms-and-conditions-accept-close'
        },
        GAME_CONTAINER: '.game-container',
        BUTTONS_CLOSE: '.box-close',
        MINIMAP_UI: '#minimap-ui'
    },
    CLASSES: {
        HIDDEN: 'hidden',
        GAME_STARTED: 'game-started',
        GAME_ERROR: 'game-error',
        GAME_ENGINE_STARTED: 'game-engine-started',
        FULL_SCREEN_ON: 'full-screen-on'
    },
    MESSAGE: {
        DATA_VALUES: {
            NAMESPACE: 'game'
        }
    },
    LABELS: {
        YES: 'Yes',
        NO: 'No'
    },
    ANIMATIONS_TYPE: {
        SPRITESHEET: 'spritesheet'
    },
    FILES: {
        EXTENSIONS: {
            PNG: '.png'
        }
    },
    GRAPHICS: {
        FRAME_WIDTH: 32,
        FRAME_HEIGHT: 32,
        FRAME_RATE: 10
    },
    SHOW_PLAYER_TIME: {
        NONE: -1,
        ONLY_OWN_PLAYER: 0,
        ALL_PLAYERS: 2
    }
};
