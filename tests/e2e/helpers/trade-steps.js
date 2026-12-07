/**
 *
 * Reldens - Trade Steps
 *
 * The steps of the trading specs: the inventory rows of the group players preserved and the extra items seeded before
 * they log in (TeamSteps, each player with its page, name, player id and session id and its room messages recorded);
 * the trade messages a client sends (the start, the answer, the add, remove, confirm and disconfirm actions and the
 * close of the trade box), a trade opened and an offer confirmed by both players; an item action (use, equip or trash)
 * sent for the item of a key; the trade messages a client received; and the live trade state and items of a player
 * (TradesProbe, in the group start room or the given room, also for the offer, confirm and item id checks) with the
 * total quantity of an item key, live and stored; the inventory rows of the given players preserved; the messages of a
 * player sent and handled by the server inventory message actions (MessageActionsSteps, counted only for its session
 * and the inventory acts a test sends, never the trade box close a client sends back when the server ends its trade,
 * until the method finished them all, or for the given acts); the last confirm of a trade handled with the trade box
 * close each client sends back once the trade ended (ISSUE #615); no message of an act received by the given players
 * (read after a room ping, so every message the server sent them before arrived); a player gone from the group start
 * room, and the live server/players/exchanges/newCancelsActive mode turned on (a new exchange cancels the active ones,
 * restored by the group reset).
 *
 */

const { expect } = require('@playwright/test');
const { TeamSteps } = require('./team-steps');
const { RoomMessagesRecorder } = require('./room-messages-recorder');
const { E2eSeedAndRestoreApi } = require('./e2e-seed-and-restore-api');
const { GameplayE2eStateApi } = require('./gameplay-e2e-state-api');
const { MessageActionsSteps } = require('./message-actions-steps');
const { ParallelSpecGroups } = require('./parallel-spec-groups');
const { SecurityApi } = require('./security-api');
const { RoomMovementApi } = require('./room-movement-api');
const { TimeConstants } = require('./time-constants');
const { InventoryConst } = require('../../../lib/inventory/constants');
const { ObjectsConst } = require('../../../lib/objects/constants');
const { GameConst } = require('../../../lib/game/constants');

class TradeSteps
{

    static ACCEPT = '1';
    static TIME_OUT_PATH = 'client/trade/players/timeOut';
    static AWAIT_TIME_OUT_PATH = 'client/trade/players/awaitTimeOut';
    static MESSAGE_ACTIONS_PATH = 'inventory/package/inventoryMessageActions';
    static HANDLED_ACTS = [
        InventoryConst.ACTIONS.REMOVE,
        InventoryConst.ACTIONS.USE,
        InventoryConst.ACTIONS.EQUIP,
        InventoryConst.ACTIONS.TRADE_START,
        InventoryConst.ACTIONS.TRADE_ACCEPTED,
        InventoryConst.ACTIONS.TRADE_ACTION
    ];
    static END_ACTS = [InventoryConst.ACTIONS.TRADE_ACTION, GameConst.CLOSE_UI_ACTION];

    static async enterPlayers(context, playersCount = 2, seededItems = [], configValues = {})
    {
        await E2eSeedAndRestoreApi.overrideConfigs(context.gameConfig, context.e2eGroup, configValues);
        let playersNames = TeamSteps.USER_SUFFIXES.slice(0, playersCount).map(
            suffix => context.gameConfig['e2ePlayerName'+suffix]
        );
        await TradeSteps.preserveInventories(context, playersNames);
        for(let seededItem of seededItems){
            await E2eSeedAndRestoreApi.seedInventoryItem(
                context.gameConfig,
                context.e2eGroup,
                playersNames[seededItem.playerIndex],
                seededItem.itemKey,
                seededItem.qty
            );
        }
        return await TeamSteps.enterPlayers(context, playersCount);
    }

    static async preserveInventories(context, playersNames)
    {
        for(let playerName of playersNames){
            await E2eSeedAndRestoreApi.preserveRows(context.gameConfig, context.e2eGroup, 'itemsInventory', {
                owner_id: await E2eSeedAndRestoreApi.fetchRowId(context.gameConfig, 'players', {name: playerName})
            });
        }
    }

    static async start(fromPlayer, toPlayer)
    {
        await RoomMessagesRecorder.sendMessage(
            fromPlayer.page,
            {act: InventoryConst.ACTIONS.TRADE_START, id: toPlayer.sessionId}
        );
    }

