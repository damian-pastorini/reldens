/**
 *
 * Reldens - Test CrazyGames Ad Requests
 *
 * Tests the CrazyGames event video requests of the shared EventVideoAdsPlayer (CrazyGamesProviderBuilder, the SDK stub
 * records every requested ad with its callbacks): an ad event while another ad request waits for its SDK start requests
 * nothing, so each request reports its own ad; a rejected SDK ad request is logged, keeps no requested ad, changes no
 * audio and lets the next ad event request again; and the SDK callbacks of an ended request (a repeated end, or any
 * callback while the next request of the same or another ad waits) send nothing, keep the audio and the waiting
 * request, and are logged.
 *
 */

const { BaseTest } = require('./base-test');
const { CrazyGamesProviderBuilder } = require('./fixtures/crazy-games-provider-builder');
const { LoggerOutputCapture } = require('./fixtures/logger-output-capture');
const { AdsConst } = require('../lib/ads/constants');
const { Logger } = require('@reldens/utils');

class TestCrazyGamesAdRequests extends BaseTest
{

    constructor(config)
    {
        super(config);
        this.startedLog = 'CrazyGames - Ad-started callback of an ad request already ended.';
        this.endedLog = 'CrazyGames - Ad-ended callback of an ad request already ended.';
        this.otherEventKeySuffix = '-other';
        this.adPlayedMuteStates = [[true, true], [false, false]];
    }

    async activateTwoAdsProvider(builder)
    {
        return await builder.activateProvider([
            builder.videoAd(5, builder.eventKey),
            builder.videoAd(6, builder.eventKey+this.otherEventKeySuffix)
        ]);
    }

    async runEndedRequestCallbacks(builder, requestIndexes)
    {
        let loggedText = await LoggerOutputCapture.capture(Logger.logLevels.info, async () => {
            for(let requestIndex of requestIndexes){
                let callbacks = builder.requestedAds[requestIndex].callbacks;
                await callbacks.adStarted();
                await callbacks.adFinished();
                await callbacks.adError('Mocked late error.');
            }
        });
        let logsCounts = [];
        for(let logMessage of [this.startedLog, this.endedLog]){
            logsCounts.push(loggedText.split(logMessage).length - 1);
        }
        return logsCounts;
    }

    adMessages(adsIds)
    {
        let messages = [];
        for(let adId of adsIds){
            messages.push({act: AdsConst.ACTIONS.AD_STARTED, ads_id: adId}, {act: AdsConst.ACTIONS.AD_ENDED, ads_id: adId});
        }
        return messages;
    }

    async testAnAdEventWhileAnotherAdIsRequestedRequestsNothing()
    {
        await this.test('an ad event while another ad request waits for its SDK start requests nothing and each request reports its own ad', async () => {
            let builder = new CrazyGamesProviderBuilder();
            let otherEventKey = builder.eventKey+this.otherEventKeySuffix;
            let provider = await this.activateTwoAdsProvider(builder);
            let firstPlay = builder.listeners[builder.eventKey]();
            let otherPlay = await builder.listeners[otherEventKey]();
            let requestState = [await firstPlay, otherPlay, builder.requestedAds.length];
            await builder.requestedAds[0].callbacks.adStarted();
            await builder.requestedAds[0].callbacks.adFinished();
            await builder.listeners[otherEventKey]();
            await builder.requestedAds[1].callbacks.adError('Mocked error.');
            this.assert.deepStrictEqual(
                [requestState, builder.sentMessages, provider.eventVideoAdsPlayer.requestedAd],
                [
                    [true, false, 1],
                    [
                        ...this.adMessages([5]),
                        {act: AdsConst.ACTIONS.AD_FAILED, ads_id: 6, error: 'Mocked error.'}
                    ],
                    false
                ]
            );
        });
    }

