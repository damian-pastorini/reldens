/**
 *
 * Reldens - Death Resurrection Ad Steps
 *
 * The resurrection ad steps of the death specs (DeathReviveSteps context): the configured resurrection ad (its key read
 * from the ads config path) is enabled for the group with its client provider SDK mock (AdMessagesPlayer), the death
 * config and any other given config value is set before the login (the client config is sent on the login, so a client
 * provider value like the video minimum duration reaches the client), the player enters the forest carrying the given
 * restoration items, the provider is ready, the ad gate revive notifies are recorded ("reldens.deathReviveNotify" for
 * the reward and "reldens.resurrectionAdClosedReviveNotify" for the ad closed without it, ISSUE #586) and the player is
 * killed there; the ad offered in the game over box is played from its
 * button and its reward item revives the player where it died (once a server wait up to the given revive time ran
 * every earlier timer, since the reward is only the choice to use the item and the game over timer revives the player,
 * a restored death can be due later than the fixed revive wait); a reward given at or after the game over time (an ad
 * longer than what is left of it) is followed by the auto revive within the revive hold check
 * (ActionsConst.DEATH.DEFAULTS.REVIVE_HOLD_CHECK_MS), so its item revive box is open for less than that and is never
 * awaited shown: the revive where the player died is awaited first, then the closed box must keep the item revive
 * message the reward told, with no ad offer and no item question; an ad message is sent and handled by the room
 * (MessageActionsSteps); the ad start, end and fail messages of the killed player in the forest are counted and
 * awaited; the revive notifies the server emitted are read once the spec awaited the end of its ad path (each one for
 * the forest player and room); and the played ad rows of the player for that ad are read.
 *
 */

const { expect } = require('@playwright/test');
const { AdMessagesPlayer } = require('./ad-messages-player');
const { DeathReviveSteps } = require('./death-revive-steps');
const { DeathReviveShowcase } = require('./death-revive-showcase');
const { DeathObserverSteps } = require('./death-observer-steps');
const { ServerEventsApi } = require('./server-events-api');
const { Login } = require('./login');
const { Selectors } = require('../selectors');
const { E2eSeedAndRestoreApi } = require('./e2e-seed-and-restore-api');
const { MessageActionsSteps } = require('./message-actions-steps');
const { RoomMessagesRecorder } = require('./room-messages-recorder');
const { ServerTimersSteps } = require('./server-timers-steps');
const { TimeConstants } = require('./time-constants');
const { ActionsConst } = require('../../../lib/actions/constants');
const { AdsConst } = require('../../../lib/ads/constants');

class DeathResurrectionAdSteps
{

    static CLIENT_VIDEO_DURATION_PATH = AdMessagesPlayer.CLIENT_PROVIDERS_PATH+'/'
        +AdMessagesPlayer.MOCKED_PROVIDER_KEY+'/videoMinimumDuration';
    static REWARD_REVIVE_NOTIFY_EVENT = 'reldens.deathReviveNotify';
    static CLOSED_REVIVE_NOTIFY_EVENT = 'reldens.resurrectionAdClosedReviveNotify';
    static AD_ACTS = [AdsConst.ACTIONS.AD_STARTED, AdsConst.ACTIONS.AD_ENDED, AdsConst.ACTIONS.AD_FAILED];
    static AD_EXTRA_MS = 6000;

    static async loadGameOverTimeOut(context)
    {
        return Number(await E2eSeedAndRestoreApi.fetchConfigValue(
            context.gameConfig,
            ActionsConst.DEATH.CONFIG_PATHS.GAME_OVER_TIME_OUT
        ));
    }

    static async sendAdHandled(context, act, adId)
    {
        await MessageActionsSteps.sendRoomHandled(
            context,
            context.page,
            [await DeathObserverSteps.fetchSessionId(context.page)],
            [act],
            1,
            async () => await RoomMessagesRecorder.sendMessage(context.page, {act, ads_id: adId})
        );
    }

    static async clickAd(context, adDeath)
    {
        await DeathReviveShowcase.clickButton(context, Selectors.gameOver.resurrectionAdButton);
        await expect(context.page.locator(AdMessagesPlayer.AD_OVERLAY_SELECTOR), 'The ad plays').toBeVisible(
            {timeout: adDeath.adTimeout}
        );
    }

    static async countForestAdMessages(context, adDeath)
    {
        await MessageActionsSteps.countHandled(
            context,
            MessageActionsSteps.ROOM,
            Login.FOREST_ROOM_NAME,
            [adDeath.sessionId],
            DeathResurrectionAdSteps.AD_ACTS
        );
    }

    static async expectForestAdMessagesHandled(context, handledCount, message)
    {
        await MessageActionsSteps.expectHandled(
            context,
            MessageActionsSteps.ROOM,
            Login.FOREST_ROOM_NAME,
            handledCount,
            message+': the forest handled every ad message'
        );
    }

    static async enableResurrectionAd(context, playerName = context.gameConfig.e2ePlayerName)
    {
        return await AdMessagesPlayer.enableAd(
            context.gameConfig,
            context.e2eGroup,
            await E2eSeedAndRestoreApi.fetchConfigValue(context.gameConfig, AdsConst.CONFIG_PATHS.RESURRECTION_ADS_KEY),
            playerName
        );
    }

