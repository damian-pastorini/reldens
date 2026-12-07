/**
 *
 * Reldens - Live Objects Method Endpoints
 *
 * Server side e2e endpoints of the LiveObjectsOverrides method overrides: the next calls of a scene room method (like
 * executeSceneMessageActions, every message action of a message, or the method of an object reached by its path in the
 * room, like the onHit of a drop in roomWorld/objectsManager/roomObjects), of a storage repository method (by its
 * entity key) or of a feature object method (by its path in the features list, like
 * inventory/package/inventoryMessageActions), all with the same request options, fail (rejecting only when asked), are
 * delayed, or are held until the release (before the call runs, or after it ran so only its result waits, optionally
 * under a release key), or only counted for the calls of any session id and act in the given lists (the message
 * senders and acts), the held calls are released (all of them, or only the ones of the given release key), and the
 * calls of an overridden method are read (called, held, finished, failures done and left) by its room name or calls
 * key.
 *
 */

const { LiveObjectsOverrides } = require('./live-objects-overrides');
const { RoomObjectsState } = require('./room-objects-state');
const { sc } = require('@reldens/utils');

class LiveObjectsMethodEndpoints
{

    static registerEndpoints(serverManager)
    {
        serverManager.app.post('/api/e2e/live-objects/room-method-override', async (request, response) => {
            await RoomObjectsState.respondForRoom(
                serverManager,
                sc.get(request.body, 'roomName', ''),
                response,
                async (room) => LiveObjectsMethodEndpoints.overrideRequestedMethod(
                    request.body,
                    LiveObjectsOverrides.fetchPathTarget(
                        room,
                        String(sc.get(request.body, 'objectPath', '')).split('/').filter(pathKey => '' !== pathKey)
                    ) || {},
                    room.roomName
                )
            );
        });
        serverManager.app.post('/api/e2e/live-objects/entity-method-override', (request, response) => {
            let entityKey = String(sc.get(request.body, 'entityKey', ''));
            let repository = serverManager.dataServer.getEntity(entityKey);
            if(!repository){
                return response.json({error: 'Entity '+entityKey+' not found.'});
            }
            response.json(LiveObjectsMethodEndpoints.overrideRequestedMethod(
                request.body,
                repository,
                LiveObjectsOverrides.ENTITY_CALLS_PREFIX+entityKey
            ));
        });
        serverManager.app.post('/api/e2e/live-objects/feature-method-override', (request, response) => {
            let featurePath = String(sc.get(request.body, 'featurePath', ''));
            let featureObject = sc.getByPath(serverManager.featuresManager.featuresList, featurePath.split('/'), false);
            if(!featureObject){
                return response.json({error: 'Feature object '+featurePath+' not found.'});
            }
            response.json(LiveObjectsMethodEndpoints.overrideRequestedMethod(request.body, featureObject, featurePath));
        });
        serverManager.app.post('/api/e2e/live-objects/held-calls-release', (request, response) => {
            let releaseKey = String(sc.get(request.body, 'releaseKey', ''));
            response.json({released: LiveObjectsOverrides.releaseHeldCalls(releaseKey)});
        });
        serverManager.app.get('/api/e2e/live-objects/room-method-failures', (request, response) => {
            response.json(sc.get(
                LiveObjectsOverrides.methodFailures,
                sc.get(request.query, 'callsKey', sc.get(request.query, 'roomName', ''))
                    +'.'+sc.get(request.query, 'methodKey', ''),
                {left: 0, done: 0, called: 0, finished: 0}
            ));
        });
    }

    static overrideRequestedMethod(requestBody, target, callsKey)
    {
        return LiveObjectsOverrides.overrideMethod(
            sc.get(requestBody, 'group', ''),
            target,
            String(sc.get(requestBody, 'methodKey', '')),
            {
                callsKey,
                delayMs: Number(sc.get(requestBody, 'delayMs', 0)),
                holdsCount: Number(sc.get(requestBody, 'holdsCount', 0)),
                holdsAfterCall: true === sc.get(requestBody, 'holdsAfterCall', false),
                releaseKey: String(sc.get(requestBody, 'releaseKey', '')),
                sessionIds: sc.isArray(requestBody?.sessionIds) ? requestBody.sessionIds.map(String) : [],
                acts: sc.isArray(requestBody?.acts) ? requestBody.acts.map(String) : [],
                passesCount: Number(sc.get(requestBody, 'passesCount', 0)),
                failuresCount: Number(sc.get(requestBody, 'failuresCount', 0)),
                rejects: true === sc.get(requestBody, 'rejects', false)
            }
        );
    }

}

module.exports.LiveObjectsMethodEndpoints = LiveObjectsMethodEndpoints;
