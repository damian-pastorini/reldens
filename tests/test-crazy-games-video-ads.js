/**
 *
 * Reldens - Test CrazyGames Video Ads
 *
 * Tests the CrazyGames provider created the way the SdkHandler creates it (its active ads and the SDK object) and its
 * event videos played by the shared EventVideoAdsPlayer: a disabled SDK environment or an adblock on the activation
 * listens no ad, an adblock check that throws is taken as no adblock, an enabled environment listens the video ads
 * and the UI banners; an ad event requests the SDK ad (midgame, or rewarded with a reward item) and an environment
 * disabled after the activation requests nothing and keeps no requested ad; an ad event while another one plays, or
 * of a played non replay ad, requests nothing; an ad fired before the played ads list arrived is requested after the
 * wait; the audio is muted when the SDK starts the ad and restored when it ends or fails, with the AD_STARTED,
 * AD_ENDED and AD_FAILED messages sent to the room active when each one is sent (logged with the CrazyGames label when
 * there is none); an ad failed before its start still sends its failure and restores the audio, and a repeated SDK end
 * callback of an ad already ended sends no message, only restores the audio again and is logged.
 *
 */

const { BaseTest } = require('./base-test');
const { CrazyGamesProviderBuilder } = require('./fixtures/crazy-games-provider-builder');
const { LoggerOutputCapture } = require('./fixtures/logger-output-capture');
const { AdsConst } = require('../lib/ads/constants');
const { Logger } = require('@reldens/utils');

class TestCrazyGamesVideoAds extends BaseTest
{

    async createActiveProvider(builder, videoAds)
    {
        let provider = builder.createProvider(videoAds);
        await provider.activate();
        this.assert.deepStrictEqual(Object.keys(builder.listeners), videoAds.map(videoAd => videoAd.eventKey));
        return provider;
    }

    async expectNoAdListened(builder, expectedEnvironment)
    {
        let provider = builder.createProvider([builder.videoAd(5, builder.eventKey), builder.bannerAd(6)]);
        this.assert.strictEqual(await provider.activate(), false);
        this.assert.deepStrictEqual(
            [provider.environment, builder.listeners, builder.requestedAds],
            [expectedEnvironment, {}, []]
        );
    }

    async playAndEnd(builder, requestIndex, endCallbackKey, endArgument)
    {
        await builder.listeners[builder.eventKey]();
        await builder.requestedAds[requestIndex].callbacks.adStarted();
        await builder.requestedAds[requestIndex].callbacks[endCallbackKey](endArgument);
    }

    async testDisabledEnvironmentRequestsNoAd()
    {
        await this.test('a disabled SDK environment on the activation listens no video ad and no UI banner', async () => {
            let builder = new CrazyGamesProviderBuilder();
            builder.environment = AdsConst.ENVIRONMENTS.DISABLED;
            await this.expectNoAdListened(builder, AdsConst.ENVIRONMENTS.DISABLED);
        });
    }

    async testEnvironmentDisabledAfterTheActivationRequestsNoAd()
    {
        await this.test('an SDK environment disabled after the activation requests no ad and keeps no requested ad', async () => {
            let builder = new CrazyGamesProviderBuilder();
            let provider = await this.createActiveProvider(builder, [builder.videoAd(5, builder.eventKey)]);
            builder.environment = AdsConst.ENVIRONMENTS.DISABLED;
            this.assert.strictEqual(await builder.listeners[builder.eventKey](), false);
            this.assert.deepStrictEqual(
                [builder.requestedAds, builder.sentMessages, provider.eventVideoAdsPlayer.requestedAd],
                [[], [], false]
            );
        });
    }

    async testEnabledEnvironmentListensTheVideoAdsAndUiBanners()
    {
        await this.test('an enabled SDK environment without adblock listens the video ads and the UI banners', async () => {
            let builder = new CrazyGamesProviderBuilder();
            let provider = builder.createProvider([builder.videoAd(5, builder.eventKey), builder.bannerAd(6)]);
            await provider.activate();
            this.assert.deepStrictEqual(
                [provider.environment, Object.keys(builder.listeners)],
                [builder.environment, [builder.eventKey, 'reldens.openUI', 'reldens.closeUI']]
            );
        });
    }

    async testAdblockListensNoAd()
    {
        await this.test('an adblock detected on the activation listens no video ad and no UI banner', async () => {
            let builder = new CrazyGamesProviderBuilder();
            builder.adblockDetected = true;
            await this.expectNoAdListened(builder, builder.environment);
        });
    }

