/**
 *
 * Reldens - Test Trader Shop Sales
 *
 * Tests the town trader shop sales with its real buttons (exclusive group, TraderSteps, the player inventory preserved
 * for the group and the quantities of the traded items set on the live inventory, the rewards read from the stored
 * trader rewards): a sold item shows its reward in the sell value column, the confirm takes the item, gives the reward
 * and shows the sell confirmed text, also when the reward is required from the trader inventory (its reward row set to
 * required and coins seeded on the trader, the town reloaded like a restart so the trader loads them, ISSUE #359) and
 * refused in the cart while the trader does not own that reward; and the sell list shows no equipped item and no item
 * without a reward. The purchases are in test-trader-shop.spec.js.
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { TraderSteps } = require('./helpers/trader-steps');
const { ItemsSteps } = require('./helpers/items-steps');
const { E2eSeedAndRestoreApi } = require('./helpers/e2e-seed-and-restore-api');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestTraderShopSales
{

    static TRADER_COINS = 10;
    static fetchReward = async (context, itemKey) => Number([
        ...await E2eSeedAndRestoreApi.loadRows(context.gameConfig, 'objectsItemsRewards', {item_key: itemKey})
    ].shift().reward_quantity);

    static async requireSellReward(context, traderCoins)
    {
        let gameConfig = context.gameConfig;
        let traderId = await E2eSeedAndRestoreApi.fetchRowId(gameConfig, 'objects', {
            client_key: gameConfig.e2eTraderKey
        });
        await E2eSeedAndRestoreApi.updateWithPreserve(
            gameConfig,
            context.e2eGroup,
            'objectsItemsRewards',
            {object_id: traderId, item_key: gameConfig.e2eSellItemId},
            {reward_item_is_required: 1}
        );
        if(0 < traderCoins){
            await E2eSeedAndRestoreApi.createRow(gameConfig, context.e2eGroup, 'objectsItemsInventory', {
                owner_id: traderId,
                item_id: await E2eSeedAndRestoreApi.fetchRowId(gameConfig, 'itemsItem', {key: 'coins'}),
                qty: traderCoins,
                remaining_uses: -1,
                is_active: 0
            });
        }
        await TraderSteps.reloadTown(context);
    }

    static async runSellTest(context)
    {
        let itemKey = context.gameConfig.e2eSellItemId;
        let reward = await TestTraderShopSales.fetchReward(context, itemKey);
        let player = await TraderSteps.enterWithItems(context, {coins: 0, [itemKey]: 1});
        let shop = await TraderSteps.openShop(context, player, 'sell');
        expect((await TraderSteps.addToCart(shop, itemKey)).subActionResult, 'The item is added to the sale')
            .toBe(true);
        await expect(shop.container.locator('.trade-col-3 .reward-qty'), 'The sell value column shows the reward')
            .toHaveText(String(reward));
        expect((await TraderSteps.confirm(shop)).subActionResult, 'The sale is confirmed').toBe(true);
        await TraderSteps.expectConfirmedText(shop, TraderSteps.TRADER_SNIPPETS.sellConfirmed);
        await ItemsSteps.expectStoredQuantities(
            context,
            player,
            {coins: reward, [itemKey]: 0},
            'The sale takes the item and gives its reward'
        );
    }

    static async runRequiredRewardSellTest(context)
    {
        await TestTraderShopSales.requireSellReward(context, TestTraderShopSales.TRADER_COINS);
        await TestTraderShopSales.runSellTest(context);
    }

    static async runMissingRequiredRewardSellTest(context)
    {
        let itemKey = context.gameConfig.e2eSellItemId;
        await TestTraderShopSales.requireSellReward(context, 0);
        let player = await TraderSteps.enterWithItems(context, {coins: 0, [itemKey]: 1});
        let shop = await TraderSteps.openShop(context, player, 'sell');
        expect(
            (await TraderSteps.addToCart(shop, itemKey)).subActionResult,
            'The sale is refused while the trader does not own the required reward'
        ).toBe(false);
        await ItemsSteps.expectStoredQuantities(context, player, {coins: 0, [itemKey]: 1}, 'The seller keeps the item');
    }

    static async runSellListTest(context)
    {
        let sellableKey = context.gameConfig.e2eSellItemId;
        let player = await TraderSteps.enterWithItems(context, {[sellableKey]: 1, branch: 1});
        await ItemsSteps.equipAxe(context, player);
        let shop = await TraderSteps.openShop(context, player, 'sell');
        let listedImage = (itemKey) => shop.container.locator('.trade-col-1 img[src$="/'+itemKey+'.png"]');
        await expect(listedImage(sellableKey), 'An item with a reward is listed').toHaveCount(1);
        await expect(listedImage(context.gameConfig.e2eEquipableItemId), 'The equipped item is not listed')
            .toHaveCount(0);
        await expect(listedImage('branch'), 'An item without a reward is not listed').toHaveCount(0);
    }

    static run()
    {
        test.describe('Trader Shop Sales', () => {
            test('a sold item shows its reward, is taken, gives its reward and shows the sell confirmed text', async ({ page, gameConfig, e2eGroup, longRun }) => {
                await TestTraderShopSales.runSellTest({page, gameConfig, e2eGroup, longRun});
            });
            test('a sale with its reward item required from the trader inventory completes', async ({ page, gameConfig, e2eGroup, longRun }) => {
                await TestTraderShopSales.runRequiredRewardSellTest({page, gameConfig, e2eGroup, longRun});
            });
            test('a sale with its reward item required is refused while the trader does not own the reward', async ({ page, gameConfig, e2eGroup, longRun }) => {
                await TestTraderShopSales.runMissingRequiredRewardSellTest({page, gameConfig, e2eGroup, longRun});
            });
            test('the sell list shows no equipped item and no item without a reward', async ({ page, gameConfig, e2eGroup, longRun }) => {
                await TestTraderShopSales.runSellListTest({page, gameConfig, e2eGroup, longRun});
            });
        });
    }

}

TestTraderShopSales.run();
