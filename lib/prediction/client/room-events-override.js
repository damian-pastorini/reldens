/**
 *
 * Reldens - Room Events Override
 *
 * Overrides core RoomEvents methods to enable client-side prediction functionality.
 * Modifies position updates, scene instantiation, and player engine initialization to support experimental prediction
 * features for reduced perceived latency. The created current player of a prediction scene starts its prediction from
 * the server position (startFromServerPosition, run on "reldens.createCurrentPlayer").
 *
 */

const { PlayerEnginePrediction} = require('./player-engine-prediction');
const { SceneDynamic } = require('../../game/client/scene-dynamic');

/**
 * @typedef {import('../../game/client/room-events').RoomEvents} RoomEvents
 */
class RoomEventsOverride
{

    /**
     * @param {Object} event
     * @param {Object} event.player
     * @param {RoomEvents} event.roomEvents
     */
    startFromServerPosition(event)
    {
        let currentScene = event.roomEvents.getActiveScene();
        if(currentScene.experimentalClientPrediction){
            currentScene.player.positionFromServer = event.player;
        }
    }

    /**
     * @param {RoomEvents} roomEvents
     */
    playerOnChangeOverride(roomEvents)
    {
        roomEvents.playersOnChange = (player, key, from) => {
            // do not move the player if it is changing the scene:
            if(player.state.scene !== roomEvents.roomName){
                return;
            }
            let currentScene = roomEvents.getActiveScene();
            if(!roomEvents.playerExists(currentScene, key)){
                return;
            }
            if(currentScene.experimentalClientPrediction && roomEvents.isCurrentPlayer(key)){
                currentScene.player.positionFromServer = player;
                return;
            }
            currentScene.player.updatePlayer(key, player);
        };
    }

    /**
     * @param {RoomEvents} roomEvents
     */
    createSceneInstanceOverride(roomEvents)
    {
        roomEvents.createSceneInstance = (sceneName, sceneData, gameManager) => {
            let newSceneDynamic = new SceneDynamic(sceneName, sceneData, gameManager);
            newSceneDynamic.experimentalClientPrediction = gameManager.config.get(
                'client/general/engine/experimentalClientPrediction'
            );
            newSceneDynamic.worldPrediction = false;
            return newSceneDynamic;
        }
    }

    /**
     * @param {RoomEvents} roomEvents
     */
    createPlayerEngineInstanceOverride(roomEvents)
    {
        roomEvents.createPlayerEngineInstance = (currentScene, player, gameManager, room) => {
            return new PlayerEnginePrediction({scene: currentScene, playerData: player, gameManager, room, roomEvents});
        };
    }
}

module.exports.RoomEventsOverride = RoomEventsOverride;
