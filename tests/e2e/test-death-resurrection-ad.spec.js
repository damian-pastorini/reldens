/**
 *
 * Reldens - Test Death Resurrection Ad
 *
 * Tests the resurrection ad of the game over box that gives its reward or is not offered (DeathResurrectionAdSteps
 * enables it with the client provider SDK mock and kills the player in the forest): a game over time that ends while
 * the ad plays waits for its reward (the game over time death resolution ran and was held, DeathResolutionSteps), which
 * revives the player where it died; the ad is not offered to a player carrying the restoration item or that kept it,
 * while a restoration item row with no quantity is no item (town message with the ad offered); its reward with the item
 * asked counts as the choice to use it; and the ad button clicked twice plays one rewarded ad (every ad start the page
 * sent has its ad end, no ad plays any more and the forest room handled every sent ad message). The reward paths tell
 * the revive through one "reldens.deathReviveNotify" for the forest player and room and no
 * "reldens.resurrectionAdClosedReviveNotify" (ISSUE #586), read once the forest room handled the ad start and end
 * (MessageActionsSteps). The failure paths are in the resurrection ad failures spec.
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { DeathResurrectionAdSteps } = require('./helpers/death-resurrection-ad-steps');
const { DeathResolutionSteps } = require('./helpers/death-resolution-steps');
const { DeathReviveSteps } = require('./helpers/death-revive-steps');
const { DeathReviveShowcase } = require('./helpers/death-revive-showcase');
const { AdMessagesPlayer } = require('./helpers/ad-messages-player');
const { E2eSeedAndRestoreApi } = require('./helpers/e2e-seed-and-restore-api');
const { RoomMessagesRecorder } = require('./helpers/room-messages-recorder');
const { TimeConstants } = require('./helpers/time-constants');
const { Login } = require('./helpers/login');
const { Selectors } = require('./selectors');
const { ActionsConst } = require('../../lib/actions/constants');
const { AdsConst } = require('../../lib/ads/constants');
const { GameConst } = require('../../lib/game/constants');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestDeathResurrectionAd
{

    static async runAdPlayingAtGameOverTest(context)
    {
        let adDuration = await DeathResurrectionAdSteps.loadGameOverTimeOut(context)
            + DeathResurrectionAdSteps.AD_EXTRA_MS;
        let adDeath = await DeathResurrectionAdSteps.killWithResurrectionAd(
            context,
            {[DeathResurrectionAdSteps.CLIENT_VIDEO_DURATION_PATH]: adDuration},
            0
        );
        test.setTimeout(test.info().timeout + adDuration);
        await DeathReviveSteps.expectTownGameOverMessage(context, 1);
        await DeathResolutionSteps.countResolutions(context);
        await DeathResurrectionAdSteps.countForestAdMessages(context, adDeath);
        await DeathResurrectionAdSteps.clickAd(context, adDeath);
        await DeathResolutionSteps.expectHeldResolution(
            context,
            context.gameOverTimeOut + TimeConstants.SERVER_RESPONSE
        );
        expect(
            (await DeathReviveSteps.fetchPlayer(context, Login.FOREST_ROOM_NAME)).inState,
            'The game over time passed while the ad plays: the player waits for its reward'
        ).toBe(GameConst.STATUS.DEATH);
        let adOverlay = context.page.locator(AdMessagesPlayer.AD_OVERLAY_SELECTOR);
        await expect(adOverlay, 'The ad still plays').toBeVisible();
        await context.screenshots.capture(context.page, 'dead-while-the-resurrection-ad-plays');
        await expect(adOverlay, 'The ad ends').toBeHidden({timeout: adDuration});
        await DeathResurrectionAdSteps.expectRevivedInForestAfterLateReward(context, adDeath.restorationItemKey);
        await DeathResurrectionAdSteps.expectForestAdMessagesHandled(context, 2, 'The ad start and its end');
        await DeathResurrectionAdSteps.expectReviveNotifies(context, adDeath, 1, 0, 'The ad reward tells the revive once');
    }

    static async runCarriedItemNoAdTest(context)
    {
        let adDeath = await DeathResurrectionAdSteps.killWithResurrectionAd(context, {}, 1);
        await DeathReviveSteps.expectItemReviveMessage(context, adDeath.restorationItemKey);
        await DeathReviveSteps.expectItemConsumedInForest(context, adDeath.restorationItemKey);
    }

    static async runKeptItemNoAdTest(context)
    {
        let adDeath = await DeathResurrectionAdSteps.killWithResurrectionAd(
            context,
            DeathReviveSteps.ASKED_ITEM_CONFIG,
            1
        );
        await DeathReviveSteps.expectRestorationItemQuestion(context, adDeath.restorationItemKey);
        await DeathReviveShowcase.clickButton(context, Selectors.gameOver.restorationItemKeepButton);
        let townRoomName = await DeathReviveSteps.expectTownGameOverMessage(context, 0);
        await DeathReviveSteps.expectRevivedInTown(context, townRoomName);
        await DeathReviveSteps.expectRestorationItemQuantity(context, adDeath.restorationItemKey, 1);
    }

    static async runEmptyItemRowTest(context)
    {
        let restorationItemKey = await E2eSeedAndRestoreApi.fetchConfigValue(
            context.gameConfig,
            ActionsConst.DEATH.CONFIG_PATHS.RESTORATION_ITEM_KEY
        );
        await DeathReviveSteps.seedRestorationItems(context, restorationItemKey, 0);
        await DeathResurrectionAdSteps.killWithResurrectionAd(context, {}, 0);
        let townRoomName = await DeathReviveSteps.expectTownGameOverMessage(context, 1);
        await DeathReviveSteps.expectRevivedInTown(context, townRoomName);
        await DeathReviveSteps.expectRestorationItemQuantity(context, restorationItemKey, 0);
    }

    static async runAskedItemAdRewardTest(context)
    {
        let adDeath = await DeathResurrectionAdSteps.killWithResurrectionAd(
            context,
            DeathReviveSteps.ASKED_ITEM_CONFIG,
            0
        );
        await DeathResurrectionAdSteps.countForestAdMessages(context, adDeath);
        await DeathResurrectionAdSteps.playAdAndExpectRevivedInForest(context, adDeath);
        await DeathResurrectionAdSteps.expectForestAdMessagesHandled(context, 2, 'The ad start and its end');
        await DeathResurrectionAdSteps.expectReviveNotifies(context, adDeath, 1, 0, 'The asked item reward tells it');
    }

    static async runDoubleClickAdTest(context)
    {
        let adDeath = await DeathResurrectionAdSteps.killWithResurrectionAd(context, {}, 0);
        await DeathReviveSteps.expectTownGameOverMessage(context, 1);
        await DeathResurrectionAdSteps.countForestAdMessages(context, adDeath);
        await RoomMessagesRecorder.startSentRecording(context.page);
        await context.page.locator(Selectors.gameOver.resurrectionAdButton).dblclick();
        await AdMessagesPlayer.waitForPlayedAd(context.page, adDeath.resurrectionAd, adDeath.adTimeout);
        await DeathReviveSteps.expectRevivedInForest(context, adDeath.restorationItemKey);
        let sentStarts = await RoomMessagesRecorder.fetchSent(context.page, AdsConst.ACTIONS.AD_STARTED);
        expect(
            await RoomMessagesRecorder.fetchSent(context.page, AdsConst.ACTIONS.AD_ENDED),
            'Every ad started by the double click ended'
        ).toHaveLength(sentStarts.length);
        await expect(context.page.locator(AdMessagesPlayer.AD_OVERLAY_SELECTOR), 'No ad plays').toHaveCount(0);
        await DeathResurrectionAdSteps.expectForestAdMessagesHandled(
            context,
            sentStarts.length * 2,
            'The double click ad starts and ends'
        );
        await DeathReviveSteps.expectRestorationItemQuantity(context, adDeath.restorationItemKey, 0);
        expect(
            await DeathResurrectionAdSteps.fetchPlayedAds(context, adDeath.resurrectionAd.id),
            'One played ad'
        ).toHaveLength(1);
        await DeathResurrectionAdSteps.expectReviveNotifies(context, adDeath, 1, 0, 'The double click tells it once');
    }

    static run()
    {
        test.describe('Death Resurrection Ad', () => {
            test('game over time ending while the ad plays waits for its reward', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathResurrectionAd.runAdPlayingAtGameOverTest(
                    {page, screenshots, gameConfig, e2eGroup, longRun}
                );
            });
            test('resurrection ad is not offered to a player carrying the restoration item', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathResurrectionAd.runCarriedItemNoAdTest(
                    {page, screenshots, gameConfig, e2eGroup, longRun}
                );
            });
            test('resurrection ad is not offered once the restoration item is kept', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathResurrectionAd.runKeptItemNoAdTest(
                    {page, screenshots, gameConfig, e2eGroup, longRun}
                );
            });
            test('restoration item row with no quantity is no item: town revive with the ad offered', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathResurrectionAd.runEmptyItemRowTest(
                    {page, screenshots, gameConfig, e2eGroup, longRun}
                );
            });
            test('resurrection ad reward with the item asked counts as the choice to use it', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathResurrectionAd.runAskedItemAdRewardTest(
                    {page, screenshots, gameConfig, e2eGroup, longRun}
                );
            });
            test('resurrection ad button clicked twice plays one rewarded ad', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathResurrectionAd.runDoubleClickAdTest(
                    {page, screenshots, gameConfig, e2eGroup, longRun}
                );
            });
        });
    }

}

TestDeathResurrectionAd.run();
