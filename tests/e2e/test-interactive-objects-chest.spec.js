/**
 *
 * Reldens - Test Interactive Objects Chest
 *
 * Tests the forest treasure chest (e2eChestKey) with the forest moving objects paused on their original tiles (a
 * wandering NPC over the chest would take a real click), the player placed next to it and its quests progress rows
 * preserved for the group (a stored chest row of the player is moved away, so every case starts with the chest not
 * looted):
 * the first open gives one coin, stores the progress row, answers opened and plays the open animation; a second open
 * says it is empty with no coin; after a new login the chest is still looted; a second player loots it and gets its own
 * coin while the first player client gets no dialog; a real click on a looted chest toggles the animation without a
 * message; a real double click sends one interaction; a click out of reach closes with no dialog and a later click in
 * range opens it; a coin that can not be added says it is stuck and stores no row; two messages in one tick give one
 * coin and one row, the second gets no answer; a disabled player gets no answer, coin or row; with the close on out of
 * reach off no close message is sent; and a wrong id, a different act or a click on a page element over the chest get
 * no chest answer. A case expecting no answer awaits the forest room until it handled every sent chest message, then
 * pings the room (TreasureChestSteps), and a real click proves the chest interactions the page sent (sent recording).
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { TimingObjectSession } = require('./helpers/timing-object-session');
const { TimingMiningSteps } = require('./helpers/timing-mining-steps');
const { TreasureChestSteps } = require('./helpers/treasure-chest-steps');
const { RoomMessagesRecorder } = require('./helpers/room-messages-recorder');
const { RoomObjectsApi } = require('./helpers/room-objects-api');
const { Phaser } = require('./helpers/phaser');
const { Login } = require('./helpers/login');
const { TimeConstants } = require('./helpers/time-constants');
const { GameConst } = require('../../lib/game/constants');
const { ObjectsConst } = require('../../lib/objects/constants');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestInteractiveObjectsChest
{

    static FOUND = 'You found a coin!';
    static EMPTY = 'The chest is empty.';
    static STUCK = 'The chest seems stuck...';
    static OPENED_CLIENT = {isOpen: true, isLooted: true, pendingOpen: false, animation: 'chest_forest_1_open'};
    static OUT_OF_REACH_TILES = [8, 7, 6, 5];
    static MISSING_CHEST_ID = 'e2eMissingChest';
    static OTHER_ACT = 'e2eOtherAct';

    static async fetchChestClient(page, chestKey)
    {
        return await page.evaluate((key) => {
            let {isOpen, isLooted, pendingOpen, sceneSprite} = window.reldens.getActiveScene().objectsAnimations[key];
            return {isOpen, isLooted, pendingOpen, animation: sceneSprite?.anims?.currentAnim?.key || ''};
        }, chestKey);
    }

    static async openChestHandled(context, chest)
    {
        await TreasureChestSteps.sendHandled(
            context,
            [ObjectsConst.OBJECT_INTERACTION],
            1,
            async () => await TreasureChestSteps.openChest(context.page, chest)
        );
    }

    static async runFirstOpenTest(context)
    {
        let chest = await TreasureChestSteps.enterNextToChest(context);
        await TreasureChestSteps.openChest(context.page, chest);
        await TreasureChestSteps.expectAnswers(context.page, [TestInteractiveObjectsChest.FOUND], 'A coin is found');
        expect(await TreasureChestSteps.fetchCoins(context.gameConfig), 'One coin stored').toBe(chest.coinsBefore + 1);
        expect((await TreasureChestSteps.fetchChestRows(context.gameConfig, chest)).length, 'One progress row').toBe(1);
        expect(
            (await RoomMessagesRecorder.fetchMessages(context.page, GameConst.UI)).shift().opened,
            'Answered opened'
        ).toBe(true);
        await expect.poll(
            async () => await TestInteractiveObjectsChest.fetchChestClient(context.page, chest.chestKey),
            {message: 'The open animation plays', timeout: TimeConstants.SERVER_RESPONSE}
        ).toEqual(TestInteractiveObjectsChest.OPENED_CLIENT);
        await RoomMessagesRecorder.start(context.page);
        await TreasureChestSteps.openChest(context.page, chest);
        await TreasureChestSteps.expectAnswers(context.page, [TestInteractiveObjectsChest.EMPTY], 'Second open empty');
        expect(await TreasureChestSteps.fetchCoins(context.gameConfig), 'No second coin').toBe(chest.coinsBefore + 1);
    }

    static async runLootedAfterLoginTest(context)
    {
        let chest = await TreasureChestSteps.enterNextToChest(context);
        await TreasureChestSteps.openChest(context.page, chest);
        await TreasureChestSteps.expectAnswers(context.page, [TestInteractiveObjectsChest.FOUND], 'A coin is found');
        await context.page.reload();
        await Login.loginAndEnterForest(context.page, context.gameConfig, context.longRun);
        await TreasureChestSteps.placeNextToChest(context.page, context.gameConfig, chest.chestKey);
        await RoomMessagesRecorder.start(context.page);
        await TreasureChestSteps.openChest(context.page, chest);
        await TreasureChestSteps.expectAnswers(context.page, [TestInteractiveObjectsChest.EMPTY], 'Still looted');
    }

    static async runSecondPlayerTest(context)
    {
        let chest = await TreasureChestSteps.enterNextToChest(context);
        let secondGameConfig = Login.fetchSecondPlayerConfig(context.gameConfig);
        await Login.loginAndEnterForest(context.secondPage, secondGameConfig, context.longRun);
        let secondChest = await TreasureChestSteps.prepareChest(context, secondGameConfig, context.secondPage);
        await RoomMessagesRecorder.start(context.page);
        await TreasureChestSteps.openChest(context.page, chest);
        await TreasureChestSteps.expectAnswers(context.page, [TestInteractiveObjectsChest.FOUND], 'First player loots');
        await RoomMessagesRecorder.ping(context.secondPage);
        await TreasureChestSteps.expectAnswers(context.secondPage, [], 'The second player gets no dialog');
        expect(
            (await TestInteractiveObjectsChest.fetchChestClient(context.secondPage, chest.chestKey)).isOpen,
            'Closed for the second player'
        ).toBe(false);
        await TreasureChestSteps.openChest(context.secondPage, secondChest);
        await TreasureChestSteps.expectAnswers(
            context.secondPage,
            [TestInteractiveObjectsChest.FOUND],
            'The second player loots'
        );
        expect(await TreasureChestSteps.fetchCoins(secondGameConfig), 'The second player coin')
            .toBe(secondChest.coinsBefore + 1);
    }

    static async runRealClicksTest(context)
    {
        let chest = await TreasureChestSteps.enterNextToChest(context);
        await TimingMiningSteps.countInteractions(context.gameConfig, context.e2eGroup, chest.chestKey);
        await RoomMessagesRecorder.startSentRecording(context.page);
        await TreasureChestSteps.sendHandled(
            context,
            [ObjectsConst.OBJECT_INTERACTION],
            1,
            async () => await TreasureChestSteps.clickChest(context, chest, true)
        );
        await TreasureChestSteps.expectAnswers(
            context.page,
            [TestInteractiveObjectsChest.FOUND],
            'The double click opens the chest'
        );
        await TreasureChestSteps.expectSentInteractions(context, 1, 'The double click sends one interaction');
        expect(await TimingMiningSteps.fetchInteractions(context.gameConfig, chest.chestKey), 'One interaction')
            .toBe(1);
        await TreasureChestSteps.clickChest(context, chest);
        await expect.poll(
            async () => (await TestInteractiveObjectsChest.fetchChestClient(context.page, chest.chestKey)).isOpen,
            {message: 'The click closes it', timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(false);
        await TreasureChestSteps.expectSentInteractions(context, 1, 'The looted chest asks nothing');
        await RoomMessagesRecorder.ping(context.page);
        expect(await TimingMiningSteps.fetchInteractions(context.gameConfig, chest.chestKey), 'No new interaction')
            .toBe(1);
    }

    static async walkOutOfReach(context, chest)
    {
        let chestState = await TimingObjectSession.fetchTimingState(context.gameConfig, chest.chestKey);
        expect(chestState.interactionArea, 'The chest interaction area is read: '+chestState.error).toBeGreaterThan(0);
        let lineStart = await RoomObjectsApi.placePlayerOnLineStart(
            context.page,
            context.gameConfig,
            Login.FOREST_ROOM_NAME,
            TimeConstants.SCENE_LOAD,
            TestInteractiveObjectsChest.OUT_OF_REACH_TILES
        );
        expect(lineStart.reached, 'Placed on a clear line near the chest: '+lineStart.error).toBe(true);
        await TimingMiningSteps.walkToTileOutOfArea(context, {rock: chestState}, lineStart.tile);
    }

    static async runOutOfReachTest(context)
    {
        let chest = await TreasureChestSteps.enterNextToChest(context);
        await TestInteractiveObjectsChest.walkOutOfReach(context, chest);
        await TreasureChestSteps.clickChest(context, chest);
        await RoomMessagesRecorder.waitForMessage(
            context.page,
            GameConst.CLOSE_UI_ACTION,
            TimeConstants.SERVER_RESPONSE
        );
        await TreasureChestSteps.expectAnswers(context.page, [], 'No dialog out of reach');
        await TreasureChestSteps.placeNextToChest(context.page, context.gameConfig, chest.chestKey);
        await TreasureChestSteps.clickChest(context, chest);
        await TreasureChestSteps.expectAnswers(
            context.page,
            [TestInteractiveObjectsChest.FOUND],
            'The later click in range opens the chest'
        );
    }

    static async runStuckTest(context)
    {
        let chest = await TreasureChestSteps.enterNextToChest(context);
        await TimingObjectSession.overrideInventoryMethod(
            context.gameConfig,
            context.e2eGroup,
            'addItem',
            {failuresCount: 1, rejects: false}
        );
        await TreasureChestSteps.openChest(context.page, chest);
        await TreasureChestSteps.expectAnswers(
            context.page,
            [TestInteractiveObjectsChest.STUCK],
            'The coin add failure says stuck'
        );
        expect(await TreasureChestSteps.fetchChestRows(context.gameConfig, chest), 'No progress row').toEqual([]);
    }

    static async runSameTickTest(context)
    {
        let chest = await TreasureChestSteps.enterNextToChest(context);
        let objectId = await context.page.evaluate((key) => {
            let {key: chestKey, asset_key: assetKey, id} = window.reldens.getActiveScene().objectsAnimations[key];
            return chestKey === assetKey ? id : chestKey;
        }, chest.chestKey);
        await TreasureChestSteps.sendHandled(
            context,
            [ObjectsConst.OBJECT_INTERACTION],
            2,
            async () => await RoomMessagesRecorder.sendMessages(context.page, [
                {act: ObjectsConst.OBJECT_INTERACTION, id: objectId},
                {act: ObjectsConst.OBJECT_INTERACTION, id: objectId}
            ])
        );
        await TreasureChestSteps.expectAnswers(
            context.page,
            [TestInteractiveObjectsChest.FOUND],
            'Only the first message is answered'
        );
        expect(await TreasureChestSteps.fetchCoins(context.gameConfig), 'One coin stored').toBe(chest.coinsBefore + 1);
        expect((await TreasureChestSteps.fetchChestRows(context.gameConfig, chest)).length, 'One progress row').toBe(1);
    }

    static async runDisabledPlayerTest(context)
    {
        let chest = await TreasureChestSteps.enterNextToChest(context);
        await TimingObjectSession.disableForestPlayer(context.gameConfig);
        await TestInteractiveObjectsChest.openChestHandled(context, chest);
        await TreasureChestSteps.expectAnswers(context.page, [], 'The disabled player gets no answer');
        expect(await TreasureChestSteps.fetchCoins(context.gameConfig), 'The disabled player gets no coin')
            .toBe(chest.coinsBefore);
        expect(await TreasureChestSteps.fetchChestRows(context.gameConfig, chest), 'No progress row').toEqual([]);
    }

    static async runNoCloseUiTest(context)
    {
        let chest = await TreasureChestSteps.enterNextToChest(context);
        await TimingObjectSession.changeObjectProperty(
            context.gameConfig,
            context.e2eGroup,
            chest.chestKey,
            'closeInteractionOnOutOfReach',
            false
        );
        await TestInteractiveObjectsChest.walkOutOfReach(context, chest);
        await RoomMessagesRecorder.start(context.page);
        await TestInteractiveObjectsChest.openChestHandled(context, chest);
        expect(
            await RoomMessagesRecorder.fetchMessages(context.page, GameConst.CLOSE_UI_ACTION),
            'No close message'
        ).toEqual([]);
    }

    static async runNoAnswerTest(context)
    {
        let chest = await TreasureChestSteps.enterNextToChest(context);
        await TreasureChestSteps.sendHandled(
            context,
            [ObjectsConst.OBJECT_INTERACTION, TestInteractiveObjectsChest.OTHER_ACT],
            2,
            async () => {
                await RoomMessagesRecorder.sendMessage(
                    context.page,
                    {act: ObjectsConst.OBJECT_INTERACTION, id: TestInteractiveObjectsChest.MISSING_CHEST_ID}
                );
                await TreasureChestSteps.openChest(context.page, chest, {act: TestInteractiveObjectsChest.OTHER_ACT});
            }
        );
        await TreasureChestSteps.expectAnswers(context.page, [], 'No chest answer');
        expect(await TreasureChestSteps.fetchCoins(context.gameConfig), 'No coin').toBe(chest.coinsBefore);
    }

    static async runOverlayClickTest(context)
    {
        let chest = await TreasureChestSteps.enterNextToChest(context);
        await TimingMiningSteps.countInteractions(context.gameConfig, context.e2eGroup, chest.chestKey);
        await RoomMessagesRecorder.startSentRecording(context.page);
        expect(
            await Phaser.clickPageElementOverObject(context.page, chest.chestKey, TreasureChestSteps.CLICK_OFFSET),
            'A page element over the chest is clicked'
        ).toBe(true);
        await TreasureChestSteps.expectSentInteractions(context, 0, 'The page sends no interaction');
        await RoomMessagesRecorder.ping(context.page);
        expect(await TimingMiningSteps.fetchInteractions(context.gameConfig, chest.chestKey), 'No interaction is sent')
            .toBe(0);
    }

    static run()
    {
        test.describe('Interactive Objects Chest', () => {
            test('click on a page element over the chest sends nothing', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestInteractiveObjectsChest.runOverlayClickTest(
                    {page, screenshots, gameConfig, e2eGroup, longRun}
                );
            });
            test('first open gives a coin and plays the open animation, the second is empty', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestInteractiveObjectsChest.runFirstOpenTest({page, screenshots, gameConfig, e2eGroup, longRun});
            });
            test('chest stays looted after a new login', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestInteractiveObjectsChest.runLootedAfterLoginTest(
                    {page, screenshots, gameConfig, e2eGroup, longRun}
                );
            });
            test('second player loots its own coin and the first client gets no dialog', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestInteractiveObjectsChest.runSecondPlayerTest(
                    {page, secondPage, screenshots, gameConfig, e2eGroup, longRun}
                );
            });
            test('real double click opens once and a click on the looted chest asks nothing', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestInteractiveObjectsChest.runRealClicksTest({page, screenshots, gameConfig, e2eGroup, longRun});
            });
            test('click out of reach closes with no dialog and a later click opens it', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestInteractiveObjectsChest.runOutOfReachTest({page, screenshots, gameConfig, e2eGroup, longRun});
            });
            test('coin add failure says stuck and stores no row', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestInteractiveObjectsChest.runStuckTest({page, screenshots, gameConfig, e2eGroup, longRun});
            });
            test('two messages in one tick give one coin and one row', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestInteractiveObjectsChest.runSameTickTest({page, screenshots, gameConfig, e2eGroup, longRun});
            });
            test('disabled player gets no chest answer, coin or row', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestInteractiveObjectsChest.runDisabledPlayerTest(
                    {page, screenshots, gameConfig, e2eGroup, longRun}
                );
            });
            test('close on out of reach off sends no close message', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestInteractiveObjectsChest.runNoCloseUiTest({page, screenshots, gameConfig, e2eGroup, longRun});
            });
            test('wrong id and different act get no chest answer', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestInteractiveObjectsChest.runNoAnswerTest({page, screenshots, gameConfig, e2eGroup, longRun});
            });
        });
    }

}

TestInteractiveObjectsChest.run();