    async testAdblockCheckErrorIsTakenAsNoAdblock()
    {
        await this.test('an adblock check that throws is taken as no adblock and the ad is requested', async () => {
            let builder = new CrazyGamesProviderBuilder();
            builder.adblockCheckError = new Error('Mocked adblock check error.');
            await this.createActiveProvider(builder, [builder.videoAd(5, builder.eventKey)]);
            await builder.listeners[builder.eventKey]();
            this.assert.strictEqual(builder.requestedAds.length, 1);
        });
    }

    async testAdEventWhileAnotherAdPlaysRequestsNothing()
    {
        await this.test('an ad event while another ad is playing requests nothing', async () => {
            let builder = new CrazyGamesProviderBuilder();
            await this.createActiveProvider(builder, [builder.videoAd(5, builder.eventKey)]);
            await builder.listeners[builder.eventKey]();
            await builder.requestedAds[0].callbacks.adStarted();
            this.assert.strictEqual(await builder.listeners[builder.eventKey](), false);
            this.assert.strictEqual(builder.requestedAds.length, 1);
            this.assert.deepStrictEqual(builder.sentMessages, [{act: AdsConst.ACTIONS.AD_STARTED, ads_id: 5}]);
        });
    }

    async testPlayedNonReplayAdIsNotRequestedAgain()
    {
        await this.test('a played non replay ad is not requested again and a played replay ad is', async () => {
            let builder = new CrazyGamesProviderBuilder();
            let replayEventKey = builder.eventKey+'-replay';
            builder.adsPlugin.playedAds = {5: {ads_id: 5}, 6: {ads_id: 6}};
            await this.createActiveProvider(builder, [
                builder.videoAd(5, builder.eventKey, {replay: false}),
                builder.videoAd(6, replayEventKey, {replay: true})
            ]);
            await builder.listeners[builder.eventKey]();
            this.assert.deepStrictEqual(builder.requestedAds, []);
            await builder.listeners[replayEventKey]();
            this.assert.strictEqual(builder.requestedAds.length, 1);
        });
    }

    async testAdWaitsForThePlayedAdsList()
    {
        await this.test('an ad fired before the played ads list arrived is requested after the wait', async () => {
            let builder = new CrazyGamesProviderBuilder();
            builder.adsPlugin.playedAds = null;
            let provider = await this.createActiveProvider(builder, [builder.videoAd(5, builder.eventKey)]);
            this.assert.strictEqual(
                await builder.timeouts.capture(async () => await builder.listeners[builder.eventKey]()),
                false
            );
            this.assert.deepStrictEqual(
                builder.timeouts.scheduledTimeouts.map(scheduledTimeout => scheduledTimeout.delayMs),
                [AdsConst.AWAIT_ADS_TIME]
            );
            this.assert.deepStrictEqual(builder.requestedAds, []);
            builder.adsPlugin.playedAds = {};
            this.assert.deepStrictEqual(await builder.runScheduledTimeout(provider.eventVideoAdsPlayer, 'play'), [true]);
            this.assert.strictEqual(builder.requestedAds.length, 1);
        });
    }

    async testAudioIsMutedWhileTheAdPlays()
    {
        await this.test('the audio is muted when the ad starts and restored when it ends or fails, with the ad messages', async () => {
            let builder = new CrazyGamesProviderBuilder();
            let provider = await this.createActiveProvider(builder, [builder.videoAd(5, builder.eventKey)]);
            await builder.listeners[builder.eventKey]();
            let muteStatesBeforeStart = [...builder.muteStates];
            await builder.requestedAds[0].callbacks.adStarted();
            await builder.requestedAds[0].callbacks.adFinished();
            let isPlayingAfterEnd = provider.eventVideoAdsPlayer.isPlayingAd;
            await this.playAndEnd(builder, 1, 'adError', 'Mocked error.');
            this.assert.deepStrictEqual(
                [muteStatesBeforeStart, isPlayingAfterEnd, provider.eventVideoAdsPlayer.isPlayingAd, builder.muteStates],
                [[], false, false, [[true, true], [false, false], [true, true], [false, false]]]
            );
            this.assert.deepStrictEqual(builder.sentMessages, [
                {act: AdsConst.ACTIONS.AD_STARTED, ads_id: 5},
                {act: AdsConst.ACTIONS.AD_ENDED, ads_id: 5},
                {act: AdsConst.ACTIONS.AD_STARTED, ads_id: 5},
                {act: AdsConst.ACTIONS.AD_FAILED, ads_id: 5, error: 'Mocked error.'}
            ]);
        });
    }

