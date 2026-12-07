/**
 *
 * Reldens - CrazyGames Provider Builder
 *
 * Builds the CrazyGames ads provider of the unit tests with a game manager stub (the events the provider listens, the
 * client ads collection with the given video ads and UI banner ads (shown on opening any UI), read by the SdkHandler,
 * the real ads plugin with its played ads (AdsPlugin, it holds the played ads wait), the audio manager and the room
 * events that send the ads messages) and an SDK stub, loaded in the window on demand, that answers the configured
 * environment and adblock result (or throws the configured adblock check error) and records every requested ad with
 * its callbacks (or throws the configured ad request error). The provider is created the way the SdkHandler creates it: with the enabled ads of its provider id and
 * of its valid ads types (AdsProvider.fetchActiveAdsByProviderId) and the loaded SDK object. The timeouts are captured
 * (ScheduledTimeouts), so a test runs them on demand and awaits the calls they start.
 *
 */

const { ScheduledTimeouts } = require('./scheduled-timeouts');
const { CrazyGames } = require('../../lib/ads/client/providers/crazy-games');
const { AdsProvider } = require('../../lib/ads/client/ads-provider');
const { AdsPlugin } = require('../../lib/ads/client/plugin');
const { AdsConst } = require('../../lib/ads/constants');
const { sc } = require('@reldens/utils');

class CrazyGamesProviderBuilder
{

    constructor()
    {
        this.providerId = 1;
        this.eventKey = 'reldens.activatedRoom_test-room';
        this.listeners = {};
        this.requestedAds = [];
        this.sentMessages = [];
        this.muteStates = [];
        this.timeouts = new ScheduledTimeouts();
        this.adsPlugin = Object.assign(new AdsPlugin(), {playedAds: {}});
        this.environment = 'local';
        this.adblockDetected = false;
        this.adblockCheckError = false;
        this.requestAdError = false;
        this.adsCollection = {};
        this.window = {};
    }

    videoAd(id, eventKey, props = {})
    {
        return Object.assign({
            id,
            key: 'video-ad-'+id,
            type: {key: AdsConst.ADS_TYPES.EVENT_VIDEO},
            provider: {id: this.providerId},
            enabled: true,
            replay: true,
            eventKey
        }, props);
    }

    bannerAd(id)
    {
        return {
            id,
            key: 'banner-ad-'+id,
            type: {key: AdsConst.ADS_TYPES.BANNER},
            provider: {id: this.providerId},
            enabled: true,
            bannerData: {uiReferenceIds: ['ANY']},
            styles: {width: '300', height: '250'}
        };
    }

    loadSdk()
    {
        this.window.CrazyGames = {
            SDK: {
                getEnvironment: async () => this.environment,
                ad: {
                    hasAdblock: async () => this.answerAdblockCheck(),
                    requestAd: async (adType, callbacks) => this.answerAdRequest(adType, callbacks)
                }
            }
        };
        return this.window.CrazyGames.SDK;
    }

    answerAdRequest(adType, callbacks)
    {
        if(this.requestAdError){
            throw this.requestAdError;
        }
        return this.requestedAds.push({adType, callbacks});
    }

    answerAdblockCheck()
    {
        if(this.adblockCheckError){
            throw this.adblockCheckError;
        }
        return this.adblockDetected;
    }

    createGameManager()
    {
        let gameManager = {
            gameDom: {getWindow: () => this.window},
            events: {on: (eventKey, callback) => this.listeners[eventKey] = callback},
            config: {
                getWithoutLogs: (path, defaultValue) => sc.get(
                    {[AdsConst.CONFIG_PATHS.CLIENT_COLLECTION]: this.adsCollection},
                    path,
                    defaultValue
                )
            },
            getFeature: () => this.adsPlugin,
            audioManager: {changeMuteState: async (muted, paused) => this.muteStates.push([muted, paused])},
            activeRoomEvents: {send: (message) => this.sentMessages.push(message)}
        };
        this.adsPlugin.setupCoreProperties({gameManager, events: gameManager.events});
        return gameManager;
    }

    createProvider(ads)
    {
        for(let ad of ads){
            this.adsCollection[ad.id] = ad;
        }
        return new CrazyGames(
            {id: this.providerId},
            this.createGameManager(),
            AdsProvider.fetchActiveAdsByProviderId(
                this.providerId,
                AdsConst.PROVIDERS.CRAZY_GAMES.VALID_ADS_TYPES,
                this.adsCollection
            ),
            this.loadSdk()
        );
    }

    async activateProvider(ads)
    {
        let provider = this.createProvider(ads);
        await provider.activate();
        return provider;
    }

    async playAndEnd(requestIndex, endCallbackKey, endArgument)
    {
        await this.listeners[this.eventKey]();
        await this.requestedAds[requestIndex].callbacks.adStarted();
        await this.requestedAds[requestIndex].callbacks[endCallbackKey](endArgument);
    }

    async runScheduledTimeout(target, methodName)
    {
        let startedCalls = [];
        let originalMethod = target[methodName].bind(target);
        target[methodName] = (...args) => startedCalls.push(originalMethod(...args));
        this.timeouts.scheduledTimeouts.shift().timeoutCallback();
        target[methodName] = originalMethod;
        return await Promise.all(startedCalls);
    }

}

module.exports.CrazyGamesProviderBuilder = CrazyGamesProviderBuilder;
