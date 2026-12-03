/**
 *
 * Reldens - Test Scene Load Reconnect
 *
 * Tests a server move of a player whose next scene is still loading (exclusive group, ISSUE #563): the player logs in
 * the town, the map of the forest is held (the page route of its JSON waits for the gate) and the player is placed on
 * the town change point to the forest, so its client joins the forest room while the forest scene has no player yet;
 * the server then places it on the forest change point to the town and sends the reconnect: the client joins the
 * town, the server gets that join and the page throws no error; the same for a server relocation to the town
 * (PlayerRelocator, the move of a death relocation or a teleport) and for a relocation to the second house on server-2
 * (a server change, server-2 gets the join); and the ESC key and a target clear (the one a dialog
 * with client/ui/uiTarget/hideOnDialog runs) while the forest scene loads clear nothing and throw no page error, the
 * scene then creates its player; and a reconnect whose start fails (a reldens.beforeReconnectGameClient listener added
 * from the page throws) shows the reconnect error modal to reload instead of leaving the client in the old scene.
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { RoomObjectsApi } = require('./helpers/room-objects-api');
const { CrossServerHouseAssignment } = require('./helpers/cross-server-house-assignment');
const { GameplayE2eStateApi } = require('./helpers/gameplay-e2e-state-api');
const { Navigation } = require('./helpers/navigation');
const { Login } = require('./helpers/login');
const { TimeConstants } = require('./helpers/time-constants');
const { Selectors } = require('./selectors');
const GameTranslations = require('../../lib/game/client/snippets/en_US');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestSceneLoadReconnect
{

    static async enterForestWithHeldMap(context)
    {
        let {page, gameConfig, longRun} = context;
        await Login.loginRootPlayer(page, gameConfig, longRun);
        let pageErrors = [];
        page.on('pageerror', pageError => pageErrors.push(pageError.message));
        let loadGate = {isHeld: true, isRequested: false};
        await page.route('**/'+Login.FOREST_ROOM_NAME+'.json', async (route) => {
            loadGate.isRequested = true;
            await expect.poll(() => loadGate.isHeld, {timeout: TimeConstants.ROOM_TRANSITION}).toBe(false);
            await route.continue();
        });
        let placed = await RoomObjectsApi.placePlayerOnChangePoint(page, gameConfig, Login.TOWN_ROOM_NAME, Login.FOREST_ROOM_NAME);
        expect(placed.position, 'The player is placed on the change point to the forest: '+placed.error).toBeTruthy();
        await Navigation.waitForRoom(page, Login.FOREST_ROOM_NAME, TimeConstants.ROOM_TRANSITION);
        await expect.poll(() => loadGate.isRequested, {message: 'The forest map load is held', timeout: TimeConstants.SCENE_LOAD}).toBe(true);
        return {pageErrors, loadGate};
    }

    static async runMoveWhileSceneLoadsTest(context, isRelocation, isOtherServer)
    {
        let {page, gameConfig} = context;
        let destinationConfig = isOtherServer ? await CrossServerHouseAssignment.assignHouseToSecondServer(context) : gameConfig;
        let destination = isOtherServer ? CrossServerHouseAssignment.SECOND_HOUSE : Login.TOWN_ROOM_NAME;
        let {pageErrors, loadGate} = await TestSceneLoadReconnect.enterForestWithHeldMap(context);
        let moved = isRelocation
            ? await RoomObjectsApi.relocatePlayer(page, gameConfig, Login.FOREST_ROOM_NAME, destination)
            : await RoomObjectsApi.placePlayerOnChangePoint(page, gameConfig, Login.FOREST_ROOM_NAME, destination);
        expect(moved.relocated || moved.position, 'The server moves the player to '+destination+' while its forest scene loads: '+moved.error)
            .toBeTruthy();
        await Navigation.waitForRoom(page, destination, TimeConstants.ROOM_TRANSITION);
        loadGate.isHeld = false;
        await expect.poll(
            async () => (await GameplayE2eStateApi.fetchPlayer(destinationConfig, destination, gameConfig.e2ePlayerName)).scene,
            {message: 'The server of '+destination+' gets the join of the client moved while its forest scene loaded', timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(destination);
        expect(pageErrors, 'The reconnect during the scene load throws no page error').toEqual([]);
    }

    static async runTargetClearWhileSceneLoadsTest(context)
    {
        let {page} = context;
        let {pageErrors, loadGate} = await TestSceneLoadReconnect.enterForestWithHeldMap(context);
        await page.keyboard.press('Escape');
        expect(
            await page.evaluate(() => window.reldens.gameEngine.clearTarget()),
            'A target clear (the ESC key or a dialog with hideOnDialog) while the scene loads clears nothing'
        ).toBe(false);
        loadGate.isHeld = false;
        await page.waitForFunction(
            () => Boolean(window.reldens.activeRoomEvents.getActiveScene()?.player?.players?.[window.reldens.activeRoomEvents.room?.sessionId]),
            null,
            {timeout: TimeConstants.SCENE_LOAD}
        );
        expect(pageErrors, 'The target clears during the scene load throw no page error').toEqual([]);
    }

    static async runFailedReconnectStartTest(context)
    {
        let {page, gameConfig, longRun} = context;
        await Login.loginRootPlayer(page, gameConfig, longRun);
        await page.evaluate(() => window.reldens.events.on(
            'reldens.beforeReconnectGameClient',
            () => Promise.reject(new TypeError('E2e reconnect start failure.'))
        ));
        let placed = await RoomObjectsApi.placePlayerOnChangePoint(page, gameConfig, Login.TOWN_ROOM_NAME, Login.FOREST_ROOM_NAME);
        expect(placed.position, 'The player is placed on the change point to the forest: '+placed.error).toBeTruthy();
        await expect(page.locator(Selectors.reloadModal.message), 'A reconnect whose start fails shows the reconnect error to reload')
            .toHaveText(GameTranslations.game.errors.reconnectClient, {timeout: TimeConstants.ROOM_TRANSITION});
    }

    static run()
    {
        test.describe('Scene Load Reconnect', () => {
            test('a server move while the next scene loads joins the next room and throws no page error', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestSceneLoadReconnect.runMoveWhileSceneLoadsTest({page, secondPage, gameConfig, e2eGroup, longRun}, false, false);
            });
            test('a relocation while the next scene loads joins the destination room and throws no page error', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestSceneLoadReconnect.runMoveWhileSceneLoadsTest({page, secondPage, gameConfig, e2eGroup, longRun}, true, false);
            });
            test('a relocation to a room of server-2 while the next scene loads joins server-2 and throws no page error', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestSceneLoadReconnect.runMoveWhileSceneLoadsTest({page, secondPage, gameConfig, e2eGroup, longRun}, true, true);
            });
            test('a target clear while the next scene loads clears nothing and throws no page error', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestSceneLoadReconnect.runTargetClearWhileSceneLoadsTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a reconnect whose start fails shows the reconnect error modal instead of staying in the old scene', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestSceneLoadReconnect.runFailedReconnectStartTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
        });
    }

}

TestSceneLoadReconnect.run();