    static async answer(answeringPlayer, inviterPlayer, value = TradeSteps.ACCEPT)
    {
        await RoomMessagesRecorder.sendMessage(
            answeringPlayer.page,
            {act: InventoryConst.ACTIONS.TRADE_ACCEPTED, id: inviterPlayer.sessionId, value}
        );
    }

    static async open(starterPlayer, partnerPlayer)
    {
        await TradeSteps.start(starterPlayer, partnerPlayer);
        await TradeSteps.waitForMessages(partnerPlayer, InventoryConst.ACTIONS.TRADE_START, 1);
        await TradeSteps.answer(partnerPlayer, starterPlayer);
        await TradeSteps.waitForMessages(starterPlayer, InventoryConst.ACTIONS.TRADE_SHOW, 1);
        await TradeSteps.waitForMessages(partnerPlayer, InventoryConst.ACTIONS.TRADE_SHOW, 1);
    }

    static async sendAction(player, partnerPlayer, sub, actionData = {}, sentTimes = 1)
    {
        let actionMessage = Object.assign(
            {
                act: InventoryConst.ACTIONS.TRADE_ACTION,
                id: partnerPlayer.sessionId,
                [ObjectsConst.TRADE_ACTIONS.SUB_ACTION]: sub
            },
            actionData
        );
        await RoomMessagesRecorder.sendMessages(player.page, new Array(sentTimes).fill(actionMessage));
    }

    static async offer(player, partnerPlayer, itemId, qty)
    {
        await TradeSteps.sendAction(player, partnerPlayer, ObjectsConst.TRADE_ACTIONS.ADD, {itemId, qty});
    }

    static async confirm(player, partnerPlayer, sentTimes = 1)
    {
        await TradeSteps.sendAction(player, partnerPlayer, ObjectsConst.TRADE_ACTIONS.CONFIRM, {}, sentTimes);
    }

    static async close(player, partnerPlayer)
    {
        await RoomMessagesRecorder.sendMessage(
            player.page,
            {act: GameConst.CLOSE_UI_ACTION, id: 'trade'+partnerPlayer.sessionId}
        );
    }

    static async offerAndConfirm(context, starterPlayer, partnerPlayer, itemId, qty, roomName)
    {
        await TradeSteps.offer(starterPlayer, partnerPlayer, itemId, qty);
        await TradeSteps.expectOffered(context, starterPlayer, {[itemId]: qty}, 'The item is offered', roomName);
        await TradeSteps.confirm(starterPlayer, partnerPlayer);
        await TradeSteps.expectConfirmed(context, starterPlayer, true, 'The starter confirms', roomName);
    }

    static async completeItemTrade(context, giver, receiver, itemKey, roomName)
    {
        let itemId = await TradeSteps.fetchItemId(context, giver, itemKey, roomName);
        await TradeSteps.offerAndConfirm(context, giver, receiver, itemId, 1, roomName);
        await TradeSteps.confirmTradeEnd(context, receiver, giver);
        await TradeSteps.expectStoredQuantity(context, receiver, itemKey, 1, 'The trade gives the item');
        await TradeSteps.expectStoredQuantity(context, giver, itemKey, 0, 'The trade takes the item');
    }

    static async waitForMessages(player, act, count)
    {
        await expect.poll(
            async () => (await RoomMessagesRecorder.fetchMessages(player.page, act)).length,
            {message: 'The '+act+' messages arrive to '+player.playerName, timeout: TimeConstants.SERVER_RESPONSE}
        ).toBeGreaterThanOrEqual(count);
    }

    static async fetchState(context, player, roomName = ParallelSpecGroups.fetchGroup(context.e2eGroup).startRoomName)
    {
        let state = await SecurityApi.request(
            context.gameConfig,
            'GET',
            '/api/e2e/trades/state?roomName='+encodeURIComponent(roomName)
                +'&playerName='+encodeURIComponent(player.playerName)
        );
        expect(state.items, 'The trade state of '+player.playerName+' must be read: '+state.error).toBeTruthy();
        return state;
    }

    static async fetchItemId(context, player, itemKey, roomName)
    {
        let items = (await TradeSteps.fetchState(context, player, roomName)).items;
        return Object.keys(items).find(inventoryId => itemKey === items[inventoryId].key);
    }

    static async sendItemAction(context, player, act, itemKey)
    {
        let itemId = await TradeSteps.fetchItemId(context, player, itemKey);
        await RoomMessagesRecorder.sendMessage(player.page, {act, 'idx': itemId});
        return itemId;
    }

