/**
 *
 * Reldens - AdsConst
 *
 */

let adsTypes = {
    EVENT_VIDEO: 'eventVideo',
    BANNER: 'banner'
};

module.exports.AdsConst = {
    ENVIRONMENTS: {
        DISABLED: 'disabled'
    },
    ADS_TYPES: adsTypes,
    PROVIDERS: {
        CRAZY_GAMES: {
            LABEL: 'CrazyGames',
            SDK_WINDOW_PATH: ['CrazyGames', 'SDK'],
            VALID_ADS_TYPES: [adsTypes.BANNER, adsTypes.EVENT_VIDEO]
        },
        GAME_MONETIZE: {
            LABEL: 'GameMonetize',
            SDK_WINDOW_PATH: ['sdk'],
            VALID_ADS_TYPES: [adsTypes.EVENT_VIDEO]
        }
    },
    ACTIONS: {
        ADS_PLAYED: 'adsP',
        AD_STARTED: 'adS',
        AD_ENDED: 'adE',
        AD_FAILED: 'adF',
    },
    MESSAGE: {
        DATA_VALUES: {
            NAMESPACE: 'ads'
        }
    },
    CONFIG_PATHS: {
        COLLECTION: 'server/ads/collection',
        CLIENT_COLLECTION: 'client/ads/collection',
        VIDEOS_MAXIMUM_DURATION: 'server/ads/videoMaximumDuration',
        PROVIDERS: 'client/ads/general/providers',
        SDK_REQUIRED: 'client/ads/general/sdkRequired',
        SDK_CHECK_TIMEOUT: 'server/ads/sdkCheckTimeout',
        VIDEO_MINIMUM_DURATION: 'videoMinimumDuration',
        RESURRECTION_ADS_KEY: 'server/players/death/resurrectionAdsKey'
    },
    SELECTORS: {
        SDK_ERROR: '.ads-sdk-error'
    },
    CLASSES: {
        HIDDEN_FORCED: 'hidden-forced'
    },
    PRIVATE_DATA: {
        REACTIVATION_TIMER: 'adsReactivationTimer',
        DISABLED_UNTIL: 'adsDisabledUntil',
        RESURRECTION_AD: 'resurrectionAd'
    },
    EVENTS: {
        GAME_MONETIZE_SDK: 'reldens.gameMonetizeSdkEvent'
    },
    BANNER_DEFAULT_POSITION: 'absolute',
    SDK_RETRY_TIME: 500,
    SDK_MAX_RETRIES: 10,
    SDK_BANNER_REFRESH_TIME: 60000,
    AWAIT_ADS_TIME: 1000,
    VIDEOS_MINIMUM_DURATION: 3000,
    VIDEOS_MAXIMUM_DURATION: 60000,
    REPLAY_COOLDOWN: 60000,
    SDK_CHECK_TIMEOUT: 10000
};
