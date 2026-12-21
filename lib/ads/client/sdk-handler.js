/**
 *
 * Reldens - SdkHandler
 *
 * Handles the initialization and setup of third-party advertising SDKs. The providers SDK scripts are appended with the
 * page (the ads plugin preload) and once each, so they are loaded before the game starts; a provider enabled only in
 * the login game config gets its script appended when the providers are activated. A provider whose SDK reads its
 * options when its script loads (GameMonetize) gets them set right before its script is appended. The providers are
 * activated once each, when the game engine is created (setupProvidersSdk, after the login game config merge, so the
 * ads enabled only in the login game config are listened): the SDK object of the provider (its AdsConst.PROVIDERS
 * SDK_WINDOW_PATH, given by the ProvidersList) is looked up every sdkRetryTime (500 ms by default) up to sdkMaxRetries
 * times (10 by default), and once found the provider is created with its enabled ads of its VALID_ADS_TYPES
 * (AdsProvider.fetchActiveAdsByProviderId) and that SDK object, and activated. The client ads collection is read when
 * the handler is created and again on the ads plugin setup (loadConfig).
 *
 */

const { AdsProvider } = require('./ads-provider');
const { AdsConst } = require('../constants');
const { Logger, sc } = require('@reldens/utils');

/**
 * @typedef {import('../../game/client/game-manager').GameManager} GameManager
 * @typedef {import('@reldens/utils').EventsManager} EventsManager
 *
 * @typedef {Object} SdkHandlerProps
 * @property {GameManager} [gameManager] - The game manager the providers are created with
 * @property {Object} [gameDom] - The game DOM wrapper instance
 * @property {Object} [config] - Configuration object for the SDK
 * @property {EventsManager} [events] - The events manager the providers SDK options emit their SDK events on
 */
class SdkHandler
{

    /**
     * @param {SdkHandlerProps} props
     */
    constructor(props)
    {
        /** @type {GameManager|false} */
        this.gameManager = sc.get(props, 'gameManager', false);
        /** @type {Object|false} */
        this.gameDom = sc.get(props, 'gameDom', false);
        /** @type {EventsManager|false} */
        this.events = sc.get(props, 'events', false);
        /** @type {Array<string>} */
        this.appendedSdkUrls = [];
        /** @type {Array<string>} */
        this.startedProvidersKeys = [];
        /** @type {Object} */
        this.adsCollection = {};
        this.loadConfig();
    }

    /**
     * @returns {boolean}
     */
    loadConfig()
    {
        if(!this.gameManager){
            return false;
        }
        this.adsCollection = this.gameManager.config.getWithoutLogs(AdsConst.CONFIG_PATHS.CLIENT_COLLECTION, {});
        return true;
    }

    /**
     * @param {Object<string, Object>} providers
     * @returns {Array<HTMLScriptElement>}
     */
    appendProvidersSdk(providers)
    {
        let appendedScripts = [];
        if(!this.gameDom){
            Logger.error('Undefined GameDOM on SdkHandler.');
            return appendedScripts;
        }
        for(let providerKey of Object.keys(providers)){
            let sdkScript = this.appendSdk(providers[providerKey]);
            if(sdkScript){
                appendedScripts.push(sdkScript);
            }
        }
        return appendedScripts;
    }

    /**
     * @param {Object<string, Object>} providers
     * @returns {Promise<boolean>}
     */
    async setupProvidersSdk(providers)
    {
        if(!this.gameDom){
            Logger.error('Undefined GameDOM on SdkHandler.');
            return false;
        }
        if(!sc.isObject(providers)){
            return false;
        }
        for(let providerKey of Object.keys(providers)){
            if(this.startedProvidersKeys.includes(providerKey)){
                continue;
            }
            this.startedProvidersKeys.push(providerKey);
            this.appendSdk(providers[providerKey]);
            await this.startProvider(providers[providerKey], 0);
        }
        return true;
    }

    /**
     * @param {Object} provider
     * @returns {HTMLScriptElement|false}
     */
    appendSdk(provider)
    {
        let sdkUrl = sc.get(provider, 'sdkUrl', '');
        if('' === sdkUrl){
            //Logger.debug('Provider does not have an SDK URL.', provider);
            return false;
        }
        if(this.appendedSdkUrls.includes(sdkUrl)){
            return false;
        }
        this.appendedSdkUrls.push(sdkUrl);
        if(provider.sdkOptionsDefinition){
            provider.sdkOptionsDefinition.set(provider, this.gameDom, this.events);
        }
        let body = this.gameDom.getElement('body');
        let sdkSource = this.gameDom.createElement('script');
        sdkSource.src = sdkUrl;
        body.append(sdkSource);
        return sdkSource;
    }

    /**
     * @param {Object} provider
     * @param {number} retry
     * @returns {Promise<boolean>}
     */
    async startProvider(provider, retry)
    {
        if(!provider.providerConstants?.SDK_WINDOW_PATH){
            return false;
        }
        let sdk = sc.getByPath(this.gameDom.getWindow(), [...provider.providerConstants.SDK_WINDOW_PATH], false);
        if(sdk){
            return await this.activateProvider(provider, sdk);
        }
        if((provider.sdkMaxRetries || AdsConst.SDK_MAX_RETRIES) <= retry){
            Logger.critical(provider.key+' - SDK object not found.');
            return false;
        }
        setTimeout(() => this.startProvider(provider, retry+1), provider.sdkRetryTime || AdsConst.SDK_RETRY_TIME);
        return false;
    }

    /**
     * @param {Object} provider
     * @param {Object} sdk
     * @returns {Promise<boolean>}
     */
    async activateProvider(provider, sdk)
    {
        let activeAds = AdsProvider.fetchActiveAdsByProviderId(
            provider.id,
            provider.providerConstants.VALID_ADS_TYPES,
            this.adsCollection
        );
        provider.service = new provider.classDefinition(provider, this.gameManager, activeAds, sdk);
        try {
            await provider.service.activate();
        } catch (error) {
            Logger.critical('Ads SDK activation failed: '+provider.key, error);
            return false;
        }
        Logger.info('Activated Ads SDK: '+provider.key, provider);
        return true;
    }

}

module.exports.SdkHandler = SdkHandler;
