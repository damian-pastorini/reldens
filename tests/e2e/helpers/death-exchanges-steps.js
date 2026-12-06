/**
 *
 * Reldens - Death Exchanges Steps
 *
 * The steps of the death specs with an exchange open (ISSUE #583): the exchanges config paths of a dead player (the
 * InventoryConst EXCHANGES and DROP config paths, forced by the specs with the death config of DeathReviveSteps; the
 * dead player exchanges on, alone or with the manual revive and the revive options not cancelling them); the
 * second player entering the forest with the room messages of both players recorded (each player with its page, name
 * and session id); a player trade opened between them in the forest (the inventory rows of both preserved, so the reset
 * undoes the items a trade moved) and the first player killed there by a real enemy hit carrying the given restoration
 * items (one by default, the second player carrying none by default), or carrying one with the restoration item
 * question asked (the trade still open at the question) and its answer closing the trade for both players, or carrying
 * no item with the resurrection ad enabled, played longer than the checks and its provider ready before the death (so
 * the game over time is left for the checks), then started from the game over box with the trade still open, which it
 * closes while it plays (the dead player trade checked in the forest or in the room it revived in); the next trade
 * close of the server failing once (the inventory trade close of the feature object returns false, so the trade and its
 * lock stay); the town trader buy shop opened by the first
 * player and that player killed in the town room by the second one carrying one restoration item; a method of the
 * inventory trade actions feature object overridden (failing its next calls, or only counting them); and the checks of
 * an exchange closed or kept: the live trade state and inventory lock of a player, the trade and shop close messages
 * each client got and their boxes.
 *
 */

const { expect, test } = require('@playwright/test');
const { DeathReviveSteps } = require('./death-revive-steps');
const { DeathObserverSteps } = require('./death-observer-steps');
const { DeathReviveShowcase } = require('./death-revive-showcase');
const { DeathResurrectionAdSteps } = require('./death-resurrection-ad-steps');
const { AdMessagesPlayer } = require('./ad-messages-player');
const { TradeSteps } = require('./trade-steps');
const { TraderSteps } = require('./trader-steps');
const { TestCombatDeath } = require('./test-combat-death');
const { RoomMessagesRecorder } = require('./room-messages-recorder');
const { ServerEventsApi } = require('./server-events-api');
const { E2eSeedAndRestoreApi } = require('./e2e-seed-and-restore-api');
const { SecurityApi } = require('./security-api');
const { Login } = require('./login');
const { TimeConstants } = require('./time-constants');
const { Selectors } = require('../selectors');
const { GameConst } = require('../../../lib/game/constants');
const { ActionsConst } = require('../../../lib/actions/constants');
const { InventoryConst } = require('../../../lib/inventory/constants');

class DeathExchangesSteps
{

    static TRADE_BOX_PREFIX = 'trade';
    static SHOP_ACTION = 'buy';
    static AD_PLAY_MS = 8000;
    static DEATH_STEP = 'The player died with its trade still open';
    static TRADE_ACTIONS_PATH = TradeSteps.MESSAGE_ACTIONS_PATH;
    static TRADE_CLOSE_METHOD = 'closeTradeAction';
    static EXCHANGES_ON_WHILE_DEAD = {[InventoryConst.EXCHANGES.CONFIG_PATHS.ALLOW_WHILE_DEAD]: true};
    static MANUAL_REVIVE_ON_WHILE_DEAD = Object.assign(
        {[InventoryConst.EXCHANGES.CONFIG_PATHS.REVIVE_OPTION_CANCELS]: false},
        DeathExchangesSteps.EXCHANGES_ON_WHILE_DEAD,
        DeathReviveSteps.MANUAL_REVIVE_CONFIG
    );

    static extendTimeout(context)
    {
        test.setTimeout(
            test.info().timeout + TimeConstants.forLongRun(
                TimeConstants.GAME_START + TimeConstants.NAVIGATION,
                context.longRun
            )
        );
    }

    static async enterTradePartner(context)
    {
        DeathExchangesSteps.extendTimeout(context);
        await Login.loginAndEnterForest(
            context.secondPage,
            Login.fetchSecondPlayerConfig(context.gameConfig),
            context.longRun
        );
        await RoomMessagesRecorder.start(context.secondPage);
        await RoomMessagesRecorder.start(context.page);
        return {
            dead: {
                page: context.page,
                playerName: context.gameConfig.e2ePlayerName,
                sessionId: await DeathObserverSteps.fetchSessionId(context.page)
            },
            partner: {
                page: context.secondPage,
                playerName: context.gameConfig.e2ePlayerName2,
                sessionId: await DeathObserverSteps.fetchSessionId(context.secondPage)
            }
        };
    }

