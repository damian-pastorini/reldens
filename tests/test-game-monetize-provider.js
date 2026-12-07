/**
 *
 * Reldens - Test GameMonetize Provider
 *
 * Tests the GameMonetize ads provider created the way the SdkHandler creates it (its enabled event video ads and the
 * window SDK object) with a real events manager and the real ads plugin (AdsPlugin, the played ads wait), the SDK
 * events arriving as the reldens.gameMonetizeSdkEvent the SDK options emit, the event videos played by the shared
 * EventVideoAdsPlayer: the SDK_READY event takes the SDK of the window, the ad event shows the banner of that SDK, the
 * CONTENT_PAUSE_REQUESTED event sends AD_STARTED for that ad and mutes and locks the audio, the SDK_GAME_START event
 * sends AD_ENDED and restores the audio; an ad event while the ad plays, or while the requested ad waits for the SDK
 * pause, is ignored (the pause and start report the requested ad) and the next one after its end plays again; an SDK
 * without showBanner logs the SDK not ready, plays nothing and keeps no requested ad, and a rejected showBanner is
 * logged, keeps no requested ad and lets the next ad event show the banner; the SDK pause
 * and start of an ad nobody requested (an ad the SDK plays by itself) mute and restore the audio and block the ad events
 * while it plays, but send nothing and are logged; an ad event before the played
 * ads list arrived retries after the awaitAdsTime and plays once it arrived; without an active room the ad start and
 * end send nothing, are logged with the GameMonetize label and still restore the audio; and a provider without active
 * ads, or with an ad without event key, listens no ad event.
 *
 */

const { BaseTest } = require('./base-test');
const { LoggerOutputCapture } = require('./fixtures/logger-output-capture');
const { ScheduledTimeouts } = require('./fixtures/scheduled-timeouts');
const { GameMonetize } = require('../lib/ads/client/providers/game-monetize');
const { AdsProvider } = require('../lib/ads/client/ads-provider');
const { AdsPlugin } = require('../lib/ads/client/plugin');
const { AdsConst } = require('../lib/ads/constants');
const { EventsManager, Logger } = require('@reldens/utils');

class TestGameMonetizeProvider extends BaseTest
{

    constructor(config)
    {
        super(config);
        this.providerId = 2;
        this.adEventKey = 'reldens.gameMonetizeTestAdEvent';
        this.videoAd = {
            id: 1,
            key: 'game-monetize-video',
            type: {key: AdsConst.ADS_TYPES.EVENT_VIDEO},
            provider: {id: this.providerId},
            enabled: true,
            eventKey: this.adEventKey
        };
    }

    async activateProvider(withShowBanner, playedAds = {}, adsCollection = {[this.videoAd.id]: this.videoAd})
    {
        let setup = {sentMessages: [], muteStates: [], shownBanners: 0, events: new EventsManager(), window: {sdk: {}}};
        if(withShowBanner){
            setup.window.sdk.showBanner = async () => setup.shownBanners++;
        }
        setup.gameManager = {
            gameDom: {getWindow: () => setup.window},
            events: setup.events,
            getFeature: () => setup.adsPlugin,
            audioManager: {changeMuteState: async (muted, locked) => setup.muteStates.push([muted, locked])},
            activeRoomEvents: {send: (message) => setup.sentMessages.push(message)}
        };
        setup.adsPlugin = Object.assign(new AdsPlugin(), {playedAds});
        setup.adsPlugin.setupCoreProperties({gameManager: setup.gameManager, events: setup.events});
        setup.provider = new GameMonetize(
            {id: this.providerId},
            setup.gameManager,
            AdsProvider.fetchActiveAdsByProviderId(
                this.providerId,
                AdsConst.PROVIDERS.GAME_MONETIZE.VALID_ADS_TYPES,
                adsCollection
            ),
            setup.window.sdk
        );
        setup.activated = await setup.provider.activate();
        return setup;
    }

    async emitSdkEvent(setup, eventName)
    {
        await setup.events.emit(AdsConst.EVENTS.GAME_MONETIZE_SDK, {name: eventName});
    }

    async testAnAdBeforeThePlayedAdsListPlaysOnceItArrived()
    {
        await this.test('an ad event before the played ads list arrived waits for it and plays once it arrived', async () => {
            let setup = await this.activateProvider(true, null);
            let timeouts = new ScheduledTimeouts();
            await timeouts.capture(async () => await setup.events.emit(this.adEventKey, {}));
            let waitingState = [
                timeouts.scheduledTimeouts.map(scheduledTimeout => scheduledTimeout.delayMs),
                setup.shownBanners,
                setup.provider.eventVideoAdsPlayer.requestedAd
            ];
            setup.adsPlugin.playedAds = {};
            await timeouts.scheduledTimeouts.shift().timeoutCallback();
            await this.emitSdkEvent(setup, 'CONTENT_PAUSE_REQUESTED');
            this.assert.deepStrictEqual(
                [waitingState, setup.shownBanners, setup.sentMessages],
                [[[AdsConst.AWAIT_ADS_TIME], 0, false], 1, [{act: AdsConst.ACTIONS.AD_STARTED, ads_id: this.videoAd.id}]]
            );
        });
    }

