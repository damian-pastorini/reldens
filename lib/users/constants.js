/**
 *
 * Reldens - UsersConst
 *
 */

let snippetsPrefix = 'users.';

module.exports.UsersConst = {
    ACTION_LIFEBAR_UPDATE: 'alu',
    TARGET_LIFE: {
        TEMPLATE_KEY: 'uiTargetLife',
        TEMPLATE_PATH: '/assets/html/ui-target-life.html',
        CONTAINER_SELECTOR: '#target-container',
        SELECTOR: '#target-container .target-life'
    },
    PLAYER_NAME_INVALID_CHARACTERS: /[^a-zA-Z0-9_.-]/g,
    PLAYER_NAME_MAXIMUM_LENGTH: 255,
    LOGIN_COUNT_UPDATE_ATTEMPTS: 10,
    ORIGINS: {
        REGISTRATION: 'registration',
        GUEST: 'guest',
        FIREBASE: 'firebase',
        ADMIN: 'admin'
    },
    SNIPPETS: {
        PREFIX: snippetsPrefix,
        OPTION_LABEL: snippetsPrefix+'optionLabel',
        SKIN_AD_FAILED: snippetsPrefix+'skinAdFailed'
    },
    MESSAGE: {
        DATA_VALUES: {
            NAMESPACE: 'users'
        }
    },
    SKINS: {
        CONFIG_PATHS: {
            KEYS: 'client/players/skins/keys',
            ADS_KEY: 'server/skins/adsKey',
            AD_TICKET_ITEM_KEY: 'server/skins/adTicketItemKey'
        },
        ACTIONS: {
            AD_START: 'skinAdS'
        },
        EVENTS: {
            AD_REQUESTED: 'reldens.skinAdTicket'
        },
        PRIVATE_DATA: {
            TICKET_RESERVED: 'skinAdTicketReserved'
        },
        AVATAR_KEY_PROPERTY: 'avatarKey',
        SPRITES_BUCKET: '/assets/custom/sprites/'
    }
};
