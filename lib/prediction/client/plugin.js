/**
 *
 * Reldens - Prediction Client Plugin
 *
 * Client-side plugin that enables experimental client prediction feature. Hooks into game
 * initialization to override RoomEvents methods and create prediction physics worlds,
 * reducing perceived input latency by predicting movement locally before server confirmation. The active RoomEvents
 * are overridden on "reldens.createdRoomsEventsInstance" (the first scene join) and on
 * "reldens.createdSceneChangeRoomsEventsInstance" (each scene change join) with one callback.
 *
 */

const { PredictionWorldCreator } = require('./prediction-world-creator');
const { RoomEventsOverride } = require('./room-events-override');
const { ClientCorePlugin } = require('../../features/client/client-core-plugin');

/**
 * @typedef {import('@reldens/utils').EventsManager} EventsManager
 * @typedef {import('../../game/client/game-manager').GameManager} GameManager
 *
 * @typedef {Object} PredictionPluginProps
 * @property {GameManager} gameManager
 * @property {EventsManager} events
 */
class PredictionPlugin extends ClientCorePlugin
{

    /**
     * @param {PredictionPluginProps} props
     * @returns {Promise<void>}
     */
    async setup(props)
    {
        /** @type {PredictionWorldCreator} */
        this.predictionWorldCreator = new PredictionWorldCreator();
        /** @type {RoomEventsOverride} */
        this.roomEventsOverride = new RoomEventsOverride();
        if(this.setupCoreProperties(props)){
            this.listenEvents();
        }
    }

    listenEvents()
    {
        this.events.on('reldens.createEngineSceneDone', async (event) => {
            await this.predictionWorldCreator.createSceneWorld(event.currentScene);
        });
        this.events.on('reldens.changeSceneDestroyPrevious', (sceneDynamic) => {
            this.predictionWorldCreator.clearSceneWorld(sceneDynamic);
        });
        this.events.on('reldens.createCurrentPlayer', (event) => {
            this.roomEventsOverride.startFromServerPosition(event);
        });
        let overrideActiveRoomEvents = (joinedRoom, gameManager) => {
            this.roomEventsOverride.playerOnChangeOverride(gameManager.activeRoomEvents);
            this.roomEventsOverride.createPlayerEngineInstanceOverride(gameManager.activeRoomEvents);
            this.roomEventsOverride.createSceneInstanceOverride(gameManager.activeRoomEvents);
        };
        this.events.on('reldens.createdRoomsEventsInstance', overrideActiveRoomEvents);
        this.events.on('reldens.createdSceneChangeRoomsEventsInstance', overrideActiveRoomEvents);
    }

}

module.exports.PredictionPlugin = PredictionPlugin;
