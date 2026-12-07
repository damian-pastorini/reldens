/**
 *
 * Reldens - Test Death Open Exchanges
 *
 * Tests the death of a player with an exchange open (ISSUE #583, DeathExchangesSteps), with the dead player exchanges
 * off (server/players/exchanges/allowWhileDead false, the default, forced for the group) and the death teleport on: a
 * player carrying the restoration item that dies in the forest with a trade open with the other player gets the trade
 * closed at its death for both players (no trade open, both inventories unlocked, each client gets the close of its
 * trade box and no trade box is shown), the game over box tells the revive where it died with the item, and it revives
 * in the forest consuming the item, with the item consumed automatically or asked and chosen to use; a player that dies
 * in the town room killed by the other player with the trader buy shop open gets the shop closed (the shop box hidden,
 * one close of the trader box, the inventory unlocked), the box tells the revive with the item and it revives where it
 * died in the town room consuming the item; and a dead player (the teleport and the auto revive off) sending the shop
 * option to the trader gets no shop and no answer, also with the dead player exchanges on (the trader shops refuse
 * every dead player whatever that config; checked once the town room counted the message handled, every message
 * observer done, since a refused one gets no answer).
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { DeathReviveSteps } = require('./helpers/death-revive-steps');
const { DeathReviveShowcase } = require('./helpers/death-revive-showcase');
const { DeathExchangesSteps } = require('./helpers/death-exchanges-steps');
const { TraderSteps } = require('./helpers/trader-steps');
const { TradeSteps } = require('./helpers/trade-steps');
const { NpcDialogSteps } = require('./helpers/npc-dialog-steps');
const { TestCombatDeath } = require('./helpers/test-combat-death');
const { GameplayE2eStateApi } = require('./helpers/gameplay-e2e-state-api');
const { Login } = require('./helpers/login');
const { TimeConstants } = require('./helpers/time-constants');
const { Selectors } = require('./selectors');
const { ActionsConst } = require('../../lib/actions/constants');
const { InventoryConst } = require('../../lib/inventory/constants');
const { GameConst } = require('../../lib/game/constants');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestDeathOpenExchanges
{

    static EXCHANGES_OFF_WHILE_DEAD = {[InventoryConst.EXCHANGES.CONFIG_PATHS.ALLOW_WHILE_DEAD]: false};
    static HANDLED_METHOD = 'executeMovePlayerActions';

    static async runTradeClosedAtDeathTest(context, configValues, chooseRevive)
    {
        let killed = await DeathExchangesSteps.killWithOpenTrade(
            context,
            Object.assign({}, TestDeathOpenExchanges.EXCHANGES_OFF_WHILE_DEAD, configValues)
        );
        await DeathExchangesSteps.expectTradeOpenForBoth(context, killed.players, false, 'The death closes the trade');
        await chooseRevive(killed.restorationItemKey);
        await DeathReviveSteps.expectRevivedInForest(context, killed.restorationItemKey);
    }

    static async chooseItemUse(context, restorationItemKey)
    {
        await DeathReviveSteps.expectRestorationItemQuestion(context, restorationItemKey);
        await DeathReviveShowcase.clickButton(context, Selectors.gameOver.restorationItemUseButton);
    }

    static async runShopClosedAtDeathTest(context)
    {
        let killed = await DeathExchangesSteps.killWithOpenShop(
            context,
            TestDeathOpenExchanges.EXCHANGES_OFF_WHILE_DEAD
        );
        let deadPlayer = await DeathReviveSteps.fetchPlayer(context, Login.TOWN_ROOM_NAME);
        await DeathExchangesSteps.expectShopClosed(context, killed, 'The death closes the shop');
        await DeathReviveSteps.expectItemReviveMessage(context, killed.restorationItemKey);
        await expect.poll(
            async () => (await DeathReviveSteps.fetchPlayer(context, Login.TOWN_ROOM_NAME)).life,
            {message: 'The player revives in the town room', timeout: TimeConstants.PLAYER_REVIVE}
        ).toBeGreaterThan(0);
        let revivedPlayer = await DeathReviveSteps.fetchPlayer(context, Login.TOWN_ROOM_NAME);
        expect([revivedPlayer.x, revivedPlayer.y], 'The player revives where it died').toEqual(
            [deadPlayer.x, deadPlayer.y]
        );
        await DeathReviveSteps.expectRestorationItemQuantity(context, killed.restorationItemKey, 0);
    }

    static async runDeadShopOpenTest(context, isAllowedWhileDead)
    {
        let entered = await DeathExchangesSteps.enterTownWithShop(
            context,
            Object.assign(
                {
                    [ActionsConst.DEATH.CONFIG_PATHS.TELEPORT_ENABLED]: false,
                    [InventoryConst.EXCHANGES.CONFIG_PATHS.ALLOW_WHILE_DEAD]: isAllowedWhileDead
                },
                DeathReviveSteps.MANUAL_REVIVE_CONFIG
            )
        );
        let traderKey = context.gameConfig.e2eTraderKey;
        await NpcDialogSteps.placeNextToNpc(context, context.page, traderKey);
        await TestCombatDeath.killPlayerByPlayer(context, Login.TOWN_ROOM_NAME);
        let handledCounter = await GameplayE2eStateApi.failRoomMethod(
            context.gameConfig,
            context.e2eGroup,
            Login.TOWN_ROOM_NAME,
            TestDeathOpenExchanges.HANDLED_METHOD,
            0,
            false
        );
        expect(handledCounter.methodKey, 'The handled town messages are counted: '+handledCounter.error).toBe(
            TestDeathOpenExchanges.HANDLED_METHOD
        );
        await TraderSteps.sendShopMessage({page: context.page, traderKey, action: DeathExchangesSteps.SHOP_ACTION}, {});
        await expect.poll(
            async () => (await GameplayE2eStateApi.fetchRoomMethodFailures(
                context.gameConfig,
                Login.TOWN_ROOM_NAME,
                TestDeathOpenExchanges.HANDLED_METHOD
            )).called,
            {message: 'The town room handled the shop message', timeout: TimeConstants.SERVER_RESPONSE}
        ).toBeGreaterThan(0);
        expect(await TraderSteps.fetchResults(context.page), 'The trader never answers the dead player').toEqual([]);
        await expect(context.page.locator(Selectors.trader.buyTab), 'No shop opens for the dead player').toBeHidden();
        await TradeSteps.expectLocked(
            context,
            entered.shopper,
            false,
            'The dead player inventory is not locked',
            Login.TOWN_ROOM_NAME
        );
        expect(
            (await DeathReviveSteps.fetchPlayer(context, Login.TOWN_ROOM_NAME)).inState,
            'The player stays dead after sending the shop option'
        ).toBe(GameConst.STATUS.DEATH);
    }

    static run()
    {
        test.describe('Death Open Exchanges', () => {
            test('dead player with a trade open and the restoration item auto consumed has the trade closed for both and revives where it died', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                let context = {page, secondPage, screenshots, gameConfig, e2eGroup, longRun};
                await TestDeathOpenExchanges.runTradeClosedAtDeathTest(
                    context,
                    {},
                    async (restorationItemKey) => await DeathReviveSteps.expectItemReviveMessage(
                        context,
                        restorationItemKey
                    )
                );
            });
            test('dead player with a trade open choosing to use the restoration item has the trade closed for both and revives where it died', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                let context = {page, secondPage, screenshots, gameConfig, e2eGroup, longRun};
                await TestDeathOpenExchanges.runTradeClosedAtDeathTest(
                    context,
                    DeathReviveSteps.ASKED_ITEM_CONFIG,
                    async (restorationItemKey) => await TestDeathOpenExchanges.chooseItemUse(
                        context,
                        restorationItemKey
                    )
                );
            });
            test('dead player with the trader shop open has the shop closed and revives where it died consuming the restoration item', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathOpenExchanges.runShopClosedAtDeathTest(
                    {page, secondPage, screenshots, gameConfig, e2eGroup, longRun}
                );
            });
            test('dead player sending the trader shop option gets no shop', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathOpenExchanges.runDeadShopOpenTest(
                    {page, secondPage, screenshots, gameConfig, e2eGroup, longRun},
                    false
                );
            });
            test('dead player sending the trader shop option with the dead player exchanges on gets no shop', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathOpenExchanges.runDeadShopOpenTest(
                    {page, secondPage, screenshots, gameConfig, e2eGroup, longRun},
                    true
                );
            });
        });
    }

}

TestDeathOpenExchanges.run();
