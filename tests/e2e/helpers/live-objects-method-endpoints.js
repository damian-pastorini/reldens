/**
 *
 * Reldens - Live Objects Method Endpoints
 *
 * Server side e2e endpoints of the LiveObjectsOverrides method overrides: the next calls of a scene room method fail,
 * or of a storage repository method (by its entity key) fail, are delayed, or are held until the release (before the
 * call runs, or after it ran so only its result waits), the held calls are released, and the calls of an overridden
 * method are read (called, held, failures done and left) by its room name or calls key.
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
                async (room) => LiveObjectsOverrides.overrideMethod(
                    sc.get(request.body, 'group', ''),
                    room,
                    String(sc.get(request.body, 'methodKey', '')),
                    {
                        callsKey: room.roomName,
                        delayMs: Number(sc.get(request.body, 'delayMs', 0)),
                        failuresCount: Number(sc.get(request.body, 'failuresCount', 0)),
                        rejects: false !== sc.get(request.body, 'rejects', true)
                    }
                )
            );
        });
        serverManager.app.post('/api/e2e/live-objects/entity-method-override', (request, response) => {
            let entityKey = String(sc.get(request.body, 'entityKey', ''));
            let repository = serverManager.dataServer.getEntity(entityKey);
            if(!repository){
                return response.json({error: 'Entity '+entityKey+' not found.'});
            }
            response.json(LiveObjectsOverrides.overrideMethod(
                sc.get(request.body, 'group', ''),
                repository,
                String(sc.get(request.body, 'methodKey', '')),
                {
                    callsKey: LiveObjectsOverrides.ENTITY_CALLS_PREFIX+entityKey,
                    delayMs: Number(sc.get(request.body, 'delayMs', 0)),
                    holdsCount: Number(sc.get(request.body, 'holdsCount', 0)),
                    holdsAfterCall: true === sc.get(request.body, 'holdsAfterCall', false),
                    passesCount: Number(sc.get(request.body, 'passesCount', 0)),
                    failuresCount: Number(sc.get(request.body, 'failuresCount', 0)),
                    rejects: true === sc.get(request.body, 'rejects', false)
                }
            ));
        });
        serverManager.app.post('/api/e2e/live-objects/held-calls-release', (request, response) => {
            response.json({released: LiveObjectsOverrides.releaseHeldCalls()});
        });
        serverManager.app.get('/api/e2e/live-objects/room-method-failures', (request, response) => {
            response.json(sc.get(
                LiveObjectsOverrides.methodFailures,
                sc.get(request.query, 'callsKey', sc.get(request.query, 'roomName', ''))
                    +'.'+sc.get(request.query, 'methodKey', ''),
                {left: 0, done: 0, called: 0}
            ));
        });
    }

}

module.exports.LiveObjectsMethodEndpoints = LiveObjectsMethodEndpoints;
