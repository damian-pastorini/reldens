/**
 *
 * Reldens - Test Ads SDK Provider
 *
 * Tests how the SdkHandler starts an ads provider with its SDK: a provider with no SDK window path (GoogleAdSense) is
 * never started; while the SDK object of the provider is missing it is looked up again every sdkRetryTime up to
 * sdkMaxRetries times (500 ms and 10 when missing or zero, the given ones kept) and then logged as not found with no
 * provider created; an SDK object found on a retry starts the provider once with it and stops the look up; each started
 * provider gets the enabled ads of its provider id with one of its own ad types (CrazyGames banners and event videos,
 * GameMonetize event videos only), none when the handler has no game manager; a provider whose activation fails is
 * logged and answered as not started; the providers setup without a game DOM or a providers object starts nothing; and
 * the CrazyGames banner refresh time missing or zero is 60000 ms and a given one is kept.
 *
 */

const { BaseTest } = require('./base-test');
const { CrazyGamesProviderBuilder } = require('./fixtures/crazy-games-provider-builder');
const { LoggerOutputCapture } = require('./fixtures/logger-output-capture');
const { SdkHandler } = require('../lib/ads/client/sdk-handler');
const { CrazyGames } = require('../lib/ads/client/providers/crazy-games');
const { GameMonetize } = require('../lib/ads/client/providers/game-monetize');
const { GoogleAdSense } = require('../lib/ads/client/providers/google-ad-sense');
const { AdsConst } = require('../lib/ads/constants');
const { Logger, sc } = require('@reldens/utils');

class TestAdsSdkProvider extends BaseTest
{

    createCrazyGamesProvider(providerProps)
    {
        return Object.assign(
            {id: 1, key: 'crazyGames', classDefinition: CrazyGames, providerConstants: AdsConst.PROVIDERS.CRAZY_GAMES},
            providerProps
        );
    }

    createGameMonetizeProvider()
    {
        return {
            id: 2,
            key: 'gameMonetize',
            classDefinition: GameMonetize,
            providerConstants: AdsConst.PROVIDERS.GAME_MONETIZE
        };
    }

    async lookUpMissingSdk(providerProps)
    {
        let builder = new CrazyGamesProviderBuilder();
        let gameManager = builder.createGameManager();
        let sdkHandler = new SdkHandler({gameManager, gameDom: gameManager.gameDom});
        let provider = this.createCrazyGamesProvider(providerProps);
        let lookUp = {retryDelays: []};
        lookUp.isNotFoundLogged = (await LoggerOutputCapture.capture(Logger.logLevels.critical, async () => {
            lookUp.retryDelays = await builder.timeouts.capture(async () => {
                await sdkHandler.startProvider(provider, 0);
                return builder.timeouts.runAll();
            });
        })).includes('crazyGames - SDK object not found.');
        return [lookUp.isNotFoundLogged, lookUp.retryDelays, sc.hasOwn(provider, 'service')];
    }

    async testAMissingSdkIsLookedUpWithTheDefaultTimes()
    {
        await this.test('a missing SDK object is looked up every 500 ms up to 10 times when the retry time and maximum retries are missing or zero, then logged as not found', async () => {
            let defaultLookUp = [true, new Array(10).fill(500), false];
            this.assert.deepStrictEqual(
                [await this.lookUpMissingSdk({}), await this.lookUpMissingSdk({sdkRetryTime: 0, sdkMaxRetries: 0})],
                [defaultLookUp, defaultLookUp]
            );
        });
    }

    async testAMissingSdkIsLookedUpWithTheGivenTimes()
    {
        await this.test('a missing SDK object is looked up with the given retry time and maximum retries', async () => {
            this.assert.deepStrictEqual(
                await this.lookUpMissingSdk({sdkRetryTime: 700, sdkMaxRetries: 3}),
                [true, [700, 700, 700], false]
            );
        });
    }

    async testASdkFoundOnARetryStartsTheProviderOnce()
    {
        await this.test('an SDK object found on a retry starts the provider once with it and stops the look up', async () => {
            let builder = new CrazyGamesProviderBuilder();
            let gameManager = builder.createGameManager();
            let sdkHandler = new SdkHandler({gameManager, gameDom: gameManager.gameDom});
            let provider = this.createCrazyGamesProvider({});
            let startedProvider = await builder.timeouts.capture(async () => {
                await sdkHandler.startProvider(provider, 0);
                builder.loadSdk();
                return [
                    await builder.runScheduledTimeout(sdkHandler, 'startProvider'),
                    provider.service instanceof CrazyGames,
                    provider.service.sdk === builder.window.CrazyGames.SDK
                ];
            });
            this.assert.deepStrictEqual(
                [startedProvider, builder.timeouts.scheduledTimeouts.length],
                [[[true], true, true], 0]
            );
        });
    }

    async testAProviderWithoutSdkWindowPathIsNeverStarted()
    {
        await this.test('a provider without an SDK window path is never started', async () => {
            let builder = new CrazyGamesProviderBuilder();
            let gameManager = builder.createGameManager();
            let sdkHandler = new SdkHandler({gameManager, gameDom: gameManager.gameDom});
            let provider = {id: 3, key: 'googleAdSense', classDefinition: GoogleAdSense};
            let isStarted = await builder.timeouts.capture(async () => await sdkHandler.startProvider(provider, 0));
            this.assert.deepStrictEqual(
                [isStarted, sc.hasOwn(provider, 'service'), builder.timeouts.scheduledTimeouts],
                [false, false, []]
            );
        });
    }

