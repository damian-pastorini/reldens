/**
 *
 * Reldens - Test Trading Ends
 *
 * Tests how a trade between the group players ends (ISSUES #585 and #615, TradeSteps, the @reldens/items-system
 * ExchangePlatform FINALIZED and BEFORE_CANCEL emits recorded by the ServerEventsApi, the messages each client received
 * read after a room ping): a finalized trade is finalized once, cancels nothing and sends each client one trade end, and
 * the trade box close each client sends back once its box closed (a close after the finalize) closes nothing on the
 * other client and ends nothing again, checked once the server handled the last confirm and both closes; a player
 * closing the box of an open trade closes the other player box once and cancels the trade once, and the close the
 * other client sends back is refused (ISSUE #618 guard, the cancelled trade has no inventories) and closes or cancels
 * nothing; and a player leaving the room with a trade open (the server close) closes the other player box once and
 * cancels the trade once the same way.
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { TradeSteps } = require('./helpers/trade-steps');
const { ServerEventsApi } = require('./helpers/server-events-api');
const { RoomMessagesRecorder } = require('./helpers/room-messages-recorder');
const { TimeConstants } = require('./helpers/time-constants');
const { InventoryConst } = require('../../lib/inventory/constants');
const { GameConst } = require('../../lib/game/constants');
const { ItemsEvents } = require('@reldens/items-system');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestTradingEnds
{

    static EXCHANGE_END_EVENTS = [ItemsEvents.EXCHANGE.FINALIZED, ItemsEvents.EXCHANGE.BEFORE_CANCEL];

    static async enterWithOpenTrade(context, starterIndex, partnerIndex, playersCount = 2)
    {
        test.setTimeout(TimeConstants.forLongRun(TimeConstants.GAME_START * (playersCount + 2), context.longRun));
        let players = await TradeSteps.enterPlayers(context, playersCount);
        await ServerEventsApi.record(context, TestTradingEnds.EXCHANGE_END_EVENTS);
        await TradeSteps.open(players[starterIndex], players[partnerIndex]);
        return [players[starterIndex], players[partnerIndex]];
    }

    static async expectExchangeEnds(context, expectedCounts, message)
    {
        let endedCounts = [];
        for(let eventName of TestTradingEnds.EXCHANGE_END_EVENTS){
            endedCounts.push((await ServerEventsApi.fetchRecorded(context, eventName)).length);
        }
        expect(endedCounts, message).toEqual(expectedCounts);
    }

    static async expectClosedOnce(closedPlayer, partnerPlayer, message)
    {
        expect(
            (await RoomMessagesRecorder.fetchReceived(closedPlayer.page, GameConst.CLOSE_UI_ACTION)).map(
                closeMessage => closeMessage.id
            ),
            message
        ).toEqual(['trade'+partnerPlayer.sessionId]);
        await expect(closedPlayer.page.locator('#box-trade'+partnerPlayer.sessionId), message+': hidden').toBeHidden();
    }

    static async runFinalizedTest(context)
    {
        let [sender, receiver] = await TestTradingEnds.enterWithOpenTrade(context, 0, 1);
        let potionId = await TradeSteps.fetchItemId(context, sender, context.gameConfig.e2eConsumableItemId);
        await TradeSteps.offerAndConfirm(context, sender, receiver, potionId, 1);
        await TradeSteps.confirmTradeEnd(context, receiver, sender);
        await TestTradingEnds.expectExchangeEnds(context, [1, 0], 'The trade is finalized once and cancelled never');
        for(let player of [sender, receiver]){
            expect(
                (await RoomMessagesRecorder.fetchReceived(player.page, InventoryConst.ACTIONS.TRADE_SHOW)).filter(
                    tradeMessage => true === tradeMessage.isTradeEnd
                ).length,
                'One trade end is sent to '+player.playerName
            ).toBe(1);
        }
        await TradeSteps.expectNoMessages(
            [sender, receiver],
            GameConst.CLOSE_UI_ACTION,
            'The trade box closes sent back after the finalize close nothing'
        );
        await expect(sender.page.locator('#box-trade'+receiver.sessionId), 'The sender box closes').toBeHidden();
        await expect(receiver.page.locator('#box-trade'+sender.sessionId), 'The receiver box closes').toBeHidden();
    }

    static async runPlayerCloseTest(context)
    {
        let [starter, partner] = await TestTradingEnds.enterWithOpenTrade(context, 0, 1);
        await TradeSteps.sendHandled(
            context,
            starter,
            async () => await starter.page.locator('#box-close-trade'+partner.sessionId).click(),
            2,
            [partner],
            [GameConst.CLOSE_UI_ACTION]
        );
        await TestTradingEnds.expectExchangeEnds(
            context,
            [0, 1],
            'The closed trade is cancelled once, the close sent back is refused and cancels nothing'
        );
        await TestTradingEnds.expectClosedOnce(partner, starter, 'The partner box is closed once');
        await TradeSteps.expectNoMessages([starter], GameConst.CLOSE_UI_ACTION, 'The close sent back closes nothing');
        await expect(starter.page.locator('#box-trade'+partner.sessionId), 'The starter box closes').toBeHidden();
    }

    static async runLeavingPlayerTest(context)
    {
        let [leaver, partner] = await TestTradingEnds.enterWithOpenTrade(context, 2, 0, 3);
        await TradeSteps.sendHandled(
            context,
            partner,
            async () => {
                await leaver.page.close();
                await TradeSteps.expectLeftRoom(context, leaver);
            },
            1,
            [],
            [GameConst.CLOSE_UI_ACTION]
        );
        await TestTradingEnds.expectExchangeEnds(
            context,
            [0, 1],
            'The leaving player trade is cancelled once, the close sent back is refused and cancels nothing'
        );
        await TestTradingEnds.expectClosedOnce(partner, leaver, 'The partner box is closed once');
    }

    static run()
    {
        test.describe('Trading Ends', () => {
            test('a finalized trade ends once and the box closes sent back close nothing', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestTradingEnds.runFinalizedTest({page, secondPage, screenshots, gameConfig, e2eGroup, longRun});
            });
            test('a player closing an open trade closes the other box once and ends it once', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestTradingEnds.runPlayerCloseTest(
                    {page, secondPage, screenshots, gameConfig, e2eGroup, longRun}
                );
            });
            test('a player leaving with an open trade closes the other box once and ends it once', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestTradingEnds.runLeavingPlayerTest(
                    {page, secondPage, screenshots, gameConfig, e2eGroup, longRun}
                );
            });
        });
    }

}

TestTradingEnds.run();
