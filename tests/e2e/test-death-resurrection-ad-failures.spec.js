/**
 *
 * Reldens - Test Death Resurrection Ad Failures
 *
 * Tests the resurrection ad paths that give no reward (DeathResurrectionAdSteps enables the ad with the client provider
 * SDK mock and kills the player in the forest): the ad start message ("adS") of an alive player is rejected (no played
 * ad stored, the player is not disabled); a second start in the same death is not stored again (the first stored start
 * is moved to an old time, so a stored second start would change it); a failed ad (sent, or the mock failing the next
 * ad) and an ad start rejected by the ads system (the ad not replayable and already played) stop the wait, give no item
 * and the player revives in the town room; and an ad that plays longer than the videos maximum duration is not waited
 * for, the player revives in the town room and the late reward stays in its inventory with no game over message. The
 * failed, error and rejected paths tell the revive through one "reldens.resurrectionAdClosedReviveNotify" for the forest
 * player and room and no "reldens.deathReviveNotify", the late reward through neither (ISSUE #586), read once the
 * forest room handled the sent ad messages (MessageActionsSteps) or the server emitted "reldens.afterAdEnded" for the ad
 * end (emitted after the ad gate listeners, also once the player is in the town). The rejected start is forced before the click (one played ad of the
 * player with its end stored) and proven by the "reldens.afterAdStarted" start result the server emitted (false).
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { DeathResurrectionAdSteps } = require('./helpers/death-resurrection-ad-steps');
const { DeathReviveSteps } = require('./helpers/death-revive-steps');
const { DeathReviveShowcase } = require('./helpers/death-revive-showcase');
const { AdMessagesPlayer } = require('./helpers/ad-messages-player');
const { E2eSeedAndRestoreApi } = require('./helpers/e2e-seed-and-restore-api');
const { RoomMessagesRecorder } = require('./helpers/room-messages-recorder');
const { ServerEventsApi } = require('./helpers/server-events-api');
const { TimeConstants } = require('./helpers/time-constants');
const { Login } = require('./helpers/login');
const { Selectors } = require('./selectors');
const { ActionsConst } = require('../../lib/actions/constants');
const { AdsConst } = require('../../lib/ads/constants');
const { GameConst } = require('../../lib/game/constants');
const { sc } = require('@reldens/utils');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestDeathResurrectionAdFailures
{

    static OLD_START = '2020-01-01 00:00:00';
    static AD_ENDED_EVENT = 'reldens.afterAdEnded';
    static AD_STARTED_EVENT = 'reldens.afterAdStarted';

    static async fetchStartTimes(context, adId)
    {
        let playedAds = await DeathResurrectionAdSteps.fetchPlayedAds(context, adId);
        expect(playedAds, 'One played ad is stored').toHaveLength(1);
        return playedAds.map(row => row.started_at);
    }

    static async fetchAdResults(context, eventName, resultKey)
    {
        return (await ServerEventsApi.fetchRecorded(context, eventName)).map(
            eventData => [...eventData].shift()[resultKey]
        );
    }

    static async expectAdEndHandled(context)
    {
        await expect.poll(
            async () => (await TestDeathResurrectionAdFailures.fetchAdResults(
                context,
                TestDeathResurrectionAdFailures.AD_ENDED_EVENT,
                'claimResult'
            )).length,
            {message: 'The server handled the ad end', timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(1);
    }

    static async expectAdStartRejected(context)
    {
        await expect.poll(
            async () => await TestDeathResurrectionAdFailures.fetchAdResults(
                context,
                TestDeathResurrectionAdFailures.AD_STARTED_EVENT,
                'startResult'
            ),
            {message: 'The ads system rejected the ad start', timeout: TimeConstants.SERVER_RESPONSE}
        ).toEqual([false]);
    }

    static async runAlivePlayerAdStartTest(context)
    {
        let resurrectionAd = await DeathResurrectionAdSteps.enableResurrectionAd(context);
        await Login.loginAndEnterForest(context.page, context.gameConfig, context.longRun);
        await DeathResurrectionAdSteps.sendAdHandled(context, AdsConst.ACTIONS.AD_STARTED, resurrectionAd.id);
        expect(await DeathResurrectionAdSteps.fetchPlayedAds(context, resurrectionAd.id), 'No played ad').toEqual([]);
        expect(
            (await DeathReviveSteps.fetchPlayer(context, Login.FOREST_ROOM_NAME)).inState,
            'The alive player is not disabled by the ad'
        ).toBe(GameConst.STATUS.ACTIVE);
    }

    static async runSecondAdStartTest(context)
    {
        let adDeath = await DeathResurrectionAdSteps.killWithResurrectionAd(context, {}, 0);
        let townRoomName = await DeathReviveSteps.expectTownGameOverMessage(context, 1);
        let adId = adDeath.resurrectionAd.id;
        await DeathResurrectionAdSteps.sendAdHandled(context, AdsConst.ACTIONS.AD_STARTED, adId);
        let playedAds = await DeathResurrectionAdSteps.fetchPlayedAds(context, adId);
        expect(playedAds, 'The first start is stored').toHaveLength(1);
        let backdated = await E2eSeedAndRestoreApi.updateWithPreserve(
            context.gameConfig,
            context.e2eGroup,
            'adsPlayed',
            {id: [...playedAds].pop().id},
            {started_at: TestDeathResurrectionAdFailures.OLD_START}
        );
        expect(backdated, 'The first start is moved to an old time').toBe(1);
        let oldStarts = await TestDeathResurrectionAdFailures.fetchStartTimes(context, adId);
        await DeathResurrectionAdSteps.sendAdHandled(context, AdsConst.ACTIONS.AD_STARTED, adId);
        expect(
            await TestDeathResurrectionAdFailures.fetchStartTimes(context, adId),
            'The second start in the same death is not stored'
        ).toEqual(oldStarts);
        await DeathResurrectionAdSteps.sendAdHandled(context, AdsConst.ACTIONS.AD_FAILED, adId);
        await DeathReviveSteps.expectRevivedInTown(context, townRoomName);
        await DeathResurrectionAdSteps.expectReviveNotifies(context, adDeath, 0, 1, 'The failed ad tells the revive once');
    }

    static async runFailedAdTest(context)
    {
        let adDeath = await DeathResurrectionAdSteps.killWithResurrectionAd(context, {}, 0);
        let townRoomName = await DeathReviveSteps.expectTownGameOverMessage(context, 1);
        await AdMessagesPlayer.failNextAd(context.page, adDeath.adTimeout);
        await DeathResurrectionAdSteps.countForestAdMessages(context, adDeath);
        await DeathReviveShowcase.clickButton(context, Selectors.gameOver.resurrectionAdButton);
        await DeathReviveSteps.expectRevivedInTown(context, townRoomName);
        await DeathResurrectionAdSteps.expectForestAdMessagesHandled(context, 2, 'The ad start and its error');
        await DeathReviveSteps.expectRestorationItemQuantity(context, adDeath.restorationItemKey, 0);
        await DeathResurrectionAdSteps.expectReviveNotifies(context, adDeath, 0, 1, 'The ad error tells the revive once');
    }

    static async runRejectedAdStartTest(context)
    {
        let adDeath = await DeathResurrectionAdSteps.killWithResurrectionAd(context, {}, 0);
        let gameConfig = context.gameConfig;
        let adId = adDeath.resurrectionAd.id;
        await E2eSeedAndRestoreApi.overrideConfig(
            gameConfig,
            context.e2eGroup,
            AdsConst.CONFIG_PATHS.COLLECTION+'/'+adId+'/replay',
            false
        );
        await E2eSeedAndRestoreApi.createRow(gameConfig, context.e2eGroup, 'adsPlayed', {
            player_id: await E2eSeedAndRestoreApi.fetchRowId(gameConfig, 'players', {name: gameConfig.e2ePlayerName}),
            ads_id: adId,
            started_at: sc.getCurrentDate(),
            ended_at: sc.getCurrentDate()
        });
        expect(
            (await DeathResurrectionAdSteps.fetchPlayedAds(context, adId)).map(playedAd => Boolean(playedAd.ended_at)),
            'The player already played the ad: one played ad with its end stored'
        ).toEqual([true]);
        let townRoomName = await DeathReviveSteps.expectTownGameOverMessage(context, 1);
        await ServerEventsApi.record(
            context,
            [TestDeathResurrectionAdFailures.AD_STARTED_EVENT, TestDeathResurrectionAdFailures.AD_ENDED_EVENT]
        );
        await DeathResurrectionAdSteps.clickAd(context, adDeath);
        await TestDeathResurrectionAdFailures.expectAdStartRejected(context);
        await DeathReviveSteps.expectRevivedInTown(context, townRoomName);
        await expect(context.page.locator(AdMessagesPlayer.AD_OVERLAY_SELECTOR), 'The ad ended').toBeHidden(
            {timeout: adDeath.resurrectionAd.minimumDurationMs + AdMessagesPlayer.PLAY_MARGIN_MS}
        );
        await TestDeathResurrectionAdFailures.expectAdEndHandled(context);
        await DeathReviveSteps.expectRestorationItemQuantity(context, adDeath.restorationItemKey, 0);
        await DeathResurrectionAdSteps.expectReviveNotifies(
            context,
            adDeath,
            0,
            1,
            'The rejected start tells the revive once'
        );
    }

    static async runAdLongerThanMaximumTest(context)
    {
        let gameOverTimeOut = await DeathResurrectionAdSteps.loadGameOverTimeOut(context);
        let adDuration = gameOverTimeOut + DeathResurrectionAdSteps.AD_EXTRA_MS;
        let adDeath = await DeathResurrectionAdSteps.killWithResurrectionAd(context, {
            [DeathResurrectionAdSteps.CLIENT_VIDEO_DURATION_PATH]: adDuration,
            [AdsConst.CONFIG_PATHS.VIDEOS_MAXIMUM_DURATION]: gameOverTimeOut
        }, 0);
        test.setTimeout(test.info().timeout + adDuration);
        let townRoomName = await DeathReviveSteps.expectTownGameOverMessage(context, 1);
        await ServerEventsApi.record(context, [TestDeathResurrectionAdFailures.AD_ENDED_EVENT]);
        await DeathResurrectionAdSteps.clickAd(context, adDeath);
        await DeathReviveSteps.expectRevivedInTown(context, townRoomName);
        let adOverlay = context.page.locator(AdMessagesPlayer.AD_OVERLAY_SELECTOR);
        await expect(adOverlay, 'The player revived before the ad ended').toBeVisible();
        await DeathReviveSteps.expectRestorationItemQuantity(context, adDeath.restorationItemKey, 0);
        await RoomMessagesRecorder.start(context.page);
        await expect(adOverlay).toBeHidden({timeout: adDuration});
        await TestDeathResurrectionAdFailures.expectAdEndHandled(context);
        expect(
            await DeathResurrectionAdSteps.fetchRewardQuantity(context, adDeath),
            'The late reward stays in the inventory'
        ).toBe(1);
        expect(
            await RoomMessagesRecorder.fetchReceived(context.page, ActionsConst.DEATH.ACTIONS.REVIVE_MESSAGE),
            'No game over message for the late reward'
        ).toEqual([]);
        await expect(context.page.locator(Selectors.gameOver.box)).toBeHidden();
        await DeathResurrectionAdSteps.expectReviveNotifies(context, adDeath, 0, 0, 'The late reward tells no revive');
        await context.screenshots.capture(context.page, 'late-resurrection-reward-in-town');
    }

    static run()
    {
        test.describe('Death Resurrection Ad Failures', () => {
            test('resurrection ad start of an alive player is rejected', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathResurrectionAdFailures.runAlivePlayerAdStartTest(
                    {page, screenshots, gameConfig, e2eGroup, longRun}
                );
            });
            test('second resurrection ad start in the same death is not stored', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathResurrectionAdFailures.runSecondAdStartTest(
                    {page, screenshots, gameConfig, e2eGroup, longRun}
                );
            });
            test('failed resurrection ad gives no item and the player revives in town', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathResurrectionAdFailures.runFailedAdTest(
                    {page, screenshots, gameConfig, e2eGroup, longRun}
                );
            });
            test('resurrection ad start rejected by the ads system revives the player in town without reward', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathResurrectionAdFailures.runRejectedAdStartTest(
                    {page, screenshots, gameConfig, e2eGroup, longRun}
                );
            });
            test('ad longer than the videos maximum duration is not waited for and its late reward is kept', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathResurrectionAdFailures.runAdLongerThanMaximumTest(
                    {page, screenshots, gameConfig, e2eGroup, longRun}
                );
            });
        });
    }

}

TestDeathResurrectionAdFailures.run();
