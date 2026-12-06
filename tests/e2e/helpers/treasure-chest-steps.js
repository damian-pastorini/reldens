/**
 *
 * Reldens - Treasure Chest Steps
 *
 * The forest treasure chest steps of the chest specs: the player enters the forest without enemies and with the moving
 * objects paused, its quests progress rows are preserved for the group and its stored chest row is moved away (so the
 * chest is not looted) before it is placed next to the chest (again after a new login, or after it walked away); its
 * coins and chest rows are read; the chest message is
 * sent with the chest client id (its key, or its id when the key is the asset key) and the chest UI answers are
 * awaited until they are the given ones; the chest is clicked for real (a click or a double click away from the own
 * player); the messages of the page player are sent and awaited until the forest room handled the given count of the
 * given acts (MessageActionsSteps), then the room is pinged so every answer the room sent while handling them reached
 * the page; and the chest interactions the page sent are counted (RoomMessagesRecorder sent recording).
 *
 */

const { expect, test } = require('@playwright/test');
const { TimingObjectSession } = require('./timing-object-session');
const { MovementScenario } = require('./movement-scenario');
const { E2eSeedAndRestoreApi } = require('./e2e-seed-and-restore-api');
const { RoomObjectsApi } = require('./room-objects-api');
const { Login } = require('./login');
const { RoomMessagesRecorder } = require('./room-messages-recorder');
const { MessageActionsSteps } = require('./message-actions-steps');
const { DeathObserverSteps } = require('./death-observer-steps');
const { Phaser } = require('./phaser');
const { TimeConstants } = require('./time-constants');
const { GameConst } = require('../../../lib/game/constants');
const { ObjectsConst } = require('../../../lib/objects/constants');

class TreasureChestSteps
{

    static CLICK_OFFSET = 6;
    static COIN_KEY = 'coins';
    static MOVED_QUEST_KEY = 'e2e-moved-chest-row';

    static async enterForest(context)
    {
        test.setTimeout(
            TimeConstants.forLongRun(TimeConstants.GAME_START + TimeConstants.NAVIGATION * 2, context.longRun)
        );
        await TimingObjectSession.enterForestWithoutEnemies(context.page, context.gameConfig, context.longRun);
        await MovementScenario.pauseMovingObjects(context.gameConfig, Login.FOREST_ROOM_NAME);
    }

    static async enterNextToChest(context)
    {
        await TreasureChestSteps.enterForest(context);
        return await TreasureChestSteps.prepareChest(context);
    }

    static async placeNextToChest(page, gameConfig, chestKey)
    {
        let placement = await RoomObjectsApi.placePlayerNextToObject(
            page,
            gameConfig,
            Login.FOREST_ROOM_NAME,
            chestKey,
            TimeConstants.SCENE_LOAD
        );
        expect(placement.reached, 'The player must be placed next to the chest: '+placement.error).toBe(true);
        return placement;
    }

    static async prepareChest(context, gameConfig = context.gameConfig, page = context.page)
    {
        let playerId = await E2eSeedAndRestoreApi.fetchRowId(gameConfig, 'players', {name: gameConfig.e2ePlayerName});
        await E2eSeedAndRestoreApi.preserveRows(gameConfig, context.e2eGroup, 'questsProgress', {player_id: playerId});
        await E2eSeedAndRestoreApi.updateWithPreserve(gameConfig, context.e2eGroup, 'questsProgress', {
            quest_key: gameConfig.e2eChestKey,
            player_id: playerId
        }, {quest_key: TreasureChestSteps.MOVED_QUEST_KEY});
        let placement = await TreasureChestSteps.placeNextToChest(page, gameConfig, gameConfig.e2eChestKey);
        await RoomMessagesRecorder.start(page);
        return {
            playerId,
            chestKey: placement.bodyKey,
            coinsBefore: await TreasureChestSteps.fetchCoins(gameConfig)
        };
    }

    static async fetchCoins(gameConfig)
    {
        return await E2eSeedAndRestoreApi.fetchInventoryQuantity(
            gameConfig,
            gameConfig.e2ePlayerName,
            TreasureChestSteps.COIN_KEY
        );
    }

    static async fetchChestRows(gameConfig, chest)
    {
        return await E2eSeedAndRestoreApi.loadRows(
            gameConfig,
            'questsProgress',
            {quest_key: chest.chestKey, player_id: chest.playerId}
        );
    }

    static async openChest(page, chest, message = {})
    {
        return await RoomMessagesRecorder.sendObjectMessage(
            page,
            chest.chestKey,
            Object.assign({act: ObjectsConst.OBJECT_INTERACTION}, message)
        );
    }

    static async expectAnswers(page, contents, message)
    {
        await expect.poll(
            async () => (await RoomMessagesRecorder.fetchMessages(page, GameConst.UI)).map(answer => answer.content),
            {message, timeout: TimeConstants.SERVER_RESPONSE}
        ).toEqual(contents);
    }

    static async clickChest(context, chest, isDoubleClick = false)
    {
        await Phaser.clickObjectAwayFromOwnPlayer(
            context.page,
            chest.chestKey,
            TreasureChestSteps.CLICK_OFFSET,
            isDoubleClick
        );
    }

    static async sendHandled(context, acts, sentCount, sendMessages)
    {
        let sessionIds = [await DeathObserverSteps.fetchSessionId(context.page)];
        await MessageActionsSteps.sendRoomHandled(context, context.page, sessionIds, acts, sentCount, sendMessages);
        await RoomMessagesRecorder.ping(context.page);
    }

    static async expectSentInteractions(context, count, message)
    {
        expect(await RoomMessagesRecorder.fetchSent(context.page, ObjectsConst.OBJECT_INTERACTION), message)
            .toHaveLength(count);
    }

}

module.exports.TreasureChestSteps = TreasureChestSteps;