    static async killWithResurrectionAd(context, configValues, restorationItemsCount)
    {
        let resurrectionAd = await DeathResurrectionAdSteps.enableResurrectionAd(context);
        let restorationItemKey = await DeathReviveSteps.prepareDeath(
            context,
            configValues,
            DeathReviveSteps.LONG_RUN_ASKED_ITEM_TIME_OUT + resurrectionAd.minimumDurationMs
                + AdMessagesPlayer.PLAY_MARGIN_MS
        );
        if(0 < restorationItemsCount){
            await DeathReviveSteps.seedRestorationItems(context, restorationItemKey, restorationItemsCount);
        }
        let placement = await DeathReviveSteps.enterForest(context, true);
        let adTimeout = TimeConstants.forLongRun(TimeConstants.UI_OPEN, context.longRun);
        await AdMessagesPlayer.waitForProviderReady(context.page, adTimeout);
        await ServerEventsApi.record(
            context,
            [DeathResurrectionAdSteps.REWARD_REVIVE_NOTIFY_EVENT, DeathResurrectionAdSteps.CLOSED_REVIVE_NOTIFY_EVENT]
        );
        let sessionId = await DeathObserverSteps.fetchSessionId(context.page);
        await DeathReviveSteps.killPlayerInForest(
            context,
            placement,
            'The player died: the game over box offers the resurrection ad'
        );
        return {resurrectionAd, restorationItemKey, adTimeout, sessionId};
    }

    static async expectReviveNotifies(context, adDeath, rewardNotifiesCount, closedNotifiesCount, message)
    {
        let forestNotify = [{playerSchema: 'sessionId:'+adDeath.sessionId, room: 'roomName:'+Login.FOREST_ROOM_NAME}];
        expect(
            await ServerEventsApi.fetchRecordedByEvent(
                context,
                [DeathResurrectionAdSteps.REWARD_REVIVE_NOTIFY_EVENT, DeathResurrectionAdSteps.CLOSED_REVIVE_NOTIFY_EVENT],
                () => true
            ),
            message+': the reward and the closed ad revive notifies'
        ).toEqual([new Array(rewardNotifiesCount).fill(forestNotify), new Array(closedNotifiesCount).fill(forestNotify)]);
    }

    static async playAdAndExpectRevivedInForest(context, adDeath, reviveDueAt = 0)
    {
        await DeathReviveSteps.expectTownGameOverMessage(context, 1);
        await expect(
            context.page.locator(AdMessagesPlayer.AD_OVERLAY_SELECTOR),
            'The resurrection ad must not play before the player asks for it'
        ).toHaveCount(0);
        await expect(context.page.locator(Selectors.gameOver.resurrectionAdButton)).toHaveText(
            DeathReviveSteps.DEATH_SNIPPETS.resurrectionAdButton
        );
        await DeathReviveShowcase.clickButton(context, Selectors.gameOver.resurrectionAdButton);
        await DeathReviveShowcase.showStep(context, 'The ad plays: its reward is the '+context.reviveLabels.itemLabel);
        await AdMessagesPlayer.waitForPlayedAd(context.page, adDeath.resurrectionAd, adDeath.adTimeout);
        await DeathReviveShowcase.expectShownItem(context, adDeath.restorationItemKey);
        await DeathReviveShowcase.showStep(
            context,
            'The ad gave the '+context.reviveLabels.itemLabel+': it revives the player where it died'
        );
        await DeathReviveSteps.expectItemReviveMessage(context, adDeath.restorationItemKey);
        await ServerTimersSteps.waitServerTimers(context, Math.max(0, reviveDueAt - Date.now()));
        await DeathReviveSteps.expectItemConsumedInForest(context, adDeath.restorationItemKey);
    }

    static async expectRevivedInForestAfterLateReward(context, restorationItemKey)
    {
        await DeathReviveSteps.expectItemConsumedInForest(context, restorationItemKey);
        let page = context.page;
        await expect(page.locator(Selectors.gameOver.box), 'The revive closes the game over box').toBeHidden();
        await expect(
            page.locator(Selectors.gameOver.reviveMessage),
            'The ad reward told the restoration item revive in the game over box before the revive closed it'
        ).toHaveText(
            DeathReviveSteps.DEATH_SNIPPETS.reviveWithRestorationItem.replace('%itemLabel', context.reviveLabels.itemLabel)
        );
        await expect(
            page.locator(Selectors.gameOver.resurrectionAdButton),
            'The told item revive offers no resurrection ad'
        ).toHaveCount(0);
        await expect(
            page.locator(Selectors.gameOver.restorationItemUseButton),
            'The restoration item is not asked once the reward chose to use it'
        ).toHaveCount(0);
    }

    static async fetchRewardQuantity(context, adDeath)
    {
        return await E2eSeedAndRestoreApi.fetchInventoryQuantity(
            context.gameConfig,
            context.gameConfig.e2ePlayerName,
            adDeath.restorationItemKey
        );
    }

    static async fetchPlayedAds(context, adId)
    {
        return await E2eSeedAndRestoreApi.loadRows(context.gameConfig, 'adsPlayed', {
            player_id: await E2eSeedAndRestoreApi.fetchRowId(
                context.gameConfig,
                'players',
                {name: context.gameConfig.e2ePlayerName}
            ),
            ads_id: adId
        });
    }

}

module.exports.DeathResurrectionAdSteps = DeathResurrectionAdSteps;
