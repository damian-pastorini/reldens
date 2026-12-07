/**
 *
 * Reldens - Test Client Prediction Joins
 *
 * Tests the client joins with the experimental client prediction feature (exclusive group, ClientPredictionSteps adds
 * the prediction feature to the features sent to the client and sets
 * client/general/engine/experimentalClientPrediction, both restored by the group reset, the join events recorded by
 * ClientEventsRecorder from before the login): the return to the town after the forest (a scene the client already
 * loaded, its join runs createEngineOnScene) emits reldens.playersQueueBefore and reldens.createCurrentPlayer once for
 * that join, starts the current player from its server position (with the scene prediction off the same events once
 * each and positionFromServer stays false), and the three joins set the room events once each (the login join on
 * reldens.createdRoomsEventsInstance, the two scene change joins on reldens.createdSceneChangeRoomsEventsInstance); with
 * the prediction
 * feature sent but the scene prediction off, the join emits the same events once each while the scene gets no
 * prediction world or body and the current player keeps no server position (positionFromServer stays false) (ISSUES
 * #590, #591 and #593).
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { ChangePointsSteps } = require('./helpers/change-points-steps');
const { ClientEventsRecorder } = require('./helpers/client-events-recorder');
const { ClientPredictionSteps } = require('./helpers/client-prediction-steps');
const { Login } = require('./helpers/login');
const { TimeConstants } = require('./helpers/time-constants');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestClientPredictionJoins
{

    static async runReturnedSceneTest(context, isScenePredictionEnabled)
    {
        let page = context.page;
        let roomsNames = [Login.TOWN_ROOM_NAME, Login.FOREST_ROOM_NAME, Login.TOWN_ROOM_NAME];
        await ClientPredictionSteps.enablePrediction(context, isScenePredictionEnabled);
        await ClientEventsRecorder.startBeforeLogin(page, ClientPredictionSteps.JOIN_EVENTS);
        await Login.loginRootPlayer(page, context.gameConfig, context.longRun);
        let player = {page, playerName: context.gameConfig.e2ePlayerName};
        for(let change of ChangePointsSteps.buildWalk(
            await ChangePointsSteps.loadTopology(context.gameConfig),
            roomsNames
        )){
            await ChangePointsSteps.enterNextRoom(context, player, change);
        }
        let returnJoin = await ClientPredictionSteps.fetchJoin(page, Login.FOREST_ROOM_NAME);
        await expect.poll(
            async () => [
                await ClientEventsRecorder.fetchRecordedByEvent(page, ClientPredictionSteps.JOIN_EVENTS)
            ].map(joinEvents => [
                joinEvents.shift().filter(eventData => eventData.includes(returnJoin.sessionId)),
                joinEvents.shift().filter(eventData => eventData.includes('key:'+returnJoin.sessionId)),
                ...joinEvents
            ]).pop().concat([await page.evaluate(() => [window.reldens.getCurrentPlayer().positionFromServer].map(
                serverPosition => serverPosition && [serverPosition.sessionId, serverPosition.state.scene]
            ).pop())]),
            {
                message: 'The return to the loaded town queues the players and creates the current player once, started'
                    +' from the server position only with the scene prediction on, and every join sets the room events'
                    +' once (ISSUES #590, #591, #593)',
                timeout: TimeConstants.SERVER_RESPONSE
            }
        ).toEqual([
            ...ClientPredictionSteps.buildJoinEvents([returnJoin]).slice(0, 2),
            ...ClientPredictionSteps.buildRoomEventsSets(roomsNames),
            isScenePredictionEnabled && [returnJoin.sessionId, Login.TOWN_ROOM_NAME]
        ]);
    }

    static async runScenePredictionOffTest(context)
    {
        let page = context.page;
        await ClientPredictionSteps.enablePrediction(context, false);
        await ClientEventsRecorder.startBeforeLogin(page, ClientPredictionSteps.JOIN_EVENTS);
        await Login.loginRootPlayer(page, context.gameConfig, context.longRun);
        await ClientPredictionSteps.waitForJoinEvents(page, 1);
        expect(
            [
                await ClientEventsRecorder.fetchRecordedByEvent(page, ClientPredictionSteps.JOIN_EVENTS),
                await page.evaluate(ClientPredictionSteps.READ_PREDICTION),
                await page.evaluate(() => window.reldens.getCurrentPlayer().positionFromServer)
            ],
            'With the scene prediction off the join emits its events once each, the scene has no prediction world or'
                +' body and the current player no server position to start from (ISSUES #590, #591 and #593)'
        ).toEqual([
            ClientPredictionSteps.buildJoinEvents([await ClientPredictionSteps.fetchJoin(page, false)]),
            {sceneKey: Login.TOWN_ROOM_NAME, hasPlugin: true, isEnabled: false, hasWorld: false, hasBody: false},
            false
        ]);
    }

    static run()
    {
        test.describe('Client Prediction Joins', () => {
            test('the return to a scene the client already loaded queues the players and creates the current player once', async ({ page, gameConfig, e2eGroup, longRun }) => {
                await TestClientPredictionJoins.runReturnedSceneTest({page, gameConfig, e2eGroup, longRun}, true);
            });
            test('with the scene prediction off the return to a loaded scene creates the current player without a server position', async ({ page, gameConfig, e2eGroup, longRun }) => {
                await TestClientPredictionJoins.runReturnedSceneTest({page, gameConfig, e2eGroup, longRun}, false);
            });
            test('with the prediction feature but the scene prediction off the current player starts without a server position', async ({ page, gameConfig, e2eGroup, longRun }) => {
                await TestClientPredictionJoins.runScenePredictionOffTest({page, gameConfig, e2eGroup, longRun});
            });
        });
    }

}

TestClientPredictionJoins.run();
