/**
 *
 * Reldens - Test Death Trade Restoration Items
 *
 * Tests a trade completed with the other player in the forest while the player is dead, with the dead player exchanges
 * on, the manual revive and the revive options not cancelling the exchanges (forced for the group, ISSUES #583 and
 * #615, DeathExchangesSteps): the trade end updates the game over box, the dead player giving its restoration item to
 * the other player (both confirm, the stored items moved) gets the town revive told and its request revives it in the
 * town room, and the dead player without the item receiving it from the other player gets the revive with the item told
 * and its request consumes it where it died. In both the trade end tells the dead player its box once, checked once the
 * server handled the last confirm and the trade box close both clients send back.
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { DeathReviveSteps } = require('./helpers/death-revive-steps');
const { DeathExchangesSteps } = require('./helpers/death-exchanges-steps');
const { TradeSteps } = require('./helpers/trade-steps');
const { RoomMessagesRecorder } = require('./helpers/room-messages-recorder');
const { Login } = require('./helpers/login');
const { ActionsConst } = require('../../lib/actions/constants');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestDeathTradeRestorationItems
{

    static async killWithTrade(context, restorationItemsCount, partnerRestorationItemsCount)
    {
        return await DeathExchangesSteps.killWithOpenTrade(
            context,
            DeathExchangesSteps.MANUAL_REVIVE_ON_WHILE_DEAD,
            restorationItemsCount,
            partnerRestorationItemsCount
        );
    }

    static async completeTradeTellingTheBoxOnce(context, killed, giver, receiver)
    {
        let reviveAct = ActionsConst.DEATH.ACTIONS.REVIVE_MESSAGE;
        let deadPage = killed.players.dead.page;
        let toldBefore = (await RoomMessagesRecorder.fetchReceived(deadPage, reviveAct)).length;
        await TradeSteps.completeItemTrade(context, giver, receiver, killed.restorationItemKey, Login.FOREST_ROOM_NAME);
        expect(
            (await RoomMessagesRecorder.fetchReceived(deadPage, reviveAct)).length,
            'The trade end tells the dead player its box once, the trade box closes sent back tell it nothing'
        ).toBe(toldBefore + 1);
    }

    static async runItemGivenAwayTest(context)
    {
        let killed = await TestDeathTradeRestorationItems.killWithTrade(context, 1, 0);
        await DeathReviveSteps.expectItemReviveMessage(context, killed.restorationItemKey);
        await TestDeathTradeRestorationItems.completeTradeTellingTheBoxOnce(
            context,
            killed,
            killed.players.dead,
            killed.players.partner
        );
        let townRoomName = await DeathReviveSteps.expectTownGameOverMessage(context, 0);
        await DeathReviveSteps.requestReviveInForest(context);
        await DeathReviveSteps.expectRevivedInTown(context, townRoomName);
    }

    static async runItemReceivedTest(context)
    {
        let killed = await TestDeathTradeRestorationItems.killWithTrade(context, 0, 1);
        await DeathReviveSteps.expectTownGameOverMessage(context, 0);
        await TestDeathTradeRestorationItems.completeTradeTellingTheBoxOnce(
            context,
            killed,
            killed.players.partner,
            killed.players.dead
        );
        await DeathReviveSteps.expectItemReviveMessage(context, killed.restorationItemKey);
        await DeathReviveSteps.requestReviveInForest(context);
        await DeathReviveSteps.expectItemConsumedInForest(context, killed.restorationItemKey);
    }

    static run()
    {
        test.describe('Death Trade Restoration Items', () => {
            test('dead player trading its restoration item away gets the town revive in its game over box and revives in the town room', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathTradeRestorationItems.runItemGivenAwayTest(
                    {page, secondPage, screenshots, gameConfig, e2eGroup, longRun}
                );
            });
            test('dead player receiving a restoration item by trade gets the item revive in its game over box and revives where it died', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathTradeRestorationItems.runItemReceivedTest(
                    {page, secondPage, screenshots, gameConfig, e2eGroup, longRun}
                );
            });
        });
    }

}

TestDeathTradeRestorationItems.run();
