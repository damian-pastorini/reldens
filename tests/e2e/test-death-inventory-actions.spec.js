/**
 *
 * Reldens - Test Death Inventory Actions
 *
 * Tests the inventory messages sent by a dead player (DeathReviveSteps kills it in the forest with a real enemy hit,
 * with the death teleport and the automatic revive off, so the player stays dead until it asks for the revive): the
 * player that uses a consumable or equips or unequips an item stays dead and the action is refused (no life and no
 * consumed item, no stat change and the item keeps its stored equipped state), with
 * server/players/exchanges/allowWhileDead forced off or on; the player that starts a trade with the other player in the
 * forest or accepts the trade request of that player, and a trade invite of a player accepted by the other player after
 * the inviter died, stays dead and, with allowWhileDead off, no trade request reaches the other player and no trade
 * opens, with it on the request reaches it and the accepted trade opens for both players (every refused message checked
 * once the server counted it handled by the inventory message actions, since a refused one gets no answer, and the
 * received messages read after a room ping, so every message the server sent before it arrived); and with
 * the death teleport on, a restoration item removed while dead makes the death resolution use the real remaining
 * quantity, so the player revives in the town room instead of consuming the item.
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { DeathReviveSteps } = require('./helpers/death-revive-steps');
const { DeathExchangesSteps } = require('./helpers/death-exchanges-steps');
const { TradeSteps } = require('./helpers/trade-steps');
const { RoomMessagesRecorder } = require('./helpers/room-messages-recorder');
const { DeathObserverSteps } = require('./helpers/death-observer-steps');
const { E2eSeedAndRestoreApi } = require('./helpers/e2e-seed-and-restore-api');
const { Login } = require('./helpers/login');
const { TimeConstants } = require('./helpers/time-constants');
const { InventoryConst } = require('../../lib/inventory/constants');
const { GameConst } = require('../../lib/game/constants');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestDeathInventoryActions
{

    static fetchDeadConfig(isAllowedWhileDead)
    {
        return Object.assign(
            {[InventoryConst.EXCHANGES.CONFIG_PATHS.ALLOW_WHILE_DEAD]: isAllowedWhileDead},
            DeathReviveSteps.MANUAL_IN_PLACE_CONFIG
        );
    }

    static async killWithoutItems(context, isAllowedWhileDead)
    {
        await DeathReviveSteps.killPlayerCarryingItems(
            context,
            TestDeathInventoryActions.fetchDeadConfig(isAllowedWhileDead),
            0
        );
    }

    static async sendHandled(context, sendMessage)
    {
        let deadPlayer = {
            playerName: context.gameConfig.e2ePlayerName,
            sessionId: await DeathObserverSteps.fetchSessionId(context.page)
        };
        await TradeSteps.sendHandled(context, deadPlayer, sendMessage);
    }

    static async runUseConsumableTest(context, isAllowedWhileDead)
    {
        await TestDeathInventoryActions.killWithoutItems(context, isAllowedWhileDead);
        let fetchPotions = async () => await E2eSeedAndRestoreApi.fetchInventoryQuantity(
            context.gameConfig,
            context.gameConfig.e2ePlayerName,
            context.gameConfig.e2eConsumableItemId
        );
        let potionsBefore = await fetchPotions();
        expect(potionsBefore, 'The dead player carries the consumable').toBeGreaterThan(0);
        await TestDeathInventoryActions.sendHandled(context, async () => await RoomMessagesRecorder.sendMessage(
            context.page,
            {act: InventoryConst.ACTIONS.USE, 'idx': context.gameConfig.e2eConsumableItemId}
        ));
        let deadPlayer = await DeathReviveSteps.fetchPlayer(context, Login.FOREST_ROOM_NAME);
        expect(
            [deadPlayer.inState, deadPlayer.life],
            'The player stays dead with no life after using the consumable'
        ).toEqual([GameConst.STATUS.DEATH, 0]);
        expect(await fetchPotions(), 'The consumable is not consumed').toBe(potionsBefore);
    }

    static async runEquipActionTest(context, storedAsEquipped, isAllowedWhileDead)
    {
        let equipmentKey = context.gameConfig.e2eEquipableItemId;
        await E2eSeedAndRestoreApi.updateWithPreserve(
            context.gameConfig,
            context.e2eGroup,
            'itemsInventory',
            await E2eSeedAndRestoreApi.fetchInventoryFilters(
                context.gameConfig,
                context.gameConfig.e2ePlayerName,
                equipmentKey
            ),
            {is_active: storedAsEquipped ? 1 : 0}
        );
        await TestDeathInventoryActions.killWithoutItems(context, isAllowedWhileDead);
        let attackBefore = (await DeathReviveSteps.fetchPlayer(context, Login.FOREST_ROOM_NAME)).stats.atk;
        await TestDeathInventoryActions.sendHandled(context, async () => await RoomMessagesRecorder.sendMessage(
            context.page,
            {act: InventoryConst.ACTIONS.EQUIP, 'idx': equipmentKey}
        ));
        let deadPlayer = await DeathReviveSteps.fetchPlayer(context, Login.FOREST_ROOM_NAME);
        expect(deadPlayer.inState, 'The player stays dead after the equipment action').toBe(GameConst.STATUS.DEATH);
        expect(deadPlayer.stats.atk, 'The equipment action changes no stat').toBe(attackBefore);
        expect(
            (await E2eSeedAndRestoreApi.loadInventoryRows(
                context.gameConfig,
                context.gameConfig.e2ePlayerName,
                equipmentKey
            )).map(row => Number(row.is_active)),
            'The item keeps its stored equipped state'
        ).toEqual([storedAsEquipped ? 1 : 0]);
    }

    static async runRemoveRestorationItemTest(context)
    {
        let restorationItemKey = await DeathReviveSteps.killPlayerCarryingItems(context, {}, 1);
        await DeathReviveSteps.expectItemReviveMessage(context, restorationItemKey);
        await RoomMessagesRecorder.sendMessage(
            context.page,
            {act: InventoryConst.ACTIONS.REMOVE, 'idx': restorationItemKey}
        );
        await expect.poll(
            async () => await E2eSeedAndRestoreApi.fetchInventoryQuantity(
                context.gameConfig,
                context.gameConfig.e2ePlayerName,
                restorationItemKey
            ),
            {message: 'The restoration item is removed', timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(0);
        await DeathReviveSteps.expectRevivedInTown(
            context,
            (await DeathReviveSteps.fetchReviveLabels(context.gameConfig)).townRoom.name
        );
    }

    static async killNextToTradePartner(context, isAllowedWhileDead)
    {
        await TestDeathInventoryActions.killWithoutItems(context, isAllowedWhileDead);
        return await DeathExchangesSteps.enterTradePartner(context);
    }

    static async expectStillDead(context, message)
    {
        expect((await DeathReviveSteps.fetchPlayer(context, Login.FOREST_ROOM_NAME)).inState, message).toBe(
            GameConst.STATUS.DEATH
        );
    }

    static async answerHandled(context, answeringPlayer, inviterPlayer)
    {
        await TradeSteps.sendHandled(
            context,
            answeringPlayer,
            async () => await TradeSteps.answer(answeringPlayer, inviterPlayer)
        );
    }

    static async expectTradeShown(context, isShown, message)
    {
        for(let tradePage of [context.page, context.secondPage]){
            expect(
                (await RoomMessagesRecorder.fetchReceived(tradePage, InventoryConst.ACTIONS.TRADE_SHOW)).length,
                message
            ).toBe(isShown ? 1 : 0);
        }
    }

    static async runTradeStartTest(context, isAllowedWhileDead)
    {
        let players = await TestDeathInventoryActions.killNextToTradePartner(context, isAllowedWhileDead);
        await TradeSteps.sendHandled(
            context,
            players.dead,
            async () => await TradeSteps.start(players.dead, players.partner)
        );
        await TestDeathInventoryActions.expectStillDead(context, 'The player stays dead after starting the trade');
        await TestDeathInventoryActions.answerHandled(context, players.partner, players.dead);
        expect(
            (await RoomMessagesRecorder.fetchReceived(context.secondPage, InventoryConst.ACTIONS.TRADE_START)).length,
            'The other player gets the dead player trade request only with the dead player exchanges on'
        ).toBe(isAllowedWhileDead ? 1 : 0);
        await TestDeathInventoryActions.expectTradeShown(
            context,
            isAllowedWhileDead,
            'The trade started by the dead player opens only with the dead player exchanges on'
        );
    }

    static async runInviterDiedTest(context, isAllowedWhileDead)
    {
        await DeathExchangesSteps.prepareTradeDeath(
            context,
            TestDeathInventoryActions.fetchDeadConfig(isAllowedWhileDead),
            0
        );
        let placement = await DeathReviveSteps.enterForest(context, true);
        let players = await DeathExchangesSteps.enterTradePartner(context);
        await TradeSteps.start(players.dead, players.partner);
        await TradeSteps.waitForMessages(players.partner, InventoryConst.ACTIONS.TRADE_START, 1);
        await DeathReviveSteps.killPlayerInForest(
            context,
            placement,
            'The player died with its trade invite unanswered'
        );
        await TestDeathInventoryActions.answerHandled(context, players.partner, players.dead);
        await TestDeathInventoryActions.expectTradeShown(
            context,
            isAllowedWhileDead,
            'The invite of the player that died opens a trade only with the dead player exchanges on'
        );
        await TestDeathInventoryActions.expectStillDead(context, 'The inviter stays dead');
    }

    static async runTradeAcceptTest(context, isAllowedWhileDead)
    {
        let players = await TestDeathInventoryActions.killNextToTradePartner(context, isAllowedWhileDead);
        await RoomMessagesRecorder.sendMessage(
            context.secondPage,
            {act: InventoryConst.ACTIONS.TRADE_START, id: players.dead.sessionId}
        );
        await RoomMessagesRecorder.waitForMessage(
            context.page,
            InventoryConst.ACTIONS.TRADE_START,
            TimeConstants.SERVER_RESPONSE
        );
        await TestDeathInventoryActions.answerHandled(context, players.dead, players.partner);
        await TestDeathInventoryActions.expectTradeShown(
            context,
            isAllowedWhileDead,
            'The trade accepted by the dead player opens only with the dead player exchanges on'
        );
        await TestDeathInventoryActions.expectStillDead(context, 'The player stays dead after accepting the trade');
    }

    static run()
    {
        test.describe('Death Inventory Actions', () => {
            test('dead player using a consumable stays dead', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathInventoryActions.runUseConsumableTest(
                    {page, screenshots, gameConfig, e2eGroup, longRun},
                    false
                );
            });
            test('dead player using a consumable with the dead player exchanges on stays dead', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathInventoryActions.runUseConsumableTest(
                    {page, screenshots, gameConfig, e2eGroup, longRun},
                    true
                );
            });
            test('dead player equipping an item stays dead', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathInventoryActions.runEquipActionTest(
                    {page, screenshots, gameConfig, e2eGroup, longRun},
                    false,
                    false
                );
            });
            test('dead player unequipping an item stays dead', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathInventoryActions.runEquipActionTest(
                    {page, screenshots, gameConfig, e2eGroup, longRun},
                    true,
                    false
                );
            });
            test('dead player equipping an item with the dead player exchanges on stays dead', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathInventoryActions.runEquipActionTest(
                    {page, screenshots, gameConfig, e2eGroup, longRun},
                    false,
                    true
                );
            });
            test('dead player removing its restoration item revives in the town room', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathInventoryActions.runRemoveRestorationItemTest(
                    {page, screenshots, gameConfig, e2eGroup, longRun}
                );
            });
            test('dead player starting a trade stays dead', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathInventoryActions.runTradeStartTest(
                    {page, secondPage, screenshots, gameConfig, e2eGroup, longRun},
                    false
                );
            });
            test('dead player starting a trade with the dead player exchanges on opens it and stays dead', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathInventoryActions.runTradeStartTest(
                    {page, secondPage, screenshots, gameConfig, e2eGroup, longRun},
                    true
                );
            });
            test('dead player accepting a trade stays dead', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathInventoryActions.runTradeAcceptTest(
                    {page, secondPage, screenshots, gameConfig, e2eGroup, longRun},
                    false
                );
            });
            test('dead player accepting a trade with the dead player exchanges on opens it and stays dead', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathInventoryActions.runTradeAcceptTest(
                    {page, secondPage, screenshots, gameConfig, e2eGroup, longRun},
                    true
                );
            });
            test('trade invite accepted after its inviter died opens no trade', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathInventoryActions.runInviterDiedTest(
                    {page, secondPage, screenshots, gameConfig, e2eGroup, longRun},
                    false
                );
            });
            test('trade invite accepted after its inviter died with the dead player exchanges on opens the trade', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathInventoryActions.runInviterDiedTest(
                    {page, secondPage, screenshots, gameConfig, e2eGroup, longRun},
                    true
                );
            });
        });
    }

}

TestDeathInventoryActions.run();