    static async prepareTradeDeath(context, configValues, restorationItemsCount = 1, partnerRestorationItemsCount = 0)
    {
        let restorationItemKey = await DeathReviveSteps.prepareDeath(context, configValues);
        await TradeSteps.preserveInventories(
            context,
            [context.gameConfig.e2ePlayerName, context.gameConfig.e2ePlayerName2]
        );
        if(0 < restorationItemsCount){
            await DeathReviveSteps.seedRestorationItems(context, restorationItemKey, restorationItemsCount);
        }
        if(0 < partnerRestorationItemsCount){
            await E2eSeedAndRestoreApi.seedInventoryItem(
                context.gameConfig,
                context.e2eGroup,
                context.gameConfig.e2ePlayerName2,
                restorationItemKey,
                partnerRestorationItemsCount
            );
        }
        return restorationItemKey;
    }

    static async enterAndOpenTrade(context)
    {
        let placement = await DeathReviveSteps.enterForest(context, true);
        let players = await DeathExchangesSteps.enterTradePartner(context);
        await TradeSteps.open(players.dead, players.partner);
        await TradeSteps.expectLocked(
            context,
            players.dead,
            true,
            'The trade with the partner locks the player inventory',
            Login.FOREST_ROOM_NAME
        );
        return {players, placement};
    }

    static async killWithOpenTrade(context, configValues, restorationItemsCount = 1, partnerRestorationItemsCount = 0)
    {
        let restorationItemKey = await DeathExchangesSteps.prepareTradeDeath(
            context,
            configValues,
            restorationItemsCount,
            partnerRestorationItemsCount
        );
        let opened = await DeathExchangesSteps.enterAndOpenTrade(context);
        await DeathReviveSteps.killPlayerInForest(context, opened.placement, DeathExchangesSteps.DEATH_STEP);
        return Object.assign(opened, {restorationItemKey});
    }

    static async killAskedForTheItem(context, configValues)
    {
        let killed = await DeathExchangesSteps.killWithOpenTrade(
            context,
            Object.assign({}, configValues, DeathReviveSteps.ASKED_ITEM_CONFIG)
        );
        await DeathReviveSteps.expectRestorationItemQuestion(context, killed.restorationItemKey);
        await DeathExchangesSteps.expectTradeOpenForBoth(
            context,
            killed.players,
            true,
            'The trade stays open until the item answer'
        );
        return killed;
    }

    static async answerClosingTrade(context, killed, answerButton)
    {
        await DeathReviveShowcase.clickButton(context, answerButton);
        await DeathExchangesSteps.expectTradeOpenForBoth(
            context,
            killed.players,
            false,
            'The item answer closes the trade'
        );
    }

    static async sendRefusedItemChoices(context, killed, uses, message)
    {
        await ServerEventsApi.sendAndAwaitSceneListeners(
            context,
            killed.players.dead.sessionId,
            uses.map(use => ({act: ActionsConst.DEATH.ACTIONS.RESTORATION_ITEM_CHOICE, use})),
            message
        );
        await RoomMessagesRecorder.ping(context.page);
        expect(
            await RoomMessagesRecorder.fetchMessages(context.page, ActionsConst.DEATH.ACTIONS.REVIVE_MESSAGE),
            message+': no revive is told'
        ).toEqual([]);
        await DeathExchangesSteps.expectTradeOpenForBoth(context, killed.players, true, message);
    }

    static async expectTradeOpenForBoth(context, players, isOpen, message, deadRoomName = Login.FOREST_ROOM_NAME)
    {
        let tradeStateText = isOpen ? ' stays open' : ' is closed';
        let tradePairs = [
            {player: players.dead, otherPlayer: players.partner, roomName: deadRoomName},
            {player: players.partner, otherPlayer: players.dead, roomName: Login.FOREST_ROOM_NAME}
        ];
        for(let tradePair of tradePairs){
            let tradeText = message+': the trade of '+tradePair.player.playerName+tradeStateText;
            await TradeSteps.expectTradeOpen(context, tradePair.player, isOpen, tradeText, tradePair.roomName);
            await TradeSteps.expectLocked(
                context,
                tradePair.player,
                isOpen,
                tradeText+' with its inventory lock',
                tradePair.roomName
            );
            await expect.poll(
                async () => (await RoomMessagesRecorder.fetchMessages(tradePair.player.page, GameConst.CLOSE_UI_ACTION))
                    .map(closeMessage => closeMessage.id)
                    .filter(closedId => String(closedId).startsWith(DeathExchangesSteps.TRADE_BOX_PREFIX)),
                {message: tradeText+' with the trade box closes its client got', timeout: TimeConstants.SERVER_RESPONSE}
            ).toEqual(isOpen ? [] : [DeathExchangesSteps.TRADE_BOX_PREFIX+tradePair.otherPlayer.sessionId]);
            await expect(
                tradePair.player.page.locator(Selectors.trade.sessionBoxes).filter({visible: true}),
                tradeText+' with its trade box shown'
            ).toHaveCount(isOpen ? 1 : 0);
        }
    }

