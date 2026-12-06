/**
 *
 * Reldens - Test Death Exchanges Options
 *
 * Tests the exchanges options of a dead player that keeps its trade open with the other player in the forest
 * (server/players/exchanges/allowWhileDead true, forced for the group, ISSUE #583, DeathExchangesSteps), with the death
 * teleport and the auto revive on (forced, server/players/exchanges/reviveOptionCancels only applies with the auto
 * revive). With the revive options cancelling the exchanges (reviveOptionCancels true): the restoration item question
 * answered with use closes the trade for both players at once and the auto revive consumes the item where it died, and
 * answered with keep closes it at once and the auto revive takes the player to the town room keeping the item; and
 * the resurrection ad is offered with the trade open, its start closes the trade for both while the ad plays and its
 * reward item revives the player where it died. With it off: the item answer is stored and told in the game over box
 * with the trade still open for both, then the auto revive closes it for both first and consumes the item where it
 * died (use) or revives the player in the town room keeping the item (keep); and the resurrection ad is not offered
 * while the trade is open, the other player closing the trade, or leaving the game so the server ends it, unlocks the
 * inventory and the box is told again offering the ad, then the player revives in the town room. With the drop on
 * death (the teleport and the auto revive off, the drop percent at 100 and the quantity at 1, the player carrying only
 * its equipped axe, DeathDropSteps): with
 * server/players/drop/cancelsExchanges true the drop closes the trade for both first (both inventories unlocked), the
 * dead player gets its game over box again and the axe is dropped in the room, with it false (checked once the
 * reldens.playerDeath recorder of the spec, added after every plugin listener and so run after the drop one, recorded
 * the death) the trade stays open for both, the box is not sent again, the locked inventory drops nothing and the axe
 * stays stored equipped (the game over time is forced long enough that the revive ready box never counts).
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { DeathReviveSteps } = require('./helpers/death-revive-steps');
const { DeathReviveShowcase } = require('./helpers/death-revive-showcase');
const { DeathExchangesSteps } = require('./helpers/death-exchanges-steps');
const { DeathResurrectionAdSteps } = require('./helpers/death-resurrection-ad-steps');
const { DeathDropSteps } = require('./helpers/death-drop-steps');
const { TradeSteps } = require('./helpers/trade-steps');
const { E2eSeedAndRestoreApi } = require('./helpers/e2e-seed-and-restore-api');
const { RoomMessagesRecorder } = require('./helpers/room-messages-recorder');
const { ServerEventsApi } = require('./helpers/server-events-api');
const { Login } = require('./helpers/login');
const { TimeConstants } = require('./helpers/time-constants');
const { Selectors } = require('./selectors');
const { ActionsConst } = require('../../lib/actions/constants');
const { InventoryConst } = require('../../lib/inventory/constants');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestDeathExchangesOptions
{

    static DROPPED_QUANTITY = 1;
    static DROP_GAME_OVER_TIME_OUT = 60000;
    static DEATH_EVENT = 'reldens.playerDeath';

    static KEEPING = {
        [ActionsConst.DEATH.CONFIG_PATHS.AUTO_REVIVE]: true,
        [InventoryConst.EXCHANGES.CONFIG_PATHS.ALLOW_WHILE_DEAD]: true,
        [InventoryConst.EXCHANGES.CONFIG_PATHS.REVIVE_OPTION_CANCELS]: false
    };
    static CANCELLING = Object.assign(
        {},
        TestDeathExchangesOptions.KEEPING,
        {[InventoryConst.EXCHANGES.CONFIG_PATHS.REVIVE_OPTION_CANCELS]: true}
    );

    static async runItemAnswerClosesTradeTest(context, answerButton, expectRevive)
    {
        let killed = await DeathExchangesSteps.killAskedForTheItem(context, TestDeathExchangesOptions.CANCELLING);
        await DeathExchangesSteps.answerClosingTrade(context, killed, answerButton);
        await expectRevive(killed.restorationItemKey);
    }

    static async expectKeptItemTownRevive(context, restorationItemKey)
    {
        await DeathReviveSteps.expectRevivedInTown(
            context,
            await DeathReviveSteps.expectTownGameOverMessage(context, 0)
        );
        await DeathReviveSteps.expectRestorationItemQuantity(context, restorationItemKey, 1);
    }

    static async runItemUseKeepsTradeTest(context)
    {
        let killed = await DeathExchangesSteps.killAskedForTheItem(context, TestDeathExchangesOptions.KEEPING);
        await DeathReviveShowcase.clickButton(context, Selectors.gameOver.restorationItemUseButton);
        await DeathReviveSteps.expectItemReviveMessage(context, killed.restorationItemKey);
        await DeathExchangesSteps.expectTradeOpenForBoth(
            context,
            killed.players,
            true,
            'The item use answer keeps the trade open'
        );
        await DeathReviveSteps.expectItemConsumedInForest(context, killed.restorationItemKey);
        await DeathExchangesSteps.expectTradeOpenForBoth(
            context,
            killed.players,
            false,
            'The auto revive after the item use closes the trade'
        );
    }

    static async expectTownReviveWithTradeOpen(context, killed)
    {
        let townRoomName = await DeathReviveSteps.expectTownGameOverMessage(context, 0);
        await DeathExchangesSteps.expectTradeOpenForBoth(
            context,
            killed.players,
            true,
            'The trade stays open with the town revive told and no resurrection ad offered'
        );
        return townRoomName;
    }

    static async runItemKeepKeepsTradeTest(context)
    {
        let killed = await DeathExchangesSteps.killAskedForTheItem(context, TestDeathExchangesOptions.KEEPING);
        await DeathReviveShowcase.clickButton(context, Selectors.gameOver.restorationItemKeepButton);
        let townRoomName = await TestDeathExchangesOptions.expectTownReviveWithTradeOpen(context, killed);
        await DeathReviveSteps.expectRevivedInTown(context, townRoomName);
        await DeathReviveSteps.expectRestorationItemQuantity(context, killed.restorationItemKey, 1);
        await DeathExchangesSteps.expectTradeOpenForBoth(
            context,
            killed.players,
            false,
            'The auto revive in the town room closes the trade',
            townRoomName
        );
    }

    static async runAdStartClosesTradeTest(context)
    {
        let killed = await DeathExchangesSteps.killWithAdAndOpenTrade(context, TestDeathExchangesOptions.CANCELLING);
        await DeathExchangesSteps.playAdClosingTrade(context, killed);
        await DeathResurrectionAdSteps.expectRevivedInForestAfterLateReward(context, killed.restorationItemKey);
    }

    static async runAdOfferedOnceTradeEndedTest(context, endTrade)
    {
        let killed = await DeathExchangesSteps.killWithAdAndOpenTrade(context, TestDeathExchangesOptions.KEEPING);
        let townRoomName = await TestDeathExchangesOptions.expectTownReviveWithTradeOpen(context, killed);
        await endTrade(killed.players);
        await TradeSteps.expectTradeOpen(
            context,
            killed.players.dead,
            false,
            'The ended trade is closed',
            Login.FOREST_ROOM_NAME
        );
        await TradeSteps.expectLocked(
            context,
            killed.players.dead,
            false,
            'The ended trade unlocks the inventory',
            Login.FOREST_ROOM_NAME
        );
        await DeathReviveSteps.expectTownGameOverMessage(context, 1);
        await DeathReviveSteps.expectRevivedInTown(context, townRoomName);
    }

    static async killWithDropAndOpenTrade(context, isCancelling)
    {
        await DeathReviveSteps.prepareDeath(context, Object.assign({
            [ActionsConst.DEATH.CONFIG_PATHS.GAME_OVER_TIME_OUT]: TestDeathExchangesOptions.DROP_GAME_OVER_TIME_OUT,
            [ActionsConst.DEATH.CONFIG_PATHS.TELEPORT_ENABLED]: false,
            [DeathReviveSteps.DROP_PERCENT_PATH]: DeathDropSteps.FULL_DROP_PERCENT,
            [DeathDropSteps.DROP_QUANTITY_PATH]: TestDeathExchangesOptions.DROPPED_QUANTITY,
            [InventoryConst.EXCHANGES.CONFIG_PATHS.ALLOW_WHILE_DEAD]: true,
            [InventoryConst.DROP.CONFIG_PATHS.CANCELS_EXCHANGES]: isCancelling
        }, DeathReviveSteps.MANUAL_REVIVE_CONFIG));
        let axeFilters = await DeathDropSteps.carryOnlyTheEquippedAxe(context);
        let opened = await DeathExchangesSteps.enterAndOpenTrade(context);
        await DeathReviveSteps.killPlayerInForest(
            context,
            opened.placement,
            'The player dies with its trade open carrying only its equipped axe'
        );
        return Object.assign(opened, {axeFilters});
    }

    static async expectReviveMessagesCount(context, expectedCount, message)
    {
        await expect.poll(
            async () => (
                await RoomMessagesRecorder.fetchMessages(context.page, ActionsConst.DEATH.ACTIONS.REVIVE_MESSAGE)
            ).length,
            {message, timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(expectedCount);
    }

    static async runDropCancelsTradeTest(context)
    {
        let killed = await TestDeathExchangesOptions.killWithDropAndOpenTrade(context, true);
        await DeathExchangesSteps.expectTradeOpenForBoth(
            context,
            killed.players,
            false,
            'The drop closes the trade'
        );
        await TestDeathExchangesOptions.expectReviveMessagesCount(
            context,
            2,
            'The ended trade sends the game over box again'
        );
        await expect.poll(
            async () => await E2eSeedAndRestoreApi.loadRows(context.gameConfig, 'itemsInventory', killed.axeFilters),
            {message: 'The axe is dropped from the unlocked inventory', timeout: TimeConstants.SERVER_RESPONSE}
        ).toEqual([]);
        await expect.poll(
            async () => (await DeathDropSteps.fetchRoomDrops(context.gameConfig)).length,
            {message: 'The axe lies in the room', timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(TestDeathExchangesOptions.DROPPED_QUANTITY);
    }

    static async runDropKeepsTradeTest(context)
    {
        await ServerEventsApi.record(context, [TestDeathExchangesOptions.DEATH_EVENT]);
        let killed = await TestDeathExchangesOptions.killWithDropAndOpenTrade(context, false);
        await expect.poll(
            async () => (await ServerEventsApi.fetchRecorded(context, TestDeathExchangesOptions.DEATH_EVENT)).length,
            {message: 'Every death listener ran, the drop one too', timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(1);
        await DeathExchangesSteps.expectTradeOpenForBoth(
            context,
            killed.players,
            true,
            'The drop keeps the trade open'
        );
        await TestDeathExchangesOptions.expectReviveMessagesCount(
            context,
            1,
            'The kept trade sends no game over box again'
        );
        expect(
            await DeathDropSteps.fetchRoomDrops(context.gameConfig),
            'The locked inventory drops nothing'
        ).toEqual([]);
        expect(
            (await E2eSeedAndRestoreApi.loadRows(context.gameConfig, 'itemsInventory', killed.axeFilters)).map(
                row => Number(row.is_active)
            ),
            'The axe is kept stored equipped'
        ).toEqual([1]);
    }

    static run()
    {
        test.describe('Death Exchanges Options', () => {
            test('dead player answering to use the restoration item with the revive options cancelling has its trade closed at once', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                let context = {page, secondPage, screenshots, gameConfig, e2eGroup, longRun};
                await TestDeathExchangesOptions.runItemAnswerClosesTradeTest(
                    context,
                    Selectors.gameOver.restorationItemUseButton,
                    async (restorationItemKey) => await DeathReviveSteps.expectRevivedInForest(
                        context,
                        restorationItemKey
                    )
                );
            });
            test('dead player answering to keep the restoration item with the revive options cancelling has its trade closed at once', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                let context = {page, secondPage, screenshots, gameConfig, e2eGroup, longRun};
                await TestDeathExchangesOptions.runItemAnswerClosesTradeTest(
                    context,
                    Selectors.gameOver.restorationItemKeepButton,
                    async (restorationItemKey) => await TestDeathExchangesOptions.expectKeptItemTownRevive(
                        context,
                        restorationItemKey
                    )
                );
            });
            test('dead player answering to use the restoration item with the revive options not cancelling keeps its trade until the auto revive', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathExchangesOptions.runItemUseKeepsTradeTest(
                    {page, secondPage, screenshots, gameConfig, e2eGroup, longRun}
                );
            });
            test('dead player answering to keep the restoration item with the revive options not cancelling keeps its trade until the town revive', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathExchangesOptions.runItemKeepKeepsTradeTest(
                    {page, secondPage, screenshots, gameConfig, e2eGroup, longRun}
                );
            });
            test('dead player with the revive options cancelling is offered the resurrection ad with its trade open and the ad start closes it', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathExchangesOptions.runAdStartClosesTradeTest(
                    {page, secondPage, screenshots, gameConfig, e2eGroup, longRun}
                );
            });
            test('dead player with the revive options not cancelling is offered the resurrection ad only once its trade is closed', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                let context = {page, secondPage, screenshots, gameConfig, e2eGroup, longRun};
                await TestDeathExchangesOptions.runAdOfferedOnceTradeEndedTest(context, async (players) => {
                    await TradeSteps.close(players.partner, players.dead);
                    await TradeSteps.expectLocked(
                        context,
                        players.partner,
                        false,
                        'The closed trade unlocks the other player',
                        Login.FOREST_ROOM_NAME
                    );
                });
            });
            test('dead player with the revive options not cancelling is offered the resurrection ad once the other player left and ended its trade', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathExchangesOptions.runAdOfferedOnceTradeEndedTest(
                    {page, secondPage, screenshots, gameConfig, e2eGroup, longRun},
                    async () => await secondPage.goto('about:blank')
                );
            });
            test('dead player dropping its items with the drop cancelling the exchanges has its trade closed for both and drops its axe', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathExchangesOptions.runDropCancelsTradeTest(
                    {page, secondPage, screenshots, gameConfig, e2eGroup, longRun}
                );
            });
            test('dead player dropping its items with the drop not cancelling the exchanges keeps its trade open and drops nothing', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathExchangesOptions.runDropKeepsTradeTest(
                    {page, secondPage, screenshots, gameConfig, e2eGroup, longRun}
                );
            });
        });
    }

}

TestDeathExchangesOptions.run();
