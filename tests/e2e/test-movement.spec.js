/**
 *
 * Reldens - Test Movement
 *
 * Tests the arrow walks (each one from the room return point moves the player on its axis and sign, read from the
 * server once the player stands still), the click to move (to a tile of a clear line from the player read from the
 * server, the player standing still on it), the room transition (the player placed on the town return point below the
 * house 1 door walks up into the house), minimap, return-point on death (the death position read
 * once the server holds the player dead, every enemy switched off after it so nothing pushes the revived body) and the scene selected on
 * login (the player starts on the default return point of the selected room, on the server and on its sprite). After
 * the login the moving NPCs and traders of the room are stopped and placed back on their spawn tiles, so every walk
 * starts from the same room layout.
 *
 */

const { sc } = require('@reldens/utils');
const { BaseE2eTest } = require('./base-e2e-test');
const { Login } = require('./helpers/login');
const { Phaser } = require('./helpers/phaser');
const { Navigation } = require('./helpers/navigation');
const { MovementScenario } = require('./helpers/movement-scenario');
const { TestCombatDeath } = require('./helpers/test-combat-death');
const { GameplayE2eStateApi } = require('./helpers/gameplay-e2e-state-api');
const { RoomObjectsApi } = require('./helpers/room-objects-api');
const { RoomMovementApi } = require('./helpers/room-movement-api');
const { ChangePointsSteps } = require('./helpers/change-points-steps');
const { TimeConstants } = require('./helpers/time-constants');
const { Selectors } = require('./selectors');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestMovement
{
    static DOOR_HOUSE_ROOM = 'reldens-new-age-town-house-01';
    static ARROW_WALKS = [
        {key: 'ArrowRight', axis: 'x', sign: 1},
        {key: 'ArrowLeft', axis: 'x', sign: -1},
        {key: 'ArrowDown', axis: 'y', sign: 1},
        {key: 'ArrowUp', axis: 'y', sign: -1}
    ];
    static ARROW_WALK_MS = 800;
    static NEAR_DEATH_DISTANCE = 64;
    static CLEAR_LINE_DISTANCES = [3, 2, 1];
    static CLICK_TILES = [4, 3, 2];

    static async loginAndPrepare(page, gameConfig, longRun, scene = null)
    {
        let username = gameConfig.e2eUsername || 'root';
        let password = gameConfig.e2ePassword || 'root';
        let playerName = gameConfig.e2ePlayerName || 'ImRoot';
        page.on('dialog', dialog => dialog.dismiss());
        await Login.loginAndStartGame(page, username, password, playerName, longRun, false, scene);
        await Phaser.waitForPlayerInRoomState(page, TimeConstants.forLongRun(TimeConstants.SCENE_LOAD, longRun));
        await MovementScenario.pauseMovingObjects(gameConfig, await Navigation.getCurrentRoomName(page));
        await Navigation.focusGame(page);
    }

    static async fetchObjectsNear(gameConfig, roomName, position)
    {
        return (await RoomObjectsApi.fetchRoomObjects(gameConfig, roomName)).filter(
            (roomObject) => TestMovement.NEAR_DEATH_DISTANCE >= Math.hypot(roomObject.x - position.x, roomObject.y - position.y)
        );
    }

    static async moveObjectsAwayFromDeath(gameConfig, roomName, dead)
    {
        let nearObjects = await TestMovement.fetchObjectsNear(gameConfig, roomName, dead);
        for(let roomObject of nearObjects){
            await RoomMovementApi.placeObject(gameConfig, roomName, roomObject.key, [roomObject.originalCol, roomObject.originalRow]);
        }
        return nearObjects.map((roomObject) => [roomObject.bodyKey, roomObject.inState, roomObject.x, roomObject.y]);
    }

    static async collectReviveTrail(gameConfig, roomName)
    {
        let previous = false;
        let revive = await RoomMovementApi.collectTrail(
            async () => GameplayE2eStateApi.fetchPlayer(gameConfig, roomName, gameConfig.e2ePlayerName),
            (snapshot) => {
                let isSettled = Boolean(previous) && previous.bodyInWorld && snapshot.bodyInWorld
                    && previous.x === snapshot.x && previous.y === snapshot.y;
                previous = snapshot;
                return isSettled;
            },
            TimeConstants.PLAYER_REVIVE
        );
        let reviveTrail = RoomMovementApi.dropRepeatedSteps(
            revive.trail.map((snapshot) => [snapshot.inState, snapshot.bodyInWorld, snapshot.x, snapshot.y])
        );
        expect(revive.done, 'The revived body settles in the world: '+sc.toJsonString(reviveTrail)).toBe(true);
        return reviveTrail;
    }

    static async runReturnPointTest(page, screenshots, gameConfig, longRun)
    {
        let returnRoom = gameConfig.e2eReturnRoom || '';
        let enemyKey = gameConfig.e2eEnemyKey || '';
        expect(returnRoom, 'e2eReturnRoom not configured for return point test').toBeTruthy();
        page.on('dialog', dialog => dialog.dismiss());
        let forestData = await Login.loginAndEnterForest(page, gameConfig, longRun);
        let pauseMs = forestData.pauseMs;
        let sceneTimeout = forestData.sceneTimeout;
        await Phaser.waitForPlayerInRoomState(page, sceneTimeout);
        await Navigation.focusGame(page);
        await screenshots.capture(page, 'in-forest-before-death');
        await (enemyKey
            ? Phaser.waitForObjectByAssetKey(page, enemyKey, sceneTimeout)
            : Phaser.waitForObjectByType(page, 'enemy', sceneTimeout));
        test.setTimeout(
            TimeConstants.forLongRun(TimeConstants.GAME_START + TimeConstants.NAVIGATION, longRun)
            + TimeConstants.ENEMY_KILL
            + TimeConstants.PLAYER_REVIVE
        );
        let clearLine = await RoomObjectsApi.placePlayerOnLineStart(
            page,
            gameConfig,
            Login.FOREST_ROOM_NAME,
            sceneTimeout,
            TestMovement.CLEAR_LINE_DISTANCES
        );
        expect(clearLine.reached, 'The player dies on a clear tile, away from the walls: '+clearLine.error).toBe(true);
        await TestCombatDeath.killPlayerWithEnemyAttack(page, gameConfig, enemyKey, TimeConstants.ENEMY_KILL);
        let dead = await TestCombatDeath.waitForServerDeath(gameConfig, Login.FOREST_ROOM_NAME, gameConfig.e2ePlayerName);
        await RoomObjectsApi.disableEnemies(gameConfig, Login.FOREST_ROOM_NAME);
        await screenshots.capture(page, 'player-died-in-forest');
        let objectsNearDeath = await TestMovement.moveObjectsAwayFromDeath(gameConfig, Login.FOREST_ROOM_NAME, dead);
        let reviveTrail = await TestMovement.collectReviveTrail(gameConfig, returnRoom);
        let objectsNearRevive = (await TestMovement.fetchObjectsNear(gameConfig, returnRoom, dead)).map(
            (roomObject) => [roomObject.bodyKey, roomObject.inState, roomObject.x, roomObject.y]
        );
        expect(
            await TestCombatDeath.waitForPlayerHpCondition(page, 'alive', TimeConstants.PLAYER_REVIVE),
            'The player revives'
        ).toBe(true);
        let revived = await GameplayE2eStateApi.fetchPlayer(gameConfig, returnRoom, gameConfig.e2ePlayerName);
        expect(
            [await Navigation.getCurrentRoomName(page), revived.scene, revived.x, revived.y],
            'The player revives in the configured return room on the position where it died (the server trail from the'
                +' death, inState, body in the world, x and y: '+sc.toJsonString(reviveTrail)+'; the objects near the'
                +' death position at the death and after the revive, body key, inState, x and y: '
                +sc.toJsonString([objectsNearDeath, objectsNearRevive])+')'
        ).toEqual([returnRoom, returnRoom, dead.x, dead.y]);
        await page.waitForTimeout(pauseMs);
        await screenshots.capture(page, 'player-at-return-point-after-death');
    }

    static async fetchMinimapState(page)
    {
        return page.evaluate(() => {
            let scene = window.reldens.getActiveScene();
            let minimap = scene.minimap;
            return {
                textureSize: [scene.textures.get(minimap.textureKey).width, scene.textures.get(minimap.textureKey).height],
                expectedTextureSize: [scene.map.width * minimap.pixelsPerTile, scene.map.height * minimap.pixelsPerTile],
                markerPosition: [minimap.playerMarker.x, minimap.playerMarker.y],
                expectedMarkerPosition: ['x', 'y'].map(
                    axis => minimap.mapOrigin[axis] + window.reldens.getCurrentPlayerAnimation()[axis] * minimap.mapScale
                ),
                cameraVisible: minimap.minimapCamera.visible
            };
        });
    }

    static async prepareWalk(page, gameConfig, longRun)
    {
        await TestMovement.loginAndPrepare(page, gameConfig, longRun);
        return MovementScenario.createWalkContext(
            gameConfig,
            await Navigation.getCurrentRoomName(page),
            gameConfig.e2ePlayerName,
            longRun
        );
    }

    static async walkFromReturnPoint(page, walkContext, arrowWalk)
    {
        await MovementScenario.placePlayerOnReturnPoint(page, walkContext);
        let start = await walkContext.fetchPlayer();
        await Navigation.walkInDirection(page, arrowWalk.key, TestMovement.ARROW_WALK_MS);
        let end = await walkContext.waitForStill();
        expect(
            Math.sign(end[arrowWalk.axis] - start[arrowWalk.axis]),
            'The '+arrowWalk.key+' walk from the return point moves the player on its axis and sign'
        ).toBe(arrowWalk.sign);
    }

    static async runClickToMoveTest(page, screenshots, gameConfig, longRun)
    {
        let walkContext = await TestMovement.prepareWalk(page, gameConfig, longRun);
        let before = await Phaser.getPlayerServerPosition(page);
        expect(before, 'Player position must be available before click-to-move').not.toBeNull();
        await screenshots.capture(page, 'before-click-to-move');
        await MovementScenario.walkClearLine(
            page,
            walkContext,
            walkContext.roomName,
            gameConfig.e2ePlayerName,
            TestMovement.CLICK_TILES
        );
        expect(await Phaser.getPlayerServerPosition(page), 'The click to a clear tile moves the player').not.toEqual(before);
        await screenshots.capture(page, 'after-click-to-move');
    }

    static async runSceneSelectionTest(page, screenshots, gameConfig, longRun)
    {
        let username = gameConfig.e2eUsername || 'root';
        let password = gameConfig.e2ePassword || 'root';
        let playerName = gameConfig.e2ePlayerName || 'ImRoot';
        await Login.loginAndStartGame(page, username, password, playerName, longRun, false, Login.FOREST_ROOM_NAME);
        await Navigation.waitForRoom(
            page,
            Login.FOREST_ROOM_NAME,
            TimeConstants.forLongRun(TimeConstants.ROOM_TRANSITION, longRun)
        );
        let currentRoom = await Navigation.getCurrentRoomName(page);
        expect(currentRoom, 'Player must start in the selected scene '+Login.FOREST_ROOM_NAME).toBe(Login.FOREST_ROOM_NAME);
        await ChangePointsSteps.expectOnDefaultReturnPoint({page, gameConfig}, Login.FOREST_ROOM_NAME);
        await screenshots.capture(page, 'started-in-selected-scene');
    }

    static run()
    {
        test.describe('Movement and World Navigation', () => {
            test('arrow key movement changes player position', async ({ page, screenshots, gameConfig, longRun }) => {
                let walkContext = await TestMovement.prepareWalk(page, gameConfig, longRun);
                await screenshots.capture(page, 'before-arrow-movement');
                await TestMovement.walkFromReturnPoint(page, walkContext, [...TestMovement.ARROW_WALKS].shift());
                await screenshots.capture(page, 'after-arrow-movement');
            });
            test('player can walk in all 4 directions', async ({ page, screenshots, gameConfig, longRun }) => {
                let walkContext = await TestMovement.prepareWalk(page, gameConfig, longRun);
                await screenshots.capture(page, 'initial-position');
                for(let arrowWalk of TestMovement.ARROW_WALKS){
                    await TestMovement.walkFromReturnPoint(page, walkContext, arrowWalk);
                    await page.waitForTimeout(TimeConstants.pauseMs(longRun));
                    await screenshots.capture(page, 'after-walk-'+arrowWalk.key.replace('Arrow', '').toLowerCase());
                }
            });
            test('player walks through transition tile and enters new room', async ({ page, screenshots, gameConfig, longRun }) => {
                let username = gameConfig.e2eUsername2 || 'root2';
                let password = gameConfig.e2ePassword2 || 'root';
                let playerName = gameConfig.e2ePlayerName2 || 'ImRoot2';
                page.on('dialog', dialog => dialog.dismiss());
                await Login.loginAndStartGame(page, username, password, playerName, longRun, false, Login.TOWN_ROOM_NAME);
                let roomTimeout = TimeConstants.forLongRun(TimeConstants.ROOM_TRANSITION, longRun);
                await Navigation.waitForRoom(page, Login.TOWN_ROOM_NAME, roomTimeout);
                await MovementScenario.pauseMovingObjects(gameConfig, Login.TOWN_ROOM_NAME);
                await screenshots.capture(page, 'in-town-before-transition');
                await ChangePointsSteps.walkUpIntoRoom(
                    {gameConfig, longRun},
                    {page, playerName},
                    await ChangePointsSteps.loadTopology(gameConfig),
                    Login.TOWN_ROOM_NAME,
                    TestMovement.DOOR_HOUSE_ROOM
                );
                await screenshots.capture(page, 'in-new-room-after-transition');
            });
            test('minimap panel opens when button is clicked', async ({ page, screenshots, gameConfig, longRun }) => {
                let username = gameConfig.e2eUsername || 'root';
                let password = gameConfig.e2ePassword || 'root';
                let playerName = gameConfig.e2ePlayerName || 'ImRoot';
                await Login.loginAndStartGame(page, username, password, playerName, longRun);
                let pauseMs = TimeConstants.pauseMs(longRun);
                let uiTimeout = TimeConstants.forLongRun(TimeConstants.UI_OPEN, longRun);
                await page.locator(Selectors.hud.minimapOpen).waitFor({ state: 'visible', timeout: uiTimeout });
                await page.click(Selectors.hud.minimapOpen);
                await page.waitForTimeout(pauseMs);
                await expect(page.locator(Selectors.hud.minimapUi)).not.toHaveClass(/hidden/, { timeout: uiTimeout });
                await page.waitForFunction(
                    () => true === window.reldens.getActiveScene().minimap?.minimapCamera?.visible,
                    null,
                    { timeout: TimeConstants.forLongRun(TimeConstants.SCENE_LOAD, longRun) }
                );
                let minimapState = await TestMovement.fetchMinimapState(page);
                expect(minimapState.textureSize).toEqual(minimapState.expectedTextureSize);
                expect(minimapState.markerPosition).toEqual(minimapState.expectedMarkerPosition);
                expect(minimapState.cameraVisible).toBe(true);
                await screenshots.capture(page, 'minimap-panel-open');
            });
            test('player returns to configured return point after death', async ({ page, screenshots, gameConfig, longRun }) => {
                await TestMovement.runReturnPointTest(page, screenshots, gameConfig, longRun);
            });
            test('player can select a scene at login and starts in that room', async ({ page, screenshots, gameConfig, longRun }) => {
                await TestMovement.runSceneSelectionTest(page, screenshots, gameConfig, longRun);
            });
            test('click-to-move changes player position', async ({ page, screenshots, gameConfig, longRun }) => {
                await TestMovement.runClickToMoveTest(page, screenshots, gameConfig, longRun);
            });
        });
    }
}

TestMovement.run();