    async testAnAdFailedBeforeItsStartSendsTheFailure()
    {
        await this.test('an ad failed before its start sends its failure, restores the audio and lets the next ad play', async () => {
            let builder = new CrazyGamesProviderBuilder();
            let provider = await this.createActiveProvider(builder, [builder.videoAd(5, builder.eventKey)]);
            await builder.listeners[builder.eventKey]();
            await builder.requestedAds[0].callbacks.adError('Mocked error.');
            let nextPlay = await builder.listeners[builder.eventKey]();
            this.assert.deepStrictEqual(
                [builder.sentMessages, builder.muteStates, provider.eventVideoAdsPlayer.isPlayingAd, nextPlay],
                [[{act: AdsConst.ACTIONS.AD_FAILED, ads_id: 5, error: 'Mocked error.'}], [[false, false]], false, true]
            );
        });
    }

    async testARepeatedEndCallbackOfAnEndedAdOnlyRestoresTheAudio()
    {
        await this.test('a repeated SDK end callback of an ad already ended sends nothing, only restores the audio again and is logged', async () => {
            let builder = new CrazyGamesProviderBuilder();
            await this.createActiveProvider(builder, [builder.videoAd(5, builder.eventKey)]);
            await this.playAndEnd(builder, 0, 'adFinished');
            let messagesAfterEnd = [...builder.sentMessages];
            let muteStatesAfterEnd = [...builder.muteStates];
            let loggedText = await LoggerOutputCapture.capture(Logger.logLevels.info, async () => {
                await builder.requestedAds[0].callbacks.adFinished();
            });
            this.assert.deepStrictEqual(
                [
                    builder.sentMessages,
                    builder.muteStates,
                    loggedText.includes('CrazyGames - Ad ended without a requested ad.')
                ],
                [messagesAfterEnd, [...muteStatesAfterEnd, [false, false]], true]
            );
        });
    }

    async testAdMessagesWithoutAnActiveRoomAreLoggedAndTheAudioRestored()
    {
        await this.test('the ad messages without an active room send nothing, log CrazyGames and restore the audio', async () => {
            let builder = new CrazyGamesProviderBuilder();
            let provider = await this.createActiveProvider(builder, [builder.videoAd(5, builder.eventKey)]);
            provider.eventVideoAdsPlayer.gameManager.activeRoomEvents = null;
            let loggedText = await LoggerOutputCapture.capture(Logger.logLevels.warning, async () => {
                await this.playAndEnd(builder, 0, 'adFinished');
                await this.playAndEnd(builder, 1, 'adError', 'Mocked error.');
            });
            this.assert.deepStrictEqual(
                [
                    loggedText.split('CrazyGames - RoomEvents ').length - 1,
                    builder.sentMessages,
                    builder.muteStates,
                    provider.eventVideoAdsPlayer.isPlayingAd
                ],
                [4, [], [[true, true], [false, false], [true, true], [false, false]], false]
            );
        });
    }

    async testAdMessagesGoToTheRoomActiveWhenSent()
    {
        await this.test('the ad end message goes to the room active when the ad ends, not the one of the ad start', async () => {
            let builder = new CrazyGamesProviderBuilder();
            let provider = await this.createActiveProvider(builder, [builder.videoAd(5, builder.eventKey)]);
            let nextRoomMessages = [];
            await builder.listeners[builder.eventKey]();
            await builder.requestedAds[0].callbacks.adStarted();
            provider.eventVideoAdsPlayer.gameManager.activeRoomEvents = {
                send: (message) => nextRoomMessages.push(message)
            };
            await builder.requestedAds[0].callbacks.adFinished();
            this.assert.deepStrictEqual(
                [builder.sentMessages, nextRoomMessages],
                [[{act: AdsConst.ACTIONS.AD_STARTED, ads_id: 5}], [{act: AdsConst.ACTIONS.AD_ENDED, ads_id: 5}]]
            );
        });
    }

    async testAdTypeFollowsTheRewardItem()
    {
        await this.test('an ad without reward item is requested as midgame and one with a reward item as rewarded', async () => {
            let builder = new CrazyGamesProviderBuilder();
            let rewardedEventKey = builder.eventKey+'-rewarded';
            await this.createActiveProvider(builder, [
                builder.videoAd(5, builder.eventKey),
                builder.videoAd(6, rewardedEventKey, {rewardItemKey: 'coins'})
            ]);
            await this.playAndEnd(builder, 0, 'adFinished');
            await builder.listeners[rewardedEventKey]();
            this.assert.deepStrictEqual(builder.requestedAds.map(requestedAd => requestedAd.adType), ['midgame', 'rewarded']);
        });
    }

}

module.exports.TestCrazyGamesVideoAds = TestCrazyGamesVideoAds;
