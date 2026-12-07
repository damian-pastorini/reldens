/**
 *
 * Reldens - Client Prediction Steps
 *
 * The steps of the client prediction specs: the prediction feature added to the features sent to the client and
 * client/general/engine/experimentalClientPrediction set for the group (both restored by the group reset), the browser
 * errors of a page recorded, the prediction state of the active scene (the plugin, the scene prediction world and the
 * player prediction body) awaited, and the join events (reldens.playersQueueBefore and reldens.createCurrentPlayer for
 * every join, reldens.createdRoomsEventsInstance for the login join and reldens.createdSceneChangeRoomsEventsInstance
 * for each scene change join, ISSUE #593, recorded by ClientEventsRecorder from before the login) of every join read,
 * built from the joins (session id, room name and previous scene, the first one the login join) and expected with the
 * server position the created current player starts from.
 *
 */

const { expect } = require('@playwright/test');
const { ClientEventsRecorder } = require('./client-events-recorder');
const { E2eSeedAndRestoreApi } = require('./e2e-seed-and-restore-api');
const { TimeConstants } = require('./time-constants');

class ClientPredictionSteps
{

    static FEATURE_CODE = 'prediction';
    static JOIN_EVENTS = [
        'reldens.playersQueueBefore',
        'reldens.createCurrentPlayer',
        'reldens.createdRoomsEventsInstance',
        'reldens.createdSceneChangeRoomsEventsInstance'
    ];
    static READ_PREDICTION = () => [window.reldens.getActiveScene()].map((scene) => ({
        sceneKey: scene.sys.settings.key,
        hasPlugin: 'prediction' in window.reldens.features.featuresList,
        isEnabled: Boolean(scene.experimentalClientPrediction),
        hasWorld: Boolean(scene.worldPrediction),
        hasBody: Boolean(window.reldens.getCurrentPlayer().predictionBody)
    })).pop();

    static async enablePrediction(context, isScenePredictionEnabled)
    {
        let enabledCodes = (await E2eSeedAndRestoreApi.loadRows(context.gameConfig, 'features', {is_enabled: 1}))
            .map(featureRow => featureRow.code);
        expect(enabledCodes, 'The prediction feature is disabled in the sample data').not.toContain(
            ClientPredictionSteps.FEATURE_CODE
        );
        await E2eSeedAndRestoreApi.overrideConfig(
            context.gameConfig,
            context.e2eGroup,
            'availableFeaturesList',
            [...enabledCodes, ClientPredictionSteps.FEATURE_CODE]
        );
        await E2eSeedAndRestoreApi.overrideConfig(
            context.gameConfig,
            context.e2eGroup,
            'client/general/engine/experimentalClientPrediction',
            isScenePredictionEnabled
        );
    }

    static recordBrowserErrors(page)
    {
        let browserErrors = [];
        page.on('console', (consoleMessage) => {
            if('error' === consoleMessage.type()){
                browserErrors.push(consoleMessage.text());
            }
        });
        page.on('pageerror', (pageError) => browserErrors.push(pageError.message));
        return browserErrors;
    }

    static async expectPrediction(page, sceneKey, message, browserErrors)
    {
        await expect.poll(
            async () => page.evaluate(ClientPredictionSteps.READ_PREDICTION),
            {message: message+', browser errors: '+browserErrors.join(' | '), timeout: TimeConstants.SERVER_RESPONSE}
        ).toEqual({sceneKey, hasPlugin: true, isEnabled: true, hasWorld: true, hasBody: true});
    }

    static buildRoomEventsSets(roomsNames)
    {
        return [roomsNames.slice(0, 1), roomsNames.slice(1)].map(
            joinedRoomsNames => joinedRoomsNames.map(roomName => ['name:'+roomName, 'gameManager:'+roomName])
        );
    }

    static buildJoinEvents(joins)
    {
        return [
            joins.map(join => [
                'sessionId:'+join.sessionId,
                join.sessionId,
                join.previousScene,
                'roomName:'+join.roomName
            ]),
            joins.map(join => ['key:'+join.sessionId]),
            ...ClientPredictionSteps.buildRoomEventsSets(joins.map(join => join.roomName))
        ];
    }

    static async waitForJoinEvents(page, joinsCount)
    {
        await expect.poll(
            async () => (await ClientEventsRecorder.fetchRecordedByEvent(page, ClientPredictionSteps.JOIN_EVENTS)).map(
                recordedEvents => recordedEvents.length
            ),
            {
                message: 'Every join queues the players and creates the current player, the login join and each scene'
                    +' change join set the room events through their own event',
                timeout: TimeConstants.SERVER_RESPONSE
            }
        ).toEqual([joinsCount, joinsCount, 1, joinsCount - 1]);
    }

    static async expectJoinEvents(page, joins, message)
    {
        let lastJoin = [...joins].pop();
        await ClientPredictionSteps.waitForJoinEvents(page, joins.length);
        expect(
            [
                await ClientEventsRecorder.fetchRecordedByEvent(page, ClientPredictionSteps.JOIN_EVENTS),
                await page.evaluate(() => [window.reldens.getCurrentPlayer().positionFromServer].map(
                    positionFromServer => [positionFromServer.sessionId, positionFromServer.state.scene]
                ).pop())
            ],
            message
        ).toEqual([ClientPredictionSteps.buildJoinEvents(joins), [lastJoin.sessionId, lastJoin.roomName]]);
    }

    static async fetchJoin(page, previousScene)
    {
        return await page.evaluate((joinPreviousScene) => ({
            sessionId: window.reldens.activeRoomEvents.room.sessionId,
            roomName: window.reldens.activeRoomEvents.roomName,
            previousScene: joinPreviousScene
        }), previousScene);
    }

}

module.exports.ClientPredictionSteps = ClientPredictionSteps;
