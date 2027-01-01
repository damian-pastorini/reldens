/**
 *
 * Reldens - GameMonetize
 *
 * SDK documentation: https://github.com/MonetizeGame/GameMonetize.com-SDK
 *
 * Integrates the GameMonetize advertising SDK for video ads with reward functionality. The SDK options are set before
 * its script is appended (GameMonetizeSdkOptions), the SdkHandler starts it as soon as its SDK script is loaded, with
 * its active ads and the SDK object (window.sdk), and the SDK events reach this provider through the events manager.
 * The event videos are played by the shared EventVideoAdsPlayer, which requests them with requestVideoAd, and the SDK
 * ad start and end events are reported to it.
 *
 */

const { EventVideoAdsPlayer } = require('../event-video-ads-player');
const { AdsConst } = require('../../constants');
const { Logger, sc } = require('@reldens/utils');

/**
 * @typedef {import('../../game/client/game-manager').GameManager} GameManager
 */
class GameMonetize
{

    /**
     * @param {Object} providerModel
     * @param {GameManager} gameManager
     * @param {Object<string, Object>} activeAds
     * @param {Object} sdk
     */
    constructor(providerModel, gameManager, activeAds, sdk)
    {
        /** @type {Object} */
        this.events = gameManager?.events;
        /** @type {Window} */
        this.window = gameManager?.gameDom?.getWindow();
        /** @type {Object<string, Object>} */
        this.activeAds = activeAds;
        /** @type {Object} */
        this.sdk = sdk;
        /** @type {EventVideoAdsPlayer} */
        this.eventVideoAdsPlayer = new EventVideoAdsPlayer({
            gameManager,
            providerLabel: AdsConst.PROVIDERS.GAME_MONETIZE.LABEL,
            awaitAdsTime: sc.get(providerModel, 'awaitAdsTime', AdsConst.AWAIT_ADS_TIME),
            requestVideoAd: async () => await this.requestVideoAd()
        });
    }

    /**
     * @returns {Object<string, string>}
     */
    eventKeys()
    {
        return {
            sdkAdStarted: 'CONTENT_PAUSE_REQUESTED',
            sdkAdEnded: 'SDK_GAME_START',
            sdkReady: 'SDK_READY',
        }
    }

    /**
     * @returns {boolean}
     */
    listenSdkEvents()
    {
        if(!this.events){
            return false;
        }
        this.events.offWithKey(AdsConst.EVENTS.GAME_MONETIZE_SDK);
        this.events.onWithKey(
            AdsConst.EVENTS.GAME_MONETIZE_SDK,
            async (event) => await this.handleSdkEvent(event),
            AdsConst.EVENTS.GAME_MONETIZE_SDK
        );
        return true;
    }

    /**
     * @param {Object} event
     * @returns {Promise<void>}
     */
    async handleSdkEvent(event)
    {
        Logger.info('GameMonetize - SDK event fired: '+event.name);
        switch (event.name) {
            case this.eventKeys().sdkAdStarted:
                await this.eventVideoAdsPlayer.startRequestedAd();
                break;
            case this.eventKeys().sdkAdEnded:
                await this.eventVideoAdsPlayer.endRequestedAd({act: AdsConst.ACTIONS.AD_ENDED});
                break;
            case this.eventKeys().sdkReady:
                await this.sdkReadyCallback();
                break;
        }
    }

    /**
     * @returns {Promise<void>}
     */
    async sdkReadyCallback()
    {
        this.sdk = this.window.sdk;
    }

    /**
     * @returns {Promise<boolean>}
     */
    async activate()
    {
        this.listenSdkEvents();
        return await this.activateAds();
    }

    /**
     * @returns {Promise<boolean>}
     */
    async activateAds()
    {
        let activeKeys = Object.keys(this.activeAds);
        if(0 === activeKeys.length){
            Logger.info('None active ads.');
            return false;
        }
        for(let i of activeKeys){
            this.eventVideoAdsPlayer.listenAdEvent(this.activeAds[i]);
        }
        return true;
    }

    /**
     * @returns {Promise<boolean>}
     */
    async requestVideoAd()
    {
        if(!sc.isObjectFunction(this.sdk, 'showBanner')){
            Logger.critical('GameMonetize SDK not ready.');
            return false;
        }
        await this.sdk.showBanner();
        return true;
    }

}

module.exports.GameMonetize = GameMonetize;
