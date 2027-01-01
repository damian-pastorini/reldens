/**
 *
 * Reldens - CrazyGames
 *
 * SDK documentation: https://docs.crazygames.com/sdk/html5-v2/#request-banner
 *
 * Integrates the CrazyGames advertising SDK for banner and video ads. The SdkHandler starts it as soon as its SDK
 * script is loaded, with its active ads and the SDK object (window.CrazyGames.SDK). The ads are activated only when the
 * SDK environment is not disabled (the game runs on CrazyGames) and no adblock is found: the banners through the
 * BannersHandler and the event videos through the shared EventVideoAdsPlayer, which plays them with requestVideoAd
 * (the SDK callbacks of each request report that request to the player).
 *
 */

const { BannersHandler } = require('./crazy-games/banners-handler');
const { Validator } = require('./crazy-games/validator');
const { EventVideoAdsPlayer } = require('../event-video-ads-player');
const { AdsConst } = require('../../constants');
const { Logger, sc } = require('@reldens/utils');

/**
 * @typedef {import('../../game/client/game-manager').GameManager} GameManager
 * @typedef {import('./crazy-games/banners-handler').BannersHandler} BannersHandler
 */
class CrazyGames
{

    /**
     * @param {Object} providerModel
     * @param {GameManager} gameManager
     * @param {Object<string, Object>} activeAds
     * @param {Object} sdk
     */
    constructor(providerModel, gameManager, activeAds, sdk)
    {
        /** @type {GameManager} */
        this.gameManager = gameManager;
        /** @type {Object} */
        this.metaData = providerModel;
        this.metaData.sdkBannerRefreshTime = providerModel.sdkBannerRefreshTime || AdsConst.SDK_BANNER_REFRESH_TIME;
        /** @type {Object<string, Object>} */
        this.activeAds = activeAds;
        /** @type {Object} */
        this.sdk = sdk;
        /** @type {string} */
        this.environment = AdsConst.ENVIRONMENTS.DISABLED;
        /** @type {Validator} */
        this.validator = new Validator();
        /** @type {BannersHandler} */
        this.bannersHandler = new BannersHandler({
            gameManager,
            metaData: providerModel,
            sdk,
            hasAdblock: this.hasAdblock,
            isEnabled: this.isEnabled
        });
        /** @type {EventVideoAdsPlayer} */
        this.eventVideoAdsPlayer = new EventVideoAdsPlayer({
            gameManager,
            providerLabel: AdsConst.PROVIDERS.CRAZY_GAMES.LABEL,
            awaitAdsTime: sc.get(providerModel, 'awaitAdsTime', AdsConst.AWAIT_ADS_TIME),
            requestVideoAd: async (activeAd) => await this.requestVideoAd(activeAd)
        });
    }

    /**
     * @returns {Promise<boolean>}
     */
    async activate()
    {
        this.environment = await this.sdk.getEnvironment();
        if(AdsConst.ENVIRONMENTS.DISABLED === this.environment){
            Logger.info('CrazyGames - SDK environment disabled, no ads are activated.');
            return false;
        }
        if(await this.hasAdblock()){
            return false;
        }
        return await this.activateAds();
    }

    /**
     * @returns {Promise<boolean>}
     */
    async hasAdblock()
    {
        try {
            let result = await this.sdk.ad.hasAdblock();
            if(result){
                Logger.critical('Adblock detected, please disable.');
            }
            return result;
        } catch (error) {
            Logger.info('SDK detected error.', error);
        }
        return false;
    }

    /**
     * @returns {Promise<boolean>}
     */
    async isEnabled()
    {
        return AdsConst.ENVIRONMENTS.DISABLED !== await this.sdk.getEnvironment();
    }

    /**
     * @returns {Promise<boolean>}
     */
    async activateAds()
    {
        let activeKeys = Object.keys(this.activeAds);
        if(0 === activeKeys.length){
            return false;
        }
        for(let i of activeKeys){
            let activeAd = this.activeAds[i];
            if(AdsConst.ADS_TYPES.BANNER === activeAd.type.key){
                await this.bannersHandler.activateAdBanner(activeAd);
            }
            if(AdsConst.ADS_TYPES.EVENT_VIDEO === activeAd.type.key){
                this.eventVideoAdsPlayer.listenAdEvent(activeAd);
            }
        }
        return true;
    }

    /**
     * @param {Object} activeAd
     * @returns {Promise<boolean>}
     */
    async requestVideoAd(activeAd)
    {
        if(!this.validator.validate(this) || !await this.validator.canBeActivated(this)){
            Logger.error('CrazyGames - Ad can not be activated.');
            return false;
        }
        if(!await this.isEnabled()){
            Logger.info('CrazyGames - SDK not enabled.');
            return false;
        }
        let adStarted = sc.get(activeAd, 'adStartedCallback', async () => {
            await this.eventVideoAdsPlayer.startRequestedAd(activeAd);
        });
        let adFinished = sc.get(activeAd, 'adFinishedCallback', async () => {
            await this.eventVideoAdsPlayer.endRequestedAd({act: AdsConst.ACTIONS.AD_ENDED}, activeAd);
        });
        let adError = sc.get(activeAd, 'adErrorCallback', async (error) => {
            await this.eventVideoAdsPlayer.endRequestedAd({act: AdsConst.ACTIONS.AD_FAILED, error}, activeAd);
        });
        let adType = sc.get(activeAd, 'rewardItemKey', false) ? 'rewarded' : 'midgame';
        await this.sdk.ad.requestAd(adType, {adStarted, adFinished, adError});
        return true;
    }

}

module.exports.CrazyGames = CrazyGames;