    async testEachStartedProviderKeepsItsEnabledAdsOfItsTypes()
    {
        await this.test('each started provider keeps only the enabled ads of its provider id with one of its own ad types', async () => {
            let builder = new CrazyGamesProviderBuilder();
            builder.environment = AdsConst.ENVIRONMENTS.DISABLED;
            let otherProvider = {provider: {id: 2}};
            builder.adsCollection = {
                1: builder.videoAd(1, builder.eventKey),
                2: builder.bannerAd(2),
                3: builder.videoAd(3, builder.eventKey, {enabled: false}),
                4: builder.videoAd(4, builder.eventKey, otherProvider),
                5: Object.assign(builder.bannerAd(5), otherProvider)
            };
            let gameManager = builder.createGameManager();
            gameManager.events.offWithKey = () => true;
            gameManager.events.onWithKey = () => true;
            let sdkHandler = new SdkHandler({gameManager, gameDom: gameManager.gameDom});
            let crazyGames = this.createCrazyGamesProvider({});
            let gameMonetize = this.createGameMonetizeProvider();
            await sdkHandler.activateProvider(crazyGames, builder.loadSdk());
            await sdkHandler.activateProvider(gameMonetize, {showBanner: async () => true});
            this.assert.deepStrictEqual(
                [Object.keys(crazyGames.service.activeAds), Object.keys(gameMonetize.service.activeAds)],
                [['1', '2'], ['4']]
            );
        });
    }

    async testAHandlerWithoutGameManagerStartsProvidersWithoutAds()
    {
        await this.test('the providers a handler without a game manager starts have no active ads', async () => {
            let builder = new CrazyGamesProviderBuilder();
            builder.environment = AdsConst.ENVIRONMENTS.DISABLED;
            let sdkHandler = new SdkHandler({gameDom: {getWindow: () => builder.window}});
            let crazyGames = this.createCrazyGamesProvider({});
            let gameMonetize = this.createGameMonetizeProvider();
            await sdkHandler.activateProvider(crazyGames, builder.loadSdk());
            await sdkHandler.activateProvider(gameMonetize, {showBanner: async () => true});
            this.assert.deepStrictEqual([crazyGames.service.activeAds, gameMonetize.service.activeAds], [{}, {}]);
        });
    }

    async testAFailedActivationIsLoggedAsNotStarted()
    {
        await this.test('a provider whose activation fails is logged and answered as not started', async () => {
            let builder = new CrazyGamesProviderBuilder();
            let gameManager = builder.createGameManager();
            let sdkHandler = new SdkHandler({gameManager, gameDom: gameManager.gameDom});
            let provider = this.createCrazyGamesProvider({});
            let sdk = builder.loadSdk();
            sdk.getEnvironment = async () => Promise.reject(new Error('SDK environment error.'));
            let isStarted = true;
            let criticalLog = await LoggerOutputCapture.capture(Logger.logLevels.critical, async () => {
                isStarted = await sdkHandler.activateProvider(provider, sdk);
            });
            this.assert.deepStrictEqual(
                [isStarted, criticalLog.includes('Ads SDK activation failed: crazyGames')],
                [false, true]
            );
        });
    }

    async testTheSetupWithoutGameDomOrProvidersStartsNothing()
    {
        await this.test('the providers setup without a game DOM or without a providers object starts nothing', async () => {
            let builder = new CrazyGamesProviderBuilder();
            let gameManager = builder.createGameManager();
            let provider = this.createCrazyGamesProvider({});
            builder.loadSdk();
            let setupResults = {};
            let errorLog = await LoggerOutputCapture.capture(Logger.logLevels.error, async () => {
                setupResults.withoutGameDom = await new SdkHandler({gameManager}).setupProvidersSdk({crazyGames: provider});
            });
            setupResults.withoutProviders = await new SdkHandler({gameManager, gameDom: gameManager.gameDom})
                .setupProvidersSdk(false);
            this.assert.deepStrictEqual(
                [setupResults, errorLog.includes('Undefined GameDOM on SdkHandler.'), sc.hasOwn(provider, 'service')],
                [{withoutGameDom: false, withoutProviders: false}, true, false]
            );
        });
    }

    async testTheCrazyGamesBannerRefreshTimeTakesItsDefault()
    {
        await this.test('the CrazyGames banner refresh time missing or zero is 60000 ms and a given one is kept', async () => {
            let builder = new CrazyGamesProviderBuilder();
            let sdk = builder.loadSdk();
            let refreshTimes = [{}, {sdkBannerRefreshTime: 0}, {sdkBannerRefreshTime: 30000}].map((refreshProps) => new CrazyGames(
                Object.assign({id: 1}, refreshProps),
                builder.createGameManager(),
                {},
                sdk
            ).metaData.sdkBannerRefreshTime);
            this.assert.deepStrictEqual(refreshTimes, [60000, 60000, 30000]);
        });
    }

}

module.exports.TestAdsSdkProvider = TestAdsSdkProvider;
