/**
 *
 * Reldens - Test Trader Shop
 *
 * Tests the town trader shop purchases with its real buttons (exclusive group, TraderSteps, the player inventory
 * preserved for the group and the quantities of the traded items set on the live inventory, the prices read from the
 * stored trader requirements): the Buy and Sell option buttons open their tabs; the trader loaded from the storage (the
 * town reloaded like a restart, its items set through ItemsFactory.setOwnerItemsFromModels, ISSUE #607) lists every
 * item stored on it in the buy tab; a bought item is shown in the cart with its quantity, the confirm takes the
 * required coins, gives the item and shows the buy confirmed text; a bought quantity above 1 takes the price of every
 * unit and gives every unit (ISSUE #353); of two items affordable one by one but not together the second one is refused
 * in the cart and only the first one is bought (ISSUE #354); an item removed from the cart before the confirm is not
 * bought; a second purchase after a confirm runs as a new transaction; and the bought item and the left coins are
 * loaded again on a new login (the player inventory loaded from the storage, ISSUE #607). The sales are in
 * test-trader-shop-sales.spec.js.
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { TeamSteps } = require('./helpers/team-steps');
const { TraderSteps } = require('./helpers/trader-steps');
const { ItemsSteps } = require('./helpers/items-steps');
const { TradeSteps } = require('./helpers/trade-steps');
const { E2eSeedAndRestoreApi } = require('./helpers/e2e-seed-and-restore-api');
const { Login } = require('./helpers/login');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestTraderShop
{

    static COINS = 10;
    static BOUGHT_QUANTITY = 2;
    static fetchPrice = async (context, itemKey) => Number([
        ...await E2eSeedAndRestoreApi.loadRows(context.gameConfig, 'objectsItemsRequirements', {item_key: itemKey})
    ].shift().required_quantity);

    static async buyAndConfirm(context, player, itemKey)
    {
        let shop = await TraderSteps.openShop(context, player, 'buy');
        expect((await TraderSteps.addToCart(shop, itemKey)).subActionResult, 'The '+itemKey+' is added to the cart')
            .toBe(true);
        expect((await TraderSteps.confirm(shop)).subActionResult, 'The '+itemKey+' purchase is confirmed').toBe(true);
        await TraderSteps.expectConfirmedText(shop, TraderSteps.TRADER_SNIPPETS.buyConfirmed);
        return shop;
    }

    static async runOptionTabTest(context, action)
    {
        let player = (await TeamSteps.enterPlayers(context, 1)).shift();
        let shop = await TraderSteps.openShop(context, player, action);
        await expect(shop.container.locator('.confirm-'+action), 'The '+action+' tab shows its confirm button')
            .toBeVisible();
    }

    static async runBuyTest(context)
    {
        let player = await TraderSteps.enterWithItems(context, {coins: TestTraderShop.COINS, axe: 0});
        let shop = await TraderSteps.openShop(context, player, 'buy');
        let added = await TraderSteps.addToCart(shop, 'axe');
        expect(added.subActionResult, 'The axe is added to the cart').toBe(true);
        await expect(shop.container.locator('.trade-col-2 .trade-item-'+added.itemId+' .item-qty'), 'The cart quantity')
            .toHaveText('1');
        expect((await TraderSteps.confirm(shop)).subActionResult, 'The purchase is confirmed').toBe(true);
        await TraderSteps.expectConfirmedText(shop, TraderSteps.TRADER_SNIPPETS.buyConfirmed);
        await ItemsSteps.expectStoredQuantities(
            context,
            player,
            {coins: TestTraderShop.COINS - await TestTraderShop.fetchPrice(context, 'axe'), axe: 1},
            'The purchase takes the axe price and gives one axe'
        );
    }

    static async runQuantityBuyTest(context)
    {
        let itemKey = context.gameConfig.e2eConsumableItemId;
        let player = await TraderSteps.enterWithItems(context, {coins: TestTraderShop.COINS, [itemKey]: 0});
        let shop = await TraderSteps.openShop(context, player, 'buy');
        let added = await TraderSteps.addToCart(shop, itemKey, TestTraderShop.BOUGHT_QUANTITY);
        expect(added.subActionResult, 'The potions are added to the cart').toBe(true);
        expect((await TraderSteps.confirm(shop)).subActionResult, 'The purchase is confirmed').toBe(true);
        await ItemsSteps.expectStoredQuantities(
            context,
            player,
            {
                coins: TestTraderShop.COINS
                    - TestTraderShop.BOUGHT_QUANTITY * await TestTraderShop.fetchPrice(context, itemKey),
                [itemKey]: TestTraderShop.BOUGHT_QUANTITY
            },
            'A bought quantity above 1 takes the price of every unit and gives every unit'
        );
    }

    static async runUnaffordableTogetherTest(context)
    {
        let coins = await TestTraderShop.fetchPrice(context, 'axe')
            + await TestTraderShop.fetchPrice(context, 'spear') - 1;
        let player = await TraderSteps.enterWithItems(context, {coins, axe: 0, spear: 0});
        let shop = await TraderSteps.openShop(context, player, 'buy');
        expect((await TraderSteps.addToCart(shop, 'axe')).subActionResult, 'The axe is added').toBe(true);
        expect(
            (await TraderSteps.addToCart(shop, 'spear')).subActionResult,
            'The spear is refused, the coins do not pay both items'
        ).toBe(false);
        expect((await TraderSteps.confirm(shop)).subActionResult, 'The purchase of the axe alone is confirmed')
            .toBe(true);
        await ItemsSteps.expectStoredQuantities(
            context,
            player,
            {coins: coins - await TestTraderShop.fetchPrice(context, 'axe'), axe: 1, spear: 0},
            'Two items affordable one by one but not together are never both bought'
        );
    }

    static async fetchStoredTraderItemsKeys(context)
    {
        let gameConfig = context.gameConfig;
        let traderId = await E2eSeedAndRestoreApi.fetchRowId(gameConfig, 'objects', {
            client_key: gameConfig.e2eTraderKey
        });
        let traderRows = await E2eSeedAndRestoreApi.loadRows(gameConfig, 'objectsItemsInventory', {owner_id: traderId});
        let storedKeys = [];
        for(let traderRow of traderRows){
            let itemRows = await E2eSeedAndRestoreApi.loadRows(gameConfig, 'itemsItem', {id: traderRow.item_id});
            storedKeys.push(itemRows.shift().key);
        }
        return storedKeys.sort();
    }

    static async runBuyListTest(context)
    {
        await TraderSteps.reloadTown(context);
        let player = (await TeamSteps.enterPlayers(context, 1)).shift();
        let shop = await TraderSteps.openShop(context, player, 'buy');
        let listedItems = (await TraderSteps.fetchResults(shop.page)).pop().items;
        let storedKeys = await TestTraderShop.fetchStoredTraderItemsKeys(context);
        expect(
            [0 < storedKeys.length, Object.keys(listedItems).map(itemId => listedItems[itemId].key).sort()],
            'The trader loaded from the storage lists every stored item in the buy tab'
        ).toEqual([true, storedKeys]);
        await expect(shop.container.locator('.trade-col-1 .trade-item'), 'The buy tab shows every stored item')
            .toHaveCount(storedKeys.length);
    }

    static async runRemoveTest(context)
    {
        let player = await TraderSteps.enterWithItems(context, {coins: TestTraderShop.COINS, axe: 0});
        let shop = await TraderSteps.openShop(context, player, 'buy');
        let added = await TraderSteps.addToCart(shop, 'axe');
        let previousCount = (await TraderSteps.fetchResults(shop.page)).length;
        await shop.container.locator('.trade-col-2 .trade-item-'+added.itemId+' .trade-action-remove').click();
        await TraderSteps.waitForResult(shop, previousCount);
        await expect(shop.container.locator('.trade-col-2 .trade-item'), 'The cart is empty').toHaveCount(0);
        await TraderSteps.confirm(shop);
        await ItemsSteps.expectStoredQuantities(
            context,
            player,
            {coins: TestTraderShop.COINS, axe: 0},
            'The removed item is not bought'
        );
    }

    static async runSecondPurchaseTest(context)
    {
        let player = await TraderSteps.enterWithItems(context, {coins: TestTraderShop.COINS, axe: 0, spear: 0});
        await TestTraderShop.buyAndConfirm(context, player, 'axe');
        await TestTraderShop.buyAndConfirm(context, player, 'spear');
        await ItemsSteps.expectStoredQuantities(
            context,
            player,
            {
                coins: TestTraderShop.COINS - await TestTraderShop.fetchPrice(context, 'axe')
                    - await TestTraderShop.fetchPrice(context, 'spear'),
                axe: 1,
                spear: 1
            },
            'Both purchases are paid and given'
        );
    }

    static async runReloginTest(context)
    {
        let player = await TraderSteps.enterWithItems(context, {coins: TestTraderShop.COINS, axe: 0});
        await TestTraderShop.buyAndConfirm(context, player, 'axe');
        await player.page.goto('about:blank');
        await Login.loginRootPlayer(player.page, context.gameConfig, context.longRun);
        expect(
            [
                await TradeSteps.fetchQuantity(context, player, 'axe'),
                await TradeSteps.fetchQuantity(context, player, 'coins')
            ],
            'The bought axe and the left coins are loaded on the new login'
        ).toEqual([1, TestTraderShop.COINS - await TestTraderShop.fetchPrice(context, 'axe')]);
    }

    static run()
    {
        test.describe('Trader Shop', () => {
            test('the real Buy option button opens the buy tab', async ({ page, gameConfig, e2eGroup, longRun }) => {
                await TestTraderShop.runOptionTabTest({page, gameConfig, e2eGroup, longRun}, 'buy');
            });
            test('the real Sell option button opens the sell tab', async ({ page, gameConfig, e2eGroup, longRun }) => {
                await TestTraderShop.runOptionTabTest({page, gameConfig, e2eGroup, longRun}, 'sell');
            });
            test('the trader loaded from the storage lists every stored item in the buy tab (ISSUE #607)', async ({ page, gameConfig, e2eGroup, longRun }) => {
                await TestTraderShop.runBuyListTest({page, gameConfig, e2eGroup, longRun});
            });
            test('a bought item shows in the cart, takes its price, is given and shows the buy confirmed text', async ({ page, gameConfig, e2eGroup, longRun }) => {
                await TestTraderShop.runBuyTest({page, gameConfig, e2eGroup, longRun});
            });
            test('a bought quantity above 1 takes the price of every unit and gives every unit', async ({ page, gameConfig, e2eGroup, longRun }) => {
                await TestTraderShop.runQuantityBuyTest({page, gameConfig, e2eGroup, longRun});
            });
            test('of two items affordable one by one but not together only the first one is bought', async ({ page, gameConfig, e2eGroup, longRun }) => {
                await TestTraderShop.runUnaffordableTogetherTest({page, gameConfig, e2eGroup, longRun});
            });
            test('an item removed from the cart before the confirm is not bought', async ({ page, gameConfig, e2eGroup, longRun }) => {
                await TestTraderShop.runRemoveTest({page, gameConfig, e2eGroup, longRun});
            });
            test('a second purchase after a confirm runs as a new transaction', async ({ page, gameConfig, e2eGroup, longRun }) => {
                await TestTraderShop.runSecondPurchaseTest({page, gameConfig, e2eGroup, longRun});
            });
            test('a bought item and the left coins are kept after a new login', async ({ page, gameConfig, e2eGroup, longRun }) => {
                await TestTraderShop.runReloginTest({page, gameConfig, e2eGroup, longRun});
            });
        });
    }

}

TestTraderShop.run();
