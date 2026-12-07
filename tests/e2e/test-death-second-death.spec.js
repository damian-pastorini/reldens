/**
 *
 * Reldens - Test Death Second Death
 *
 * Tests a second death of the same player after the first one was resolved (DeathReviveSteps kills it in the forest with
 * a real enemy hit, the second death comes from the other enemy of the same respawn layer, TestCombatDeath): the
 * restoration item choice and the revive ready flag of the first death are reset, so the second death asks again for
 * the item and waits again for the revive; the item consumed by the first death leaves the second one with the town
 * message and no item question; the resurrection ad watched in the first death is offered and rewarded again in the
 * second one, its single played row of the player (one row per player and ad) ended again by the replay; and the
 * client sends one movement stop per death and none after its revive, also when the revive message arrives before the
 * state patch that makes the player alive (the forest room patches are held until the revive message arrived and the
 * client ran its frames with the dead state, ISSUE #654), so its next death sends its stop again; once the town scene
 * ended its fade in (the client moves nothing during the scene transition and its end blurs the focused input), a player
 * disabled, enabled and disabled again by the server state sends one stop per disable and none when enabled, and a
 * player that dies while typing in the focused chat input (the chat box opened first, its input is hidden while it is
 * closed) sends its stop right away and no other once alive again.
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { DeathReviveSteps } = require('./helpers/death-revive-steps');
const { DeathReviveShowcase } = require('./helpers/death-revive-showcase');
const { DeathResurrectionAdSteps } = require('./helpers/death-resurrection-ad-steps');
const { GameplayE2eStateApi } = require('./helpers/gameplay-e2e-state-api');
const { MovementScenario } = require('./helpers/movement-scenario');
const { ChatSteps } = require('./helpers/chat-steps');
const { RoomMessagesRecorder } = require('./helpers/room-messages-recorder');
const { TestCombatDeath } = require('./helpers/test-combat-death');
const { TimeConstants } = require('./helpers/time-constants');
const { Login } = require('./helpers/login');
const { Selectors } = require('./selectors');
const { ActionsConst } = require('../../lib/actions/constants');
const { GameConst } = require('../../lib/game/constants');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestDeathSecondDeath
{

    static STOP_MESSAGE = {dir: '', act: GameConst.STOP};
    static PROCESSED_FRAMES = 5;

    static async waitForProcessedFrames(page)
    {
        let startFrame = await page.evaluate(() => window.reldens.gameEngine.loop.frame);
        await page.waitForFunction(
            (waited) => window.reldens.gameEngine.loop.frame >= waited.startFrame + waited.frames,
            {startFrame, frames: TestDeathSecondDeath.PROCESSED_FRAMES},
            {timeout: TimeConstants.SERVER_RESPONSE}
        );
        await RoomMessagesRecorder.ping(page);
    }

    static async reviveBeforeTheStatePatch(context)
    {
        let page = context.page;
        let gameConfig = context.gameConfig;
        await expect(page.locator(Selectors.gameOver.reviveButton)).toBeVisible({timeout: TimeConstants.PLAYER_REVIVE});
        let heldPatches = await GameplayE2eStateApi.changeRoomProperty(
            gameConfig,
            context.e2eGroup,
            Login.FOREST_ROOM_NAME,
            'patchRate',
            null
        );
        expect(heldPatches, 'The forest room patches must be held: '+heldPatches.error).toEqual(
            {propertyKey: 'patchRate', value: null}
        );
        await GameplayE2eStateApi.recordMovementMessages(gameConfig, gameConfig.e2ePlayerName);
        await RoomMessagesRecorder.start(page);
        await RoomMessagesRecorder.sendMessage(page, {act: ActionsConst.DEATH.ACTIONS.REVIVE_REQUEST});
        await RoomMessagesRecorder.waitForMessage(page, GameConst.REVIVED, TimeConstants.SERVER_RESPONSE);
        await TestDeathSecondDeath.waitForProcessedFrames(page);
        expect(
            await page.evaluate(() => window.reldens.getCurrentPlayer().state.inState),
            'The client got the revive message while its player state is still dead (the patches are held)'
        ).toBe(GameConst.STATUS.DEATH);
        expect(
            await GameplayE2eStateApi.fetchMovementMessages(gameConfig, gameConfig.e2ePlayerName),
            'The client sends no movement stop after its revive (ISSUE #654)'
        ).toEqual([]);
        await GameplayE2eStateApi.restoreLiveObjects(gameConfig, context.e2eGroup);
        await DeathReviveSteps.expectAliveInForest(context);
        await page.waitForFunction(
            (activeState) => activeState === window.reldens.getCurrentPlayer().state.inState,
            GameConst.STATUS.ACTIVE,
            {timeout: TimeConstants.SERVER_RESPONSE}
        );
    }

    static async runStopOncePerDeathTest(context)
    {
        let page = context.page;
        let gameConfig = context.gameConfig;
        await DeathReviveSteps.killPlayerCarryingItems(context, DeathReviveSteps.MANUAL_REVIVE_CONFIG, 1);
        await TestDeathSecondDeath.reviveBeforeTheStatePatch(context);
        await GameplayE2eStateApi.recordMovementMessages(gameConfig, gameConfig.e2ePlayerName);
        await TestDeathSecondDeath.killAgain(context);
        await page.waitForFunction(
            (deathState) => deathState === window.reldens.getCurrentPlayer().state.inState,
            GameConst.STATUS.DEATH,
            {timeout: TimeConstants.SERVER_RESPONSE}
        );
        await TestDeathSecondDeath.waitForProcessedFrames(page);
        expect(
            await GameplayE2eStateApi.fetchMovementMessages(gameConfig, gameConfig.e2ePlayerName),
            'The next death sends its movement stop once (ISSUE #654)'
        ).toEqual([TestDeathSecondDeath.STOP_MESSAGE]);
    }

    static async setStateAndWaitForTheClient(context, inState)
    {
        let gameConfig = context.gameConfig;
        let changed = await GameplayE2eStateApi.setPlayerState(
            gameConfig,
            Login.TOWN_ROOM_NAME,
            gameConfig.e2ePlayerName,
            inState
        );
        expect(changed.inState, 'The server sets the player state: '+changed.error).toBe(inState);
        await context.page.waitForFunction(
            (waitedState) => waitedState === window.reldens.getCurrentPlayer().state.inState,
            inState,
            {timeout: TimeConstants.SERVER_RESPONSE}
        );
        await TestDeathSecondDeath.waitForProcessedFrames(context.page);
        return await GameplayE2eStateApi.fetchMovementMessages(gameConfig, gameConfig.e2ePlayerName);
    }

    static async runStopOncePerDisableTest(context)
    {
        await Login.loginRootPlayer(context.page, context.gameConfig, context.longRun);
        await MovementScenario.waitForReadyScene(context.page);
        await GameplayE2eStateApi.recordMovementMessages(context.gameConfig, context.gameConfig.e2ePlayerName);
        let sentMessages = [];
        for(let inState of [GameConst.STATUS.DISABLED, GameConst.STATUS.ACTIVE, GameConst.STATUS.DISABLED]){
            sentMessages.push(await TestDeathSecondDeath.setStateAndWaitForTheClient(context, inState));
        }
        let stopMessage = TestDeathSecondDeath.STOP_MESSAGE;
        expect(
            sentMessages,
            'The client sends one movement stop per disable and none when it is enabled again (ISSUE #654)'
        ).toEqual([[stopMessage], [stopMessage], [stopMessage, stopMessage]]);
        await TestDeathSecondDeath.setStateAndWaitForTheClient(context, GameConst.STATUS.ACTIVE);
    }

    static async runStopWhileTypingTest(context)
    {
        let page = context.page;
        await Login.loginRootPlayer(page, context.gameConfig, context.longRun);
        await MovementScenario.waitForReadyScene(page);
        await ChatSteps.openChat(page);
        await page.locator(Selectors.chat.input).focus();
        await GameplayE2eStateApi.recordMovementMessages(context.gameConfig, context.gameConfig.e2ePlayerName);
        let deathMessages = await TestDeathSecondDeath.setStateAndWaitForTheClient(context, GameConst.STATUS.DEATH);
        expect(await page.evaluate(() => window.reldens.gameDom.insideInput()), 'The chat input keeps the focus')
            .toBe(true);
        expect(deathMessages, 'The death while typing in the chat input sends its movement stop right away (ISSUE #654)')
            .toEqual([TestDeathSecondDeath.STOP_MESSAGE]);
        expect(
            await TestDeathSecondDeath.setStateAndWaitForTheClient(context, GameConst.STATUS.ACTIVE),
            'The player alive again while typing sends no other stop'
        ).toEqual([TestDeathSecondDeath.STOP_MESSAGE]);
    }

    static async killAgain(context)
    {
        test.setTimeout(test.info().timeout + TimeConstants.ENEMY_KILL + TimeConstants.PLAYER_REVIVE);
        await TestCombatDeath.killPlayerAgain(context.page, context.gameConfig, TimeConstants.ENEMY_KILL);
    }

    static async runChoiceResetTest(context)
    {
        let restorationItemKey = await DeathReviveSteps.killPlayerCarryingItems(
            context,
            Object.assign({}, DeathReviveSteps.ASKED_ITEM_CONFIG, DeathReviveSteps.MANUAL_REVIVE_CONFIG),
            2
        );
        await DeathReviveSteps.expectRestorationItemQuestion(context, restorationItemKey);
        await DeathReviveShowcase.clickButton(context, Selectors.gameOver.restorationItemUseButton);
        await DeathReviveSteps.expectItemReviveMessage(context, restorationItemKey);
        await DeathReviveSteps.requestReviveInForest(context);
        await DeathReviveSteps.expectAliveInForest(context);
        await DeathReviveSteps.expectRestorationItemQuantity(context, restorationItemKey, 1);
        await TestDeathSecondDeath.killAgain(context);
        await DeathReviveSteps.expectRestorationItemQuestion(context, restorationItemKey);
        await DeathReviveSteps.expectReviveWait(context);
    }

    static async runLastItemConsumedTest(context)
    {
        let restorationItemKey = await DeathReviveSteps.killPlayerCarryingItems(context, {}, 1);
        await DeathReviveSteps.expectRevivedInForest(context, restorationItemKey);
        await TestDeathSecondDeath.killAgain(context);
        let townRoomName = await DeathReviveSteps.expectTownGameOverMessage(context, 0);
        await expect(
            context.page.locator(Selectors.gameOver.restorationItemUseButton),
            'No item question once the last item was consumed'
        ).toHaveCount(0);
        await DeathReviveSteps.expectRevivedInTown(context, townRoomName);
    }

    static async runAdOfferedAgainTest(context)
    {
        let adDeath = await DeathResurrectionAdSteps.killWithResurrectionAd(context, {}, 0);
        test.setTimeout(test.info().timeout + 2 * adDeath.adTimeout);
        await DeathResurrectionAdSteps.playAdAndExpectRevivedInForest(context, adDeath);
        let firstEndedAt = TestDeathSecondDeath.fetchEndedTimes(
            await DeathResurrectionAdSteps.fetchPlayedAds(context, adDeath.resurrectionAd.id)
        );
        await TestDeathSecondDeath.killAgain(context);
        await DeathResurrectionAdSteps.playAdAndExpectRevivedInForest(context, adDeath);
        let secondEndedAt = TestDeathSecondDeath.fetchEndedTimes(
            await DeathResurrectionAdSteps.fetchPlayedAds(context, adDeath.resurrectionAd.id)
        );
        expect(secondEndedAt, 'The single played ad row of the player is kept for the replay').toHaveLength(1);
        expect(secondEndedAt[0], 'The replay ends the played ad row again').toBeGreaterThan(firstEndedAt[0]);
    }

    static fetchEndedTimes(playedAds)
    {
        return playedAds.map(playedAd => new Date(playedAd.ended_at).getTime());
    }

    static run()
    {
        test.describe('Death Second Death', () => {
            test('second death asks again for the restoration item and waits again for the revive', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathSecondDeath.runChoiceResetTest({page, screenshots, gameConfig, e2eGroup, longRun});
            });
            test('second death after the last item was consumed shows the town message and no item question', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathSecondDeath.runLastItemConsumedTest({page, screenshots, gameConfig, e2eGroup, longRun});
            });
            test('resurrection ad watched in the first death is offered and rewarded again in the second one', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathSecondDeath.runAdOfferedAgainTest({page, screenshots, gameConfig, e2eGroup, longRun});
            });
            test('the client sends one movement stop per death and none after a revive that arrived before the alive state (ISSUE #654)', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathSecondDeath.runStopOncePerDeathTest({page, screenshots, gameConfig, e2eGroup, longRun});
            });
            test('the client sends one movement stop per disable and none when it is enabled again (ISSUE #654)', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathSecondDeath.runStopOncePerDisableTest({page, screenshots, gameConfig, e2eGroup, longRun});
            });
            test('a death while typing in the chat input sends its movement stop right away (ISSUE #654)', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathSecondDeath.runStopWhileTypingTest({page, screenshots, gameConfig, e2eGroup, longRun});
            });
        });
    }

}

TestDeathSecondDeath.run();