    async testAdMessagesWithoutAnActiveRoomAreLoggedAndTheAudioRestored()
    {
        await this.test('the ad start and end without an active room send nothing, log GameMonetize and restore the audio', async () => {
            let setup = await this.activateProvider(true);
            await setup.events.emit(this.adEventKey, {});
            setup.gameManager.activeRoomEvents = null;
            let loggedText = await LoggerOutputCapture.capture(Logger.logLevels.warning, async () => {
                await this.emitSdkEvent(setup, 'CONTENT_PAUSE_REQUESTED');
                await this.emitSdkEvent(setup, 'SDK_GAME_START');
            });
            this.assert.deepStrictEqual(
                [
                    loggedText.split('GameMonetize - RoomEvents ').length - 1,
                    setup.sentMessages,
                    setup.muteStates,
                    setup.provider.eventVideoAdsPlayer.isPlayingAd
                ],
                [2, [], [[true, true], [false, false]], false]
            );
        });
    }

    async testAnAdSendsItsStartAndEndAndMutesTheAudioWhileItPlays()
    {
        await this.test('the SDK ready, pause and start events show the ready SDK banner and send the ad start and end', async () => {
            let setup = await this.activateProvider(true);
            let readySdkBanners = [];
            setup.window.sdk = {showBanner: async () => readySdkBanners.push(this.videoAd.id)};
            await this.emitSdkEvent(setup, 'SDK_READY');
            await setup.events.emit(this.adEventKey, {});
            await this.emitSdkEvent(setup, 'CONTENT_PAUSE_REQUESTED');
            let playingAfterPause = setup.provider.eventVideoAdsPlayer.isPlayingAd;
            await this.emitSdkEvent(setup, 'SDK_GAME_START');
            this.assert.deepStrictEqual([setup.shownBanners, readySdkBanners], [0, [this.videoAd.id]]);
            this.assert.deepStrictEqual(
                [playingAfterPause, setup.provider.eventVideoAdsPlayer.isPlayingAd, setup.sentMessages, setup.muteStates],
                [
                    true,
                    false,
                    [
                        {act: AdsConst.ACTIONS.AD_STARTED, ads_id: this.videoAd.id},
                        {act: AdsConst.ACTIONS.AD_ENDED, ads_id: this.videoAd.id}
                    ],
                    [[true, true], [false, false]]
                ]
            );
        });
    }

    async testAnAdEventWhileAnAdPlaysIsIgnored()
    {
        await this.test('an ad event while the ad plays is ignored and the next one after its end plays again', async () => {
            let setup = await this.activateProvider(true);
            await setup.events.emit(this.adEventKey, {});
            await this.emitSdkEvent(setup, 'CONTENT_PAUSE_REQUESTED');
            await setup.events.emit(this.adEventKey, {});
            let bannersWhilePlaying = setup.shownBanners;
            await this.emitSdkEvent(setup, 'SDK_GAME_START');
            await setup.events.emit(this.adEventKey, {});
            this.assert.deepStrictEqual([bannersWhilePlaying, setup.shownBanners], [1, 2]);
        });
    }

    async testAnAdEventWhileAnAdIsRequestedIsIgnored()
    {
        await this.test('an ad event while the requested ad waits for the SDK pause shows no banner and the SDK pause and start report the requested ad', async () => {
            let otherAd = Object.assign({}, this.videoAd, {id: 2, eventKey: this.adEventKey+'Other'});
            let setup = await this.activateProvider(true, {}, {[this.videoAd.id]: this.videoAd, [otherAd.id]: otherAd});
            await setup.events.emit(this.adEventKey, {});
            await setup.events.emit(otherAd.eventKey, {});
            let bannersWhileRequested = setup.shownBanners;
            await this.emitSdkEvent(setup, 'CONTENT_PAUSE_REQUESTED');
            await this.emitSdkEvent(setup, 'SDK_GAME_START');
            await setup.events.emit(otherAd.eventKey, {});
            await this.emitSdkEvent(setup, 'CONTENT_PAUSE_REQUESTED');
            this.assert.deepStrictEqual(
                [bannersWhileRequested, setup.shownBanners, setup.sentMessages],
                [
                    1,
                    2,
                    [
                        {act: AdsConst.ACTIONS.AD_STARTED, ads_id: this.videoAd.id},
                        {act: AdsConst.ACTIONS.AD_ENDED, ads_id: this.videoAd.id},
                        {act: AdsConst.ACTIONS.AD_STARTED, ads_id: otherAd.id}
                    ]
                ]
            );
        });
    }

