/**
 *
 * Reldens - Test Death Kept Exchanges
 *
 * Tests the death of a player with a trade open with the other player in the forest while the dead player exchanges
 * are on (server/players/exchanges/allowWhileDead true, forced for the group, ISSUE #583, DeathExchangesSteps), with
 * the death teleport on and the player carrying the restoration item: with the auto revive, the trade stays open for
 * both players while the player is dead (both inventories locked, no trade close, both trade boxes shown) and the
 * revive at the game over time closes it for both players, then consumes the item and revives the player where it died.
 * Without the auto revive the trade stays open for both until the player picks a revive option, each one closing it
 * for both players first whatever server/players/exchanges/reviveOptionCancels says (forced off, it only applies with
 * the auto revive): the revive request once the game over time passed (the item consumed, revived where it
 * died), the restoration item question answered with use (then the request consumes the item where it died) or with
 * keep (then the request revives it in the town room keeping the item), and the resurrection ad started by a player
 * without the item (the ad played longer than the checks, so the trade is closed while the ad still plays; its reward
 * item is consumed by the request where it died). A revive request whose trade close fails (the next server trade close
 * forced to fail once) leaves the inventory locked, so the item is not consumed and the player revives in the town room
 * keeping it, and its leaving the forest ends the trade of the other player (the trades completed while the player is
 * dead are tested in test-death-trade-restoration-items.spec.js). The item answers the server refuses keep the trade
 * open for both and tell no revive, checked once the death revive requests listener ran for every sent answer
 * (DeathExchangesSteps.sendRefusedItemChoices): a use that is not a boolean (then the use answer still closes it), a
 * second answer on a trade opened again after the first one (then the request still consumes the item where it died),
 * and the answers with no question: the item consumed automatically, the player without the item and the death
 * teleport off.
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { DeathReviveSteps } = require('./helpers/death-revive-steps');
const { DeathExchangesSteps } = require('./helpers/death-exchanges-steps');
const { TradeSteps } = require('./helpers/trade-steps');
const { ItemGrowthSteps } = require('./helpers/item-growth-steps');
const { RoomMessagesRecorder } = require('./helpers/room-messages-recorder');
const { Login } = require('./helpers/login');
const { TimeConstants } = require('./helpers/time-constants');
const { Selectors } = require('./selectors');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestDeathKeptExchanges
{

    static MANUAL_REVIVE_ON_WHILE_DEAD = DeathExchangesSteps.MANUAL_REVIVE_ON_WHILE_DEAD;

    static async runTradeClosedAtAutoReviveTest(context)
    {
        let killed = await DeathExchangesSteps.killWithOpenTrade(
            context,
            DeathExchangesSteps.EXCHANGES_ON_WHILE_DEAD
        );
        await DeathExchangesSteps.expectTradeOpenForBoth(
            context,
            killed.players,
            true,
            'The trade stays open while the player is dead'
        );
        await DeathReviveSteps.expectRevivedInForest(context, killed.restorationItemKey);
        await DeathExchangesSteps.expectTradeOpenForBoth(
            context,
            killed.players,
            false,
            'The auto revive closes the trade'
        );
    }

    static async runTradeClosedAtReviveRequestTest(context)
    {
        let killed = await DeathExchangesSteps.killWithOpenTrade(
            context,
            TestDeathKeptExchanges.MANUAL_REVIVE_ON_WHILE_DEAD
        );
        await expect(
            context.page.locator(Selectors.gameOver.reviveButton),
            'The revive is ready once the game over time passed'
        ).toBeVisible({timeout: TimeConstants.PLAYER_REVIVE});
        await DeathExchangesSteps.expectTradeOpenForBoth(
            context,
            killed.players,
            true,
            'The trade stays open until the revive request'
        );
        await DeathReviveSteps.expectItemReviveMessage(context, killed.restorationItemKey);
        await DeathReviveSteps.requestReviveInForest(context);
        await DeathExchangesSteps.expectTradeOpenForBoth(
            context,
            killed.players,
            false,
            'The revive request closes the trade'
        );
        await DeathReviveSteps.expectItemConsumedInForest(context, killed.restorationItemKey);
    }

    static async runTradeClosedAtItemAnswerTest(context, answerButton, expectRevive)
    {
        let killed = await DeathExchangesSteps.killAskedForTheItem(
            context,
            TestDeathKeptExchanges.MANUAL_REVIVE_ON_WHILE_DEAD
        );
        await DeathExchangesSteps.answerClosingTrade(context, killed, answerButton);
        await expectRevive(killed.restorationItemKey);
    }

    static async expectUsedItemRevive(context, restorationItemKey)
    {
        await DeathReviveSteps.expectItemReviveMessage(context, restorationItemKey);
        await DeathReviveSteps.requestReviveInForest(context);
        await DeathReviveSteps.expectItemConsumedInForest(context, restorationItemKey);
    }

    static async expectKeptItemRevive(context, restorationItemKey)
    {
        let townRoomName = await DeathReviveSteps.expectTownGameOverMessage(context, 0);
        await DeathReviveSteps.requestReviveInForest(context);
        await DeathReviveSteps.expectRevivedInTown(context, townRoomName);
        await DeathReviveSteps.expectRestorationItemQuantity(context, restorationItemKey, 1);
    }

    static async runTradeClosedAtAdStartTest(context)
    {
        let killed = await DeathExchangesSteps.killWithAdAndOpenTrade(
            context,
            TestDeathKeptExchanges.MANUAL_REVIVE_ON_WHILE_DEAD
        );
        await DeathExchangesSteps.playAdClosingTrade(context, killed);
        await TestDeathKeptExchanges.expectUsedItemRevive(context, killed.restorationItemKey);
    }

    static async runFailedTradeCloseTest(context)
    {
        let killed = await DeathExchangesSteps.killWithOpenTrade(
            context,
            TestDeathKeptExchanges.MANUAL_REVIVE_ON_WHILE_DEAD
        );
        await DeathReviveSteps.expectItemReviveMessage(context, killed.restorationItemKey);
        await DeathExchangesSteps.failNextTradeClose(context);
        await DeathReviveSteps.requestReviveInForest(context);
        await DeathReviveSteps.expectRevivedInTown(
            context,
            (await DeathReviveSteps.fetchReviveLabels(context.gameConfig)).townRoom.name
        );
        expect(
            (await ItemGrowthSteps.fetchCalls(
                context,
                DeathExchangesSteps.TRADE_ACTIONS_PATH,
                DeathExchangesSteps.TRADE_CLOSE_METHOD
            )).done,
            'The revive trade close failed once'
        ).toBe(1);
        await DeathReviveSteps.expectRestorationItemQuantity(context, killed.restorationItemKey, 1);
        await TradeSteps.expectTradeOpen(
            context,
            killed.players.partner,
            false,
            'The player leaving the forest ends the trade',
            Login.FOREST_ROOM_NAME
        );
        await TradeSteps.expectLocked(
            context,
            killed.players.partner,
            false,
            'The ended trade unlocks the other player',
            Login.FOREST_ROOM_NAME
        );
    }

    static async runInvalidChoicesKeepTradeTest(context)
    {
        let killed = await DeathExchangesSteps.killAskedForTheItem(
            context,
            TestDeathKeptExchanges.MANUAL_REVIVE_ON_WHILE_DEAD
        );
        await DeathExchangesSteps.sendRefusedItemChoices(
            context,
            killed,
            ['true', 1, null],
            'A use that is not a boolean'
        );
        await DeathExchangesSteps.answerClosingTrade(context, killed, Selectors.gameOver.restorationItemUseButton);
        for(let player of [killed.players.dead, killed.players.partner]){
            await RoomMessagesRecorder.start(player.page);
        }
        await TradeSteps.open(killed.players.dead, killed.players.partner);
        await DeathExchangesSteps.sendRefusedItemChoices(context, killed, [false, true], 'A second item answer');
        await TestDeathKeptExchanges.expectUsedItemRevive(context, killed.restorationItemKey);
    }

    static async runNoQuestionChoicesKeepTradeTest(context, configValues, restorationItemsCount, expectGameOver)
    {
        let killed = await DeathExchangesSteps.killWithOpenTrade(
            context,
            Object.assign({}, TestDeathKeptExchanges.MANUAL_REVIVE_ON_WHILE_DEAD, configValues),
            restorationItemsCount
        );
        await expectGameOver(killed.restorationItemKey);
        await DeathExchangesSteps.sendRefusedItemChoices(
            context,
            killed,
            [true, false],
            'An item answer with no question'
        );
    }

    static run()
    {
        test.describe('Death Kept Exchanges', () => {
            test('dead player keeping its trade open has it closed for both at the auto revive and revives where it died consuming the restoration item', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathKeptExchanges.runTradeClosedAtAutoReviveTest(
                    {page, secondPage, screenshots, gameConfig, e2eGroup, longRun}
                );
            });
            test('dead player keeping its trade open without the auto revive has it closed for both by its revive request', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathKeptExchanges.runTradeClosedAtReviveRequestTest(
                    {page, secondPage, screenshots, gameConfig, e2eGroup, longRun}
                );
            });
            test('dead player keeping its trade open without the auto revive has it closed for both by choosing to use the restoration item', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                let context = {page, secondPage, screenshots, gameConfig, e2eGroup, longRun};
                await TestDeathKeptExchanges.runTradeClosedAtItemAnswerTest(
                    context,
                    Selectors.gameOver.restorationItemUseButton,
                    async (restorationItemKey) => await TestDeathKeptExchanges.expectUsedItemRevive(
                        context,
                        restorationItemKey
                    )
                );
            });
            test('dead player keeping its trade open without the auto revive has it closed for both by choosing to keep the restoration item', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                let context = {page, secondPage, screenshots, gameConfig, e2eGroup, longRun};
                await TestDeathKeptExchanges.runTradeClosedAtItemAnswerTest(
                    context,
                    Selectors.gameOver.restorationItemKeepButton,
                    async (restorationItemKey) => await TestDeathKeptExchanges.expectKeptItemRevive(
                        context,
                        restorationItemKey
                    )
                );
            });
            test('dead player keeping its trade open without the auto revive has it closed for both by the resurrection ad start', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathKeptExchanges.runTradeClosedAtAdStartTest(
                    {page, secondPage, screenshots, gameConfig, e2eGroup, longRun}
                );
            });
            test('dead player whose revive fails to close its trade revives in the town room keeping the restoration item', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathKeptExchanges.runFailedTradeCloseTest(
                    {page, secondPage, screenshots, gameConfig, e2eGroup, longRun}
                );
            });
            test('dead player item answers that are not a boolean or come after the first answer keep its trade open', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathKeptExchanges.runInvalidChoicesKeepTradeTest(
                    {page, secondPage, screenshots, gameConfig, e2eGroup, longRun}
                );
            });
            test('dead player item answers with the restoration item consumed automatically keep its trade open', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                let context = {page, secondPage, screenshots, gameConfig, e2eGroup, longRun};
                await TestDeathKeptExchanges.runNoQuestionChoicesKeepTradeTest(
                    context,
                    {},
                    1,
                    async (restorationItemKey) => await DeathReviveSteps.expectItemReviveMessage(
                        context,
                        restorationItemKey
                    )
                );
            });
            test('dead player item answers without a restoration item keep its trade open', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                let context = {page, secondPage, screenshots, gameConfig, e2eGroup, longRun};
                await TestDeathKeptExchanges.runNoQuestionChoicesKeepTradeTest(
                    context,
                    DeathReviveSteps.ASKED_ITEM_CONFIG,
                    0,
                    async () => await DeathReviveSteps.expectTownGameOverMessage(context, 0)
                );
            });
            test('dead player item answers with the death teleport off keep its trade open', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                let context = {page, secondPage, screenshots, gameConfig, e2eGroup, longRun};
                await TestDeathKeptExchanges.runNoQuestionChoicesKeepTradeTest(
                    context,
                    Object.assign({}, DeathReviveSteps.TELEPORT_OFF, DeathReviveSteps.ASKED_ITEM_CONFIG),
                    1,
                    async () => await DeathReviveSteps.expectGameOverMessage(
                        context,
                        DeathReviveSteps.DEATH_SNIPPETS.reviveInPlace,
                        0
                    )
                );
            });
        });
    }

}

TestDeathKeptExchanges.run();