    async testARejectedAdRequestIsLoggedAndReleasesThePlayer()
    {
        await this.test('a rejected SDK ad request is logged, keeps no requested ad, changes no audio and the next ad event requests again', async () => {
            let builder = new CrazyGamesProviderBuilder();
            let provider = await builder.activateProvider([builder.videoAd(5, builder.eventKey)]);
            builder.requestAdError = new Error('Mocked ad request error.');
            let rejectedPlay = true;
            let loggedText = await LoggerOutputCapture.capture(Logger.logLevels.error, async () => {
                rejectedPlay = await builder.listeners[builder.eventKey]();
            });
            let requestedAdAfterRejection = provider.eventVideoAdsPlayer.requestedAd;
            builder.requestAdError = false;
            let nextPlay = await builder.listeners[builder.eventKey]();
            this.assert.deepStrictEqual(
                [
                    rejectedPlay,
                    loggedText.includes('CrazyGames - Video ad request failed.'),
                    requestedAdAfterRejection,
                    builder.muteStates,
                    builder.sentMessages,
                    nextPlay,
                    builder.requestedAds.length
                ],
                [false, true, false, [], [], true, 1]
            );
        });
    }

    async testARepeatedEndCallbackOfAnEndedAdChangesNothing()
    {
        await this.test('a repeated SDK end callback of an ad already ended sends nothing, keeps the audio and is logged', async () => {
            let builder = new CrazyGamesProviderBuilder();
            await builder.activateProvider([builder.videoAd(5, builder.eventKey)]);
            await builder.playAndEnd(0, 'adFinished');
            let loggedText = await LoggerOutputCapture.capture(Logger.logLevels.info, async () => {
                await builder.requestedAds[0].callbacks.adFinished();
            });
            this.assert.deepStrictEqual(
                [builder.sentMessages, builder.muteStates, loggedText.includes(this.endedLog)],
                [this.adMessages([5]), this.adPlayedMuteStates, true]
            );
        });
    }

    async testTheCallbacksOfAnEndedRequestChangeNothing()
    {
        await this.test('the SDK callbacks of an ended ad request change nothing while the next request of the same or another ad waits, and are logged', async () => {
            let builder = new CrazyGamesProviderBuilder();
            let player = (await this.activateTwoAdsProvider(builder)).eventVideoAdsPlayer;
            await builder.playAndEnd(0, 'adFinished');
            await builder.listeners[builder.eventKey]();
            let replayLogs = await this.runEndedRequestCallbacks(builder, [0]);
            let replayWaitState = [player.isPlayingAd, player.requestedAd.id, [...builder.muteStates]];
            let replayWaitMessages = [...builder.sentMessages];
            await builder.requestedAds[1].callbacks.adStarted();
            await builder.requestedAds[1].callbacks.adFinished();
            await builder.listeners[builder.eventKey+this.otherEventKeySuffix]();
            let otherLogs = await this.runEndedRequestCallbacks(builder, [0, 1]);
            let otherWaitState = [player.isPlayingAd, player.requestedAd.id, builder.muteStates.length];
            let otherWaitMessagesCount = builder.sentMessages.length;
            await builder.requestedAds[2].callbacks.adStarted();
            await builder.requestedAds[2].callbacks.adFinished();
            this.assert.deepStrictEqual(
                [replayLogs, replayWaitState, replayWaitMessages, otherLogs, otherWaitState, otherWaitMessagesCount],
                [[1, 2], [false, 5, this.adPlayedMuteStates], this.adMessages([5]), [2, 4], [false, 6, 4], 4]
            );
            this.assert.deepStrictEqual(
                [builder.sentMessages, builder.muteStates, player.isPlayingAd, player.requestedAd],
                [
                    this.adMessages([5, 5, 6]),
                    [...this.adPlayedMuteStates, ...this.adPlayedMuteStates, ...this.adPlayedMuteStates],
                    false,
                    false
                ]
            );
        });
    }

}

module.exports.TestCrazyGamesAdRequests = TestCrazyGamesAdRequests;
