/**
 *
 * Reldens - Test Client Prediction
 *
 * Tests the experimental client prediction feature (exclusive group, ClientPredictionSteps adds the prediction feature
 * to the features sent to the client and turns client/general/engine/experimentalClientPrediction on, both restored by
 * the group reset): the prediction plugin creates the prediction world and the player prediction body on the first
 * scene and again on the scene entered through a change point, and the world of the left scene is cleared; each join
 * (recorded by ClientEventsRecorder from before the login) emits reldens.playersQueueBefore,
 * reldens.createCurrentPlayer and its room events set once each, the login join on reldens.createdRoomsEventsInstance
 * and the change point join on reldens.createdSceneChangeRoomsEventsInstance (ISSUES #590, #591 and #593), with the
 * active room events of the joined room already set, and the created current player starts from its
 * server position (positionFromServer, set on reldens.createCurrentPlayer by the prediction plugin); with two clients,
 * a server placement of the player is followed by the other client right away while the own client keeps its predicted
 * position (read once its stored server position is the placed one) until the stop moves it to the server position.
 * The joins to a scene the client already loaded and the scene prediction off are in
 * test-client-prediction-joins.spec.js.
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { ChangePointsSteps } = require('./helpers/change-points-steps');
const { ClientEventsRecorder } = require('./helpers/client-events-recorder');
const { ClientPredictionSteps } = require('./helpers/client-prediction-steps');
const { MovementScenario } = require('./helpers/movement-scenario');
const { RoomMovementApi } = require('./helpers/room-movement-api');
const { SceneSpritesRecorder } = require('./helpers/scene-sprites-recorder');
const { WalkableTileLocator } = require('./helpers/walkable-tile-locator');
const { Login } = require('./helpers/login');
const { TimeConstants } = require('./helpers/time-constants');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestClientPrediction
{

    static FIRST_HOUSE = 'reldens-house-1';
    static OBSERVER_SUFFIX = '2';
    static WALK_DISTANCES = [3, 2];

    static async fetchShownPosition(page, sessionId)
    {
        return await page.evaluate((sprite) => [window.reldens.getCurrentPlayer()].map(
            playerEngine => [Math.round(sprite.x + playerEngine.leftOff), Math.round(sprite.y + playerEngine.topOff)]
        ).pop(), await SceneSpritesRecorder.fetchPlayerSprite(page, sessionId));
    }

    static async runSceneWorldsTest(context)
    {
        let page = context.page;
        let gameConfig = context.gameConfig;
        await ClientPredictionSteps.enablePrediction(context, true);
        let browserErrors = ClientPredictionSteps.recordBrowserErrors(page);
        await ClientEventsRecorder.startBeforeLogin(page, ClientPredictionSteps.JOIN_EVENTS);
        await Login.loginRootPlayer(page, gameConfig, context.longRun);
        await ClientPredictionSteps.expectPrediction(
            page,
            Login.TOWN_ROOM_NAME,
            'The town scene has its prediction world',
            browserErrors
        );
        let townJoin = await ClientPredictionSteps.fetchJoin(page, false);
        await ClientPredictionSteps.expectJoinEvents(
            page,
            [townJoin],
            'The first join queues the players, creates the current player started from the server position and sets'
                +' the room events once each (ISSUES #590, #591 and #593)'
        );
        await page.evaluate(() => {
            window.e2ePredictionLeftScene = window.reldens.getActiveScene();
        });
        let topology = await ChangePointsSteps.loadTopology(gameConfig);
        await ChangePointsSteps.enterNextRoom(
            context,
            {page, playerName: gameConfig.e2ePlayerName},
            [...ChangePointsSteps.buildWalk(topology, [Login.TOWN_ROOM_NAME, TestClientPrediction.FIRST_HOUSE])].shift()
        );
        await ClientPredictionSteps.expectPrediction(
            page,
            TestClientPrediction.FIRST_HOUSE,
            'The scene entered through the change point has its own prediction world',
            browserErrors
        );
        await ClientPredictionSteps.expectJoinEvents(
            page,
            [townJoin, await ClientPredictionSteps.fetchJoin(page, Login.TOWN_ROOM_NAME)],
            'The scene change queues the players, creates the current player started from the server position and sets'
                +' the room events once more each (ISSUES #590, #591 and #593)'
        );
        expect(
            await page.evaluate(() => window.e2ePredictionLeftScene.worldPrediction),
            'The prediction world of the left town scene is cleared'
        ).toBe(false);
    }

    static async runTwoClientsTest(context)
    {
        let page = context.page;
        let secondPage = context.secondPage;
        let gameConfig = context.gameConfig;
        let playerName = gameConfig.e2ePlayerName;
        await ClientPredictionSteps.enablePrediction(context, true);
        let browserErrors = ClientPredictionSteps.recordBrowserErrors(page);
        await Login.loginRootPlayer(page, gameConfig, context.longRun);
        await MovementScenario.pauseMovingObjects(gameConfig, Login.TOWN_ROOM_NAME);
        await ClientPredictionSteps.expectPrediction(
            page,
            Login.TOWN_ROOM_NAME,
            'The player client predicts its movement',
            browserErrors
        );
        let sessionId = await page.evaluate(() => window.reldens.activeRoomEvents.room.sessionId);
        await Login.loginRootPlayer(secondPage, gameConfig, context.longRun, TestClientPrediction.OBSERVER_SUFFIX);
        await SceneSpritesRecorder.waitForShownPlayer(secondPage, sessionId, TimeConstants.SERVER_RESPONSE);
        let joined = await RoomMovementApi.fetchPlayer(gameConfig, Login.TOWN_ROOM_NAME, playerName);
        let walkTile = await RoomMovementApi.fetchClearLineTile(
            gameConfig,
            Login.TOWN_ROOM_NAME,
            playerName,
            TestClientPrediction.WALK_DISTANCES
        );
        expect(walkTile, 'A clear line of tiles must start on the player').toBeTruthy();
        let predictedPosition = await TestClientPrediction.fetchShownPosition(page, sessionId);
        let placement = await RoomMovementApi.placePlayer(
            gameConfig,
            Login.TOWN_ROOM_NAME,
            playerName,
            WalkableTileLocator.worldPoint(walkTile)
        );
        expect(placement.position, 'The player is placed on the server: '+placement.error).toBeTruthy();
        let placed = await RoomMovementApi.fetchPlayer(gameConfig, Login.TOWN_ROOM_NAME, playerName);
        let serverPosition = [placed.x, placed.y];
        expect(serverPosition, 'The server moved the player away from its join position')
            .not.toEqual([joined.x, joined.y]);
        await expect.poll(
            async () => TestClientPrediction.fetchShownPosition(secondPage, sessionId),
            {message: 'The other client follows the server state', timeout: TimeConstants.SERVER_RESPONSE}
        ).toEqual(serverPosition);
        await expect.poll(
            async () => await page.evaluate(() => [window.reldens.getCurrentPlayer().positionFromServer.state].map(
                state => [state.x, state.y]
            ).pop()),
            {message: 'The own client stores the server position', timeout: TimeConstants.SERVER_RESPONSE}
        ).toEqual(serverPosition);
        expect(
            await TestClientPrediction.fetchShownPosition(page, sessionId),
            'The own client keeps the predicted position'
        ).toEqual(predictedPosition);
        await page.evaluate(() => window.reldens.getActiveScene().player.stop());
        await expect.poll(
            async () => TestClientPrediction.fetchShownPosition(page, sessionId),
            {message: 'The stop moves the own client to the server position', timeout: TimeConstants.SERVER_RESPONSE}
        ).toEqual(serverPosition);
        expect(
            await page.evaluate(() => [window.reldens.getCurrentPlayer().predictionBody.position].map(
                position => [Math.round(position[0]), Math.round(position[1])]
            ).pop()),
            'The prediction body is moved to the server position'
        ).toEqual(serverPosition);
    }

    static run()
    {
        test.describe('Client Prediction', () => {
            test('the prediction world is created on the first scene and on the next one, the left one cleared', async ({ page, gameConfig, e2eGroup, longRun }) => {
                await TestClientPrediction.runSceneWorldsTest({page, gameConfig, e2eGroup, longRun});
            });
            test('with two clients the other one follows the server state and the own one its prediction until the stop', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestClientPrediction.runTwoClientsTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
        });
    }

}

TestClientPrediction.run();