    async testARejectedShowBannerIsLoggedAndReleasesThePlayer()
    {
        await this.test('a rejected showBanner is logged, keeps no requested ad, changes no audio and the next ad event shows the banner', async () => {
            let setup = await this.activateProvider(true);
            let showBanner = setup.window.sdk.showBanner;
            setup.window.sdk.showBanner = () => Promise.reject(new Error('Mocked showBanner error.'));
            let loggedText = await LoggerOutputCapture.capture(
                Logger.logLevels.error,
                async () => await setup.events.emit(this.adEventKey, {})
            );
            let requestedAdAfterRejection = setup.provider.eventVideoAdsPlayer.requestedAd;
            setup.window.sdk.showBanner = showBanner;
            await setup.events.emit(this.adEventKey, {});
            this.assert.deepStrictEqual(
                [
                    loggedText.includes('GameMonetize - Video ad request failed.'),
                    requestedAdAfterRejection,
                    setup.muteStates,
                    setup.sentMessages,
                    setup.shownBanners
                ],
                [true, false, [], [], 1]
            );
        });
    }

    async testAnSdkWithoutShowBannerPlaysNothing()
    {
        await this.test('an SDK without showBanner logs the SDK not ready, plays nothing and keeps no requested ad', async () => {
            let setup = await this.activateProvider(false);
            let loggedText = await LoggerOutputCapture.capture(
                Logger.logLevels.critical,
                async () => await setup.events.emit(this.adEventKey, {})
            );
            this.assert.deepStrictEqual(
                [
                    loggedText.includes('GameMonetize SDK not ready.'),
                    setup.provider.eventVideoAdsPlayer.isPlayingAd,
                    setup.provider.eventVideoAdsPlayer.requestedAd,
                    setup.sentMessages
                ],
                [true, false, false, []]
            );
        });
    }

    async testTheSdkAdsNobodyRequestedOnlyMuteTheAudio()
    {
        await this.test('the SDK pause and start of an ad nobody requested mute and restore the audio, block the ad events while it plays, send nothing and are logged', async () => {
            let setup = await this.activateProvider(true);
            let sdkAdState = {};
            let loggedText = await LoggerOutputCapture.capture(Logger.logLevels.info, async () => {
                await this.emitSdkEvent(setup, 'CONTENT_PAUSE_REQUESTED');
                sdkAdState.isPlayingOnPause = setup.provider.eventVideoAdsPlayer.isPlayingAd;
                await setup.events.emit(this.adEventKey, {});
                sdkAdState.bannersWhilePlaying = setup.shownBanners;
                await this.emitSdkEvent(setup, 'SDK_GAME_START');
            });
            this.assert.deepStrictEqual(
                [
                    sdkAdState,
                    setup.provider.eventVideoAdsPlayer.isPlayingAd,
                    setup.sentMessages,
                    setup.muteStates,
                    loggedText.includes('GameMonetize - Ad started without a requested ad.'),
                    loggedText.includes('GameMonetize - Ad ended without a requested ad.')
                ],
                [{isPlayingOnPause: true, bannersWhilePlaying: 0}, false, [], [[true, true], [false, false]], true, true]
            );
        });
    }

    async testAProviderWithoutActiveAdsOrEventKeyListensNoAdEvent()
    {
        await this.test('a provider without active ads, or with an ad without event key, listens no ad event', async () => {
            let noAdsSetup = await this.activateProvider(true, {}, {});
            let noEventKeyAd = Object.assign({}, this.videoAd, {eventKey: ''});
            let loggedText = '';
            let noEventKeySetup = false;
            loggedText = await LoggerOutputCapture.capture(Logger.logLevels.warning, async () => {
                noEventKeySetup = await this.activateProvider(true, {}, {[noEventKeyAd.id]: noEventKeyAd});
            });
            await noEventKeySetup.events.emit(this.adEventKey, {});
            this.assert.deepStrictEqual(
                [
                    noAdsSetup.activated,
                    noEventKeySetup.shownBanners,
                    loggedText.includes('GameMonetize - Missing event key.')
                ],
                [false, 0, true]
            );
        });
    }

}

module.exports.TestGameMonetizeProvider = TestGameMonetizeProvider;
