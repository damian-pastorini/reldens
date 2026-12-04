/**
 *
 * Reldens - Test Movement Return Points
 *
 * Tests the arrival of every room change through the change points of the sample rooms (exclusive group, the rooms,
 * change points and return points read from the stored rows by ChangePointsSteps, the player placed on each change point
 * tile body): every change point tile of both ways between two rooms leads to the next room and saves the player on
 * the next room return point of the previous room (or on the one without a previous room), for the town and the forest,
 * the town and its houses, the forest levels one to six, the first house floors, the second house gravity room and the
 * bots forest house. The bots forest is entered by its stored state, set before the login. With the town stats save
 * delayed, a player that walks from the town into the first house and straight back keeps the town stored after the
 * late leave of the town ends. A player walking into the second house while another player stands on its entry
 * (ISSUE #557) lands on the nearest free tile, one to WorldConst.ARRIVAL_FREE_TILE_RADIUS tiles away, and stays in the
 * house there (it is never pushed onto the house exit), also when the house is on server-2 (a server change arrival);
 * a login whose saved town position is the one another player stands on lands on a free tile next to it; an enemy
 * standing on the forest return point with its collision response off (like a respawning enemy) never moves the
 * player arriving there, it keeps the exact return point;
 * the tours above, with nobody on the return points, keep the
 * exact return point.
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { ChangePointsSteps } = require('./helpers/change-points-steps');
const { GameplayE2eStateApi } = require('./helpers/gameplay-e2e-state-api');
const { E2eSeedAndRestoreApi } = require('./helpers/e2e-seed-and-restore-api');
const { RoomObjectsApi } = require('./helpers/room-objects-api');
const { TeamSteps } = require('./helpers/team-steps');
const { CrossServerHouseAssignment } = require('./helpers/cross-server-house-assignment');
const { Navigation } = require('./helpers/navigation');
const { Login } = require('./helpers/login');
const { TimeConstants } = require('./helpers/time-constants');
const { WorldConst } = require('../../lib/world/constants');
const { ObjectsConst } = require('../../lib/objects/constants');
const { RoomMovementApi } = require('./helpers/room-movement-api');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestMovementReturnPoints
{

    static FIRST_HOUSE = 'reldens-house-1';
    static FIRST_HOUSE_FLOOR = 'reldens-house-1-2d-floor';
    static SECOND_HOUSE = 'reldens-house-2';
    static GRAVITY_ROOM = 'reldens-gravity';
    static BOTS_FOREST = 'reldens-bots-forest';
    static BOTS_HOUSE = 'reldens-bots-forest-house-01-n0';
    static LATE_SAVE_MS = 2000;
    static HELPER_AWAY_TILES = 6;

    static async runTour(context, buildChanges)
    {
        let topology = await ChangePointsSteps.loadTopology(context.gameConfig);
        let changes = buildChanges(topology);
        test.setTimeout(TimeConstants.GAME_START + changes.length * TimeConstants.ROOM_TRANSITION * 2);
        await Login.loginRootPlayer(context.page, context.gameConfig, context.longRun);
        await ChangePointsSteps.runChanges(context, {page: context.page, playerName: context.gameConfig.e2ePlayerName}, topology, changes);
    }

    static buildHousesChanges(topology)
    {
        return Object.keys(topology.roomsIds).filter(
            roomName => Login.FOREST_ROOM_NAME !== roomName
                && 0 < ChangePointsSteps.fetchTiles(topology, Login.TOWN_ROOM_NAME, roomName).length
        ).flatMap(houseName => ChangePointsSteps.buildRoundTrips(topology, Login.TOWN_ROOM_NAME, houseName));
    }

    static buildForestLevelsChanges(topology, firstLevelIndex, lastLevelIndex)
    {
        let levels = Login.FOREST_LEVELS;
        let roundTrips = [];
        for(let levelIndex = firstLevelIndex; levelIndex < lastLevelIndex; levelIndex++){
            roundTrips.push(...ChangePointsSteps.buildRoundTrips(topology, levels[levelIndex], levels[levelIndex + 1]));
            roundTrips.push(...ChangePointsSteps.buildWalk(topology, [levels[levelIndex], levels[levelIndex + 1]]));
        }
        return [
            ...ChangePointsSteps.buildWalk(topology, [Login.TOWN_ROOM_NAME, ...levels.slice(0, firstLevelIndex + 1)]),
            ...roundTrips
        ];
    }

    static buildFloorsAndGravityChanges(topology)
    {
        return [
            ...ChangePointsSteps.buildWalk(topology, [Login.TOWN_ROOM_NAME, TestMovementReturnPoints.FIRST_HOUSE]),
            ...ChangePointsSteps.buildRoundTrips(
                topology,
                TestMovementReturnPoints.FIRST_HOUSE,
                TestMovementReturnPoints.FIRST_HOUSE_FLOOR
            ),
            ...ChangePointsSteps.buildWalk(
                topology,
                [TestMovementReturnPoints.FIRST_HOUSE, Login.TOWN_ROOM_NAME, TestMovementReturnPoints.SECOND_HOUSE]
            ),
            ...ChangePointsSteps.buildRoundTrips(
                topology,
                TestMovementReturnPoints.SECOND_HOUSE,
                TestMovementReturnPoints.GRAVITY_ROOM
            )
        ];
    }

    static async runLateLeaveSaveTest(context)
    {
        let topology = await ChangePointsSteps.loadTopology(context.gameConfig);
        let [toHouse, backToTown] = ChangePointsSteps.buildRoundTrips(
            topology,
            Login.TOWN_ROOM_NAME,
            TestMovementReturnPoints.FIRST_HOUSE
        );
        test.setTimeout(TimeConstants.GAME_START + 4 * TimeConstants.ROOM_TRANSITION + TestMovementReturnPoints.LATE_SAVE_MS);
        await Login.loginRootPlayer(context.page, context.gameConfig, context.longRun);
        let delayed = await GameplayE2eStateApi.delayRoomMethod(
            context.gameConfig,
            context.e2eGroup,
            Login.TOWN_ROOM_NAME,
            'savePlayerStats',
            TestMovementReturnPoints.LATE_SAVE_MS
        );
        expect(delayed.methodKey, 'The town stats save must be delayed: '+delayed.error).toBe('savePlayerStats');
        let player = {page: context.page, playerName: context.gameConfig.e2ePlayerName};
        await ChangePointsSteps.enterNextRoom(context, player, toHouse);
        await ChangePointsSteps.enterNextRoom(context, player, backToTown);
        await context.page.waitForTimeout(TestMovementReturnPoints.LATE_SAVE_MS + TimeConstants.ACTION);
        expect(
            ChangePointsSteps.mapPosition(await E2eSeedAndRestoreApi.fetchPlayerState(context.gameConfig, player.playerName)),
            'The late leave save of the town never stores the house over the town the player walked back to'
        ).toEqual(ChangePointsSteps.fetchArrival(topology, Login.TOWN_ROOM_NAME, TestMovementReturnPoints.FIRST_HOUSE));
    }

    static async walkIntoSecondHouse(gameConfig, houseConfig, player, isRelocation)
    {
        let houseName = TestMovementReturnPoints.SECOND_HOUSE;
        let moved = isRelocation
            ? await RoomObjectsApi.relocatePlayer(player.page, gameConfig, Login.TOWN_ROOM_NAME, houseName)
            : await RoomObjectsApi.placePlayerOnChangePoint(player.page, gameConfig, Login.TOWN_ROOM_NAME, houseName);
        expect(Boolean(moved.relocated || moved.position), player.playerName+' is moved from the town to the house: '+moved.error).toBe(true);
        await Navigation.waitForRoom(player.page, houseName, TimeConstants.ROOM_TRANSITION);
        await player.page.waitForFunction(
            () => Boolean(window.reldens.activeRoomEvents.getActiveScene()?.player?.players?.[window.reldens.activeRoomEvents.room?.sessionId]),
            null,
            {timeout: TimeConstants.SCENE_LOAD}
        );
        return await GameplayE2eStateApi.fetchPlayer(houseConfig, houseName, player.playerName);
    }

    static async runOccupiedHouseEntryTest(context, isOtherServer, isRelocation)
    {
        let {gameConfig} = context;
        let houseName = TestMovementReturnPoints.SECOND_HOUSE;
        let houseConfig = isOtherServer ? await CrossServerHouseAssignment.assignHouseToSecondServer(context) : gameConfig;
        let [standing, arriving] = await TeamSteps.enterPlayers(context, 2);
        let standingState = await TestMovementReturnPoints.walkIntoSecondHouse(gameConfig, houseConfig, standing, isRelocation);
        let arrivingState = await TestMovementReturnPoints.walkIntoSecondHouse(gameConfig, houseConfig, arriving, isRelocation);
        TestMovementReturnPoints.expectFreeTileNear(
            standingState,
            arrivingState,
            'The arriving player lands on a free tile next to the player standing on the entry'
        );
        await arriving.page.waitForTimeout(TeamSteps.SETTLE_MS);
        expect(
            await TestMovementReturnPoints.fetchSettledArrival(houseConfig, houseName, arriving),
            'The arriving player is never pushed onto the house exit, it stays in the house on its free tile'
        ).toEqual({roomName: houseName, scene: houseName, x: arrivingState.x, y: arrivingState.y});
    }

    static async runOccupiedSavedPositionLoginTest(context)
    {
        let {page, secondPage, gameConfig, e2eGroup, longRun} = context;
        await Login.loginRootPlayer(page, gameConfig, longRun);
        let standingState = await GameplayE2eStateApi.fetchPlayer(gameConfig, Login.TOWN_ROOM_NAME, gameConfig.e2ePlayerName);
        await E2eSeedAndRestoreApi.updateWithPreserve(gameConfig, e2eGroup, 'playersState', {
            player_id: await E2eSeedAndRestoreApi.fetchRowId(gameConfig, 'players', {name: gameConfig.e2ePlayerName2})
        }, {
            room_id: await E2eSeedAndRestoreApi.fetchRowId(gameConfig, 'rooms', {name: Login.TOWN_ROOM_NAME}),
            x: standingState.x,
            y: standingState.y,
            dir: standingState.dir
        });
        await Login.loginRootPlayer(secondPage, gameConfig, longRun, '2');
        TestMovementReturnPoints.expectFreeTileNear(
            standingState,
            await GameplayE2eStateApi.fetchPlayer(gameConfig, Login.TOWN_ROOM_NAME, gameConfig.e2ePlayerName2),
            'A login saved on the position another player stands on lands on a free tile'
        );
    }

    static async runEnemyOnArrivalTest(context, isCollisionOff)
    {
        let {gameConfig, e2eGroup} = context;
        let arrival = ChangePointsSteps.fetchArrival(await ChangePointsSteps.loadTopology(gameConfig), Login.FOREST_ROOM_NAME, Login.TOWN_ROOM_NAME);
        let [arriving, helper] = await TeamSteps.enterPlayers(context, 2);
        await TeamSteps.changeScene(context, helper, Login.TOWN_ROOM_NAME, Login.FOREST_ROOM_NAME);
        let awayPosition = {x: arrival.x + TestMovementReturnPoints.HELPER_AWAY_TILES * Navigation.TILE_SIZE, y: arrival.y};
        await RoomMovementApi.placePlayer(gameConfig, Login.FOREST_ROOM_NAME, helper.playerName, awayPosition);
        let enemy = (await RoomObjectsApi.fetchRoomObjects(gameConfig, Login.FOREST_ROOM_NAME)).find(
            roomObject => ObjectsConst.TYPE_ENEMY === roomObject.type && !roomObject.isAggressive
        );
        expect(enemy, 'The forest has a not aggressive enemy').toBeTruthy();
        await RoomMovementApi.switchRandomMovement(gameConfig, Login.FOREST_ROOM_NAME, enemy.key, false);
        let arrivalTile = [Math.floor(arrival.x / Navigation.TILE_SIZE), Math.floor(arrival.y / Navigation.TILE_SIZE)];
        expect(await RoomMovementApi.placeObject(gameConfig, Login.FOREST_ROOM_NAME, enemy.key, arrivalTile), 'The enemy stands on the return point')
            .toBeTruthy();
        let changed = await GameplayE2eStateApi.changeBodyProperty(gameConfig, e2eGroup, Login.FOREST_ROOM_NAME, enemy.key, 'collisionResponse', !isCollisionOff);
        expect(changed.value, 'The enemy body collision response is set: '+changed.error).toBe(!isCollisionOff);
        await TeamSteps.changeScene(context, arriving, Login.TOWN_ROOM_NAME, Login.FOREST_ROOM_NAME);
        let arrivingState = await GameplayE2eStateApi.fetchPlayer(gameConfig, Login.FOREST_ROOM_NAME, arriving.playerName);
        if(isCollisionOff){
            expect([arrivingState.x, arrivingState.y], 'An enemy with collision response off on the return point never moves the arriving player')
                .toEqual([arrival.x, arrival.y]);
            return;
        }
        TestMovementReturnPoints.expectFreeTileNear(arrival, arrivingState, 'An enemy that collides on the return point moves the arriving player');
    }

    static expectFreeTileNear(standingState, arrivingState, message)
    {
        let tilesAway = Math.max(
            Math.round(Math.abs(standingState.x - arrivingState.x) / Navigation.TILE_SIZE),
            Math.round(Math.abs(standingState.y - arrivingState.y) / Navigation.TILE_SIZE)
        );
        expect(0 < tilesAway && WorldConst.ARRIVAL_FREE_TILE_RADIUS >= tilesAway, message+', '+tilesAway+' tiles away').toBe(true);
    }

    static async fetchSettledArrival(houseConfig, houseName, player)
    {
        let {scene, x, y} = await GameplayE2eStateApi.fetchPlayer(houseConfig, houseName, player.playerName);
        return {roomName: await Navigation.getCurrentRoomName(player.page), scene, x, y};
    }

    static async runBotsForestTest(context)
    {
        await ChangePointsSteps.storeRoomArrival(
            context,
            await ChangePointsSteps.loadTopology(context.gameConfig),
            TestMovementReturnPoints.BOTS_FOREST
        );
        await TestMovementReturnPoints.runTour(
            context,
            (loadedTopology) => ChangePointsSteps.buildRoundTrips(
                loadedTopology,
                TestMovementReturnPoints.BOTS_FOREST,
                TestMovementReturnPoints.BOTS_HOUSE
            )
        );
    }

    static run()
    {
        test.describe('Movement Return Points', () => {
            test('every town and forest change point tile arrives on the return point of the previous room', async ({ page, gameConfig, e2eGroup, longRun }) => {
                await TestMovementReturnPoints.runTour(
                    {page, gameConfig, e2eGroup, longRun},
                    (topology) => ChangePointsSteps.buildRoundTrips(topology, Login.TOWN_ROOM_NAME, Login.FOREST_ROOM_NAME)
                );
            });
            test('every town and houses change point tile arrives on the return point of the previous room', async ({ page, gameConfig, e2eGroup, longRun }) => {
                await TestMovementReturnPoints.runTour({page, gameConfig, e2eGroup, longRun}, TestMovementReturnPoints.buildHousesChanges);
            });
            test('every change point tile of the forest levels one to three arrives on the return point of the previous room', async ({ page, gameConfig, e2eGroup, longRun }) => {
                await TestMovementReturnPoints.runTour(
                    {page, gameConfig, e2eGroup, longRun},
                    (topology) => TestMovementReturnPoints.buildForestLevelsChanges(topology, 0, 2)
                );
            });
            test('every change point tile of the forest levels three to six arrives on the return point of the previous room', async ({ page, gameConfig, e2eGroup, longRun }) => {
                await TestMovementReturnPoints.runTour(
                    {page, gameConfig, e2eGroup, longRun},
                    (topology) => TestMovementReturnPoints.buildForestLevelsChanges(topology, 2, 5)
                );
            });
            test('every house floor and gravity room change point tile arrives on the return point of the previous room', async ({ page, gameConfig, e2eGroup, longRun }) => {
                await TestMovementReturnPoints.runTour({page, gameConfig, e2eGroup, longRun}, TestMovementReturnPoints.buildFloorsAndGravityChanges);
            });
            test('walking straight back from a house keeps the town stored while the town leave save is late', async ({ page, gameConfig, e2eGroup, longRun }) => {
                await TestMovementReturnPoints.runLateLeaveSaveTest({page, gameConfig, e2eGroup, longRun});
            });
            test('every bots forest and bots house change point tile arrives on the return point of the previous room', async ({ page, gameConfig, e2eGroup, longRun }) => {
                await TestMovementReturnPoints.runBotsForestTest({page, gameConfig, e2eGroup, longRun});
            });
            test('a player entering a house whose entry another player stands on lands on a free tile and stays in the house', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestMovementReturnPoints.runOccupiedHouseEntryTest({page, secondPage, gameConfig, e2eGroup, longRun}, false, false);
            });
            test('a player relocated into a house whose return point another player stands on lands on a free tile', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestMovementReturnPoints.runOccupiedHouseEntryTest({page, secondPage, gameConfig, e2eGroup, longRun}, false, true);
            });
            test('an enemy with collision response off on the return point never moves the arriving player', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestMovementReturnPoints.runEnemyOnArrivalTest({page, secondPage, gameConfig, e2eGroup, longRun}, true);
            });
            test('an enemy that collides on the return point moves the arriving player to a free tile', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestMovementReturnPoints.runEnemyOnArrivalTest({page, secondPage, gameConfig, e2eGroup, longRun}, false);
            });
            test('a login saved on the position another player stands on lands on a free tile', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestMovementReturnPoints.runOccupiedSavedPositionLoginTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a player moving to server-2 into a house whose entry another player stands on lands on a free tile there', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestMovementReturnPoints.runOccupiedHouseEntryTest({page, secondPage, gameConfig, e2eGroup, longRun}, true, false);
            });
        });
    }

}

TestMovementReturnPoints.run();