    static async fetchQuantity(context, player, itemKey)
    {
        let items = (await TradeSteps.fetchState(context, player)).items;
        return Object.keys(items).filter(inventoryId => itemKey === items[inventoryId].key).reduce(
            (totalQuantity, inventoryId) => totalQuantity + Number(items[inventoryId].qty),
            0
        );
    }

    static async expectQuantity(context, player, itemKey, expectedQuantity, message)
    {
        await expect.poll(
            async () => await TradeSteps.fetchQuantity(context, player, itemKey),
            {message, timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(expectedQuantity);
    }

    static async expectStoredQuantity(context, player, itemKey, expectedQuantity, message)
    {
        await expect.poll(
            async () => await E2eSeedAndRestoreApi.fetchInventoryQuantity(
                context.gameConfig,
                player.playerName,
                itemKey
            ),
            {message, timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(expectedQuantity);
    }

    static async fetchOffer(context, player, roomName)
    {
        let trade = (await TradeSteps.fetchState(context, player, roomName)).trade;
        return trade ? trade.exchangeBetween[TradeSteps.fetchOwnKey(trade, player)] : false;
    }

    static async expectOffered(context, player, expectedOffer, message, roomName)
    {
        await expect.poll(
            async () => await TradeSteps.fetchOffer(context, player, roomName),
            {message, timeout: TimeConstants.SERVER_RESPONSE}
        ).toEqual(expectedOffer);
    }

    static async expectConfirmed(context, player, isConfirmed, message, roomName)
    {
        await expect.poll(async () => {
            let trade = (await TradeSteps.fetchState(context, player, roomName)).trade;
            return trade ? trade.confirmations[TradeSteps.fetchOwnKey(trade, player)] : false;
        }, {message, timeout: TimeConstants.SERVER_RESPONSE}).toBe(isConfirmed);
    }

    static async expectTradeOpen(context, player, isOpen, message, roomName)
    {
        await expect.poll(
            async () => Boolean((await TradeSteps.fetchState(context, player, roomName)).trade?.isOpen),
            {message, timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(isOpen);
    }

    static async sendHandled(
        context,
        sender,
        sendMessages,
        sentCount = 1,
        otherSenders = [],
        acts = TradeSteps.HANDLED_ACTS
    ){
        let featurePath = TradeSteps.MESSAGE_ACTIONS_PATH;
        await MessageActionsSteps.countHandled(
            context,
            MessageActionsSteps.FEATURE,
            featurePath,
            [sender, ...otherSenders].map(player => player.sessionId),
            acts
        );
        await sendMessages();
        await MessageActionsSteps.expectHandled(
            context,
            MessageActionsSteps.FEATURE,
            featurePath,
            sentCount,
            'The server handled the messages of '+sender.playerName
        );
    }

    static async confirmTradeEnd(context, player, partnerPlayer)
    {
        await TradeSteps.sendHandled(
            context,
            player,
            async () => await TradeSteps.confirm(player, partnerPlayer),
            3,
            [partnerPlayer],
            TradeSteps.END_ACTS
        );
    }

    static async expectLeftRoom(context, player)
    {
        await expect.poll(
            async () => await RoomMovementApi.fetchPlayer(
                context.gameConfig,
                ParallelSpecGroups.fetchGroup(context.e2eGroup).startRoomName,
                player.playerName
            ),
            {message: player.playerName+' left the room', timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(false);
    }

    static async offerHandled(context, player, partnerPlayer, itemId, qty)
    {
        await TradeSteps.sendHandled(
            context,
            player,
            async () => await TradeSteps.offer(player, partnerPlayer, itemId, qty)
        );
    }

    static async expectNoMessages(players, act, message)
    {
        for(let player of players){
            expect(await RoomMessagesRecorder.fetchReceived(player.page, act), message+': '+player.playerName)
                .toEqual([]);
        }
    }

    static async enableNewExchangeCancelsActive(context)
    {
        let changed = await GameplayE2eStateApi.changeFeatureProperty(
            context.gameConfig,
            context.e2eGroup,
            'inventory/package/inventoryMessageActions',
            'newExchangeCancelsActive',
            true
        );
        expect(changed.value, 'A new player trade cancels the active exchanges: '+changed.error).toBe(true);
    }

    static async expectLocked(context, player, isLocked, message, roomName)
    {
        await expect.poll(
            async () => (await TradeSteps.fetchState(context, player, roomName)).locked,
            {message, timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(isLocked);
    }

    static fetchOwnKey(trade, player)
    {
        return player.sessionId === trade.ownersIds.B ? 'B' : 'A';
    }

}

module.exports.TradeSteps = TradeSteps;