    static async killWithAdAndOpenTrade(context, configValues)
    {
        let resurrectionAd = Object.assign(
            await DeathResurrectionAdSteps.enableResurrectionAd(context),
            {minimumDurationMs: DeathExchangesSteps.AD_PLAY_MS}
        );
        let restorationItemKey = await DeathExchangesSteps.prepareTradeDeath(
            context,
            Object.assign(
                {[DeathResurrectionAdSteps.CLIENT_VIDEO_DURATION_PATH]: DeathExchangesSteps.AD_PLAY_MS},
                configValues
            ),
            0
        );
        let opened = await DeathExchangesSteps.enterAndOpenTrade(context);
        test.setTimeout(test.info().timeout + DeathExchangesSteps.AD_PLAY_MS);
        let adTimeout = TimeConstants.forLongRun(TimeConstants.UI_OPEN, context.longRun);
        await AdMessagesPlayer.waitForProviderReady(context.page, adTimeout);
        await DeathReviveSteps.killPlayerInForest(context, opened.placement, DeathExchangesSteps.DEATH_STEP);
        return Object.assign(opened, {restorationItemKey, resurrectionAd, adTimeout});
    }

    static async playAdClosingTrade(context, killed)
    {
        await DeathReviveSteps.expectTownGameOverMessage(context, 1);
        await DeathExchangesSteps.expectTradeOpenForBoth(
            context,
            killed.players,
            true,
            'The trade stays open until the ad starts'
        );
        await DeathReviveShowcase.clickButton(context, Selectors.gameOver.resurrectionAdButton);
        let adOverlay = context.page.locator(AdMessagesPlayer.AD_OVERLAY_SELECTOR);
        await expect(adOverlay, 'The resurrection ad plays').toBeVisible({timeout: killed.adTimeout});
        await DeathExchangesSteps.expectTradeOpenForBoth(
            context,
            killed.players,
            false,
            'The ad start closes the trade'
        );
        await expect(adOverlay, 'The trade is closed while the ad still plays').toBeVisible();
        await AdMessagesPlayer.waitForPlayedAd(context.page, killed.resurrectionAd, killed.adTimeout);
    }

    static async overrideTradeActionsMethod(context, methodKey, failuresCount = 0)
    {
        return await SecurityApi.request(
            context.gameConfig,
            'POST',
            '/api/e2e/live-objects/feature-method-override',
            {group: context.e2eGroup, featurePath: DeathExchangesSteps.TRADE_ACTIONS_PATH, methodKey, failuresCount}
        );
    }

    static async failNextTradeClose(context)
    {
        let override = await DeathExchangesSteps.overrideTradeActionsMethod(
            context,
            DeathExchangesSteps.TRADE_CLOSE_METHOD,
            1
        );
        expect(override.failuresCount, 'The next trade close of the server fails: '+override.error).toBe(1);
    }

    static async enterTownWithShop(context, configValues)
    {
        let restorationItemKey = await DeathReviveSteps.prepareDeath(context, configValues);
        await DeathReviveSteps.seedRestorationItems(context, restorationItemKey, 1);
        DeathExchangesSteps.extendTimeout(context);
        await Login.startConfigPlayer(context.page, context.gameConfig, context.longRun, Login.TOWN_ROOM_NAME);
        await Login.loginRootPlayer(context.secondPage, context.gameConfig, context.longRun, '2');
        await RoomMessagesRecorder.start(context.page);
        return {restorationItemKey, shopper: {page: context.page, playerName: context.gameConfig.e2ePlayerName}};
    }

    static async killWithOpenShop(context, configValues)
    {
        let entered = await DeathExchangesSteps.enterTownWithShop(context, configValues);
        let shop = await TraderSteps.openShop(context, entered.shopper, DeathExchangesSteps.SHOP_ACTION);
        await TradeSteps.expectLocked(
            context,
            entered.shopper,
            true,
            'The open shop locks the player inventory',
            Login.TOWN_ROOM_NAME
        );
        let traderId = await TraderSteps.fetchTraderId(context.page);
        await TestCombatDeath.killPlayerByPlayer(context, Login.TOWN_ROOM_NAME);
        return Object.assign(entered, {shop, traderId});
    }

    static async expectShopClosed(context, killed, message)
    {
        await expect(killed.shop.container, message+': the shop box is closed').toBeHidden(
            {timeout: TimeConstants.SERVER_RESPONSE}
        );
        expect(
            (await RoomMessagesRecorder.fetchMessages(context.page, GameConst.CLOSE_UI_ACTION)).filter(
                closeMessage => killed.traderId === closeMessage.id
            ).length,
            message+': the player gets one close of the trader box'
        ).toBe(1);
        await TradeSteps.expectLocked(
            context,
            killed.shopper,
            false,
            message+': the inventory is unlocked',
            Login.TOWN_ROOM_NAME
        );
    }

}

module.exports.DeathExchangesSteps = DeathExchangesSteps;
