/**
 *
 * Reldens - Live Objects Overrides
 *
 * Server side e2e endpoints that change a property of the live objects of a scene room (the private params the objects
 * read on every use: the enemies "killScore" and "autoRecovery", or a nested value reached by its path like
 * "rewards/0/hasDropBody", the teleport NPC options and destinations) or of a
 * live body (the movement speed of a player or an object) or of the scene room itself (a flag read when the room was
 * created, like the players last state handler, or a nested value reached by its path, like the walkable flag of a tile
 * node of the room path finder grid "roomWorld/pathFinder/grid/nodes/row/column/walkable"), make the next calls of a method (of a scene room or of another live
 * server object, like the kill score subscriber) fail the way the method fails on a storage error (rejected, like the
 * stats save, or answering false, like the state save, after the given passed calls that still run the method, like the
 * first unit of a reward of several units, the calls after the given failures run the method, and the calls, the
 * failures done and the calls the method finished are counted per room, or calls key, and method so a spec proves the
 * failure happened or a message was handled (only the calls with an argument of one of the given session ids, like the
 * client of a message sender, and with an argument of one of the given acts, like the sent message, when any is given,
 * the other calls just run the method); the same for
 * a method of a storage repository, like the rooms delete the administration panel runs), delay every
 * call of that method, hold its first calls until the release endpoint (every held call, or only the calls held with
 * the given release key, so two held flows are let run in order) or the group restore lets them run (a storage
 * load kept pending while another flow writes, like a clan members change racing a clan join; or run first and hold only
 * its result, so a storage load read before another flow writes is used after it), hide the client of a player from the room
 * (its schema stays in the state while the room finds no client for it, like a socket gone before the leave) and
 * restore them; and dispose a live room (the stored rooms never dispose when empty), so the next player that enters it
 * creates it again with the stored rows of that moment. The original value of every changed
 * property is kept per parallel spec group the first time it changes, the restore puts back the originals of that
 * group in the reverse order (a property that did not exist is removed again), and the specs that change a property
 * restore their group after every test, so no change reaches the next test.
 *
 */

const timersPromises = require('timers/promises');
const { EventEmitter, once } = require('events');
const { RoomObjectsState } = require('./room-objects-state');
const { ErrorManager, Logger, sc } = require('@reldens/utils');

class LiveObjectsOverrides
{

    static ENTITY_CALLS_PREFIX = 'entity.';
    static changedProperties = {};
    static methodFailures = {};
    static heldCallsEvents = new EventEmitter();

    static releaseHeldCalls(releaseKey = '')
    {
        let heldCallsCount = 0;
        let eventsNames = releaseKey
            ? ['release.'+releaseKey]
            : LiveObjectsOverrides.heldCallsEvents.eventNames().filter(
                eventName => String(eventName).startsWith('release.')
            );
        for(let eventName of eventsNames){
            heldCallsCount += LiveObjectsOverrides.heldCallsEvents.listenerCount(eventName);
            LiveObjectsOverrides.heldCallsEvents.emit(eventName);
        }
        return heldCallsCount;
    }

    static changeProperty(groupKey, target, propertyKey, value, removeProperty)
    {
        if(!sc.hasOwn(LiveObjectsOverrides.changedProperties, groupKey)){
            LiveObjectsOverrides.changedProperties[groupKey] = [];
        }
        let groupChanges = LiveObjectsOverrides.changedProperties[groupKey];
        if(!groupChanges.some(change => target === change.target && propertyKey === change.propertyKey)){
            groupChanges.push({
                target,
                propertyKey,
                isSet: sc.hasOwn(target, propertyKey),
                value: target[propertyKey]
            });
        }
        if(removeProperty){
            delete target[propertyKey];
            return true;
        }
        target[propertyKey] = value;
        return true;
    }

    static changeEnemiesProperty(room, groupKey, enemyKey, propertyKey, value, removeProperty)
    {
        let enemies = RoomObjectsState.fetchEnemies(room).filter(
            roomObject => enemyKey === roomObject.key || enemyKey === sc.get(roomObject.clientParams, 'asset_key', '')
        );
        if(0 === enemies.length){
            return {error: 'Enemy '+enemyKey+' not found in room '+room.roomName+'.'};
        }
        let pathKeys = propertyKey.split('/');
        let lastKey = pathKeys.pop();
        let targets = enemies.map(enemyObject => LiveObjectsOverrides.fetchPathTarget(enemyObject, pathKeys));
        if(targets.some(target => !target)){
            return {error: 'Property path '+propertyKey+' not found in the enemies '+enemyKey+'.'};
        }
        for(let target of targets){
            LiveObjectsOverrides.changeProperty(groupKey, target, lastKey, value, removeProperty);
        }
        return {changedEnemies: enemies.length};
    }

    static fetchPathTarget(root, pathKeys)
    {
        let target = root;
        for(let pathKey of pathKeys){
            target = target?.[pathKey];
        }
        return target;
    }

    static addTeleportOption(room, groupKey, objectKey, optionKey, option, destination)
    {
        let teleportObject = RoomObjectsState.findObjectByKey(RoomObjectsState.fetchObjectsWithState(room), objectKey);
        if(!teleportObject){
            return {error: 'Object '+objectKey+' not found in room '+room.roomName+'.'};
        }
        LiveObjectsOverrides.changeProperty(
            groupKey,
            teleportObject,
            'options',
            Object.assign({}, teleportObject.options, {[optionKey]: option}),
            false
        );
        LiveObjectsOverrides.changeProperty(
            groupKey,
            teleportObject,
            'destinations',
            Object.assign({}, teleportObject.destinations, {[optionKey]: destination}),
            false
        );
        return {objectId: teleportObject.id, optionKey};
    }

    static changeBodyProperty(room, groupKey, bodyOwner, propertyKey, value)
    {
        let playerSchema = RoomObjectsState.findPlayerByName(room, bodyOwner);
        let roomObject = RoomObjectsState.findObjectByKey(RoomObjectsState.fetchObjectsWithState(room), bodyOwner);
        let body = playerSchema ? playerSchema.physicalBody : sc.get(roomObject, 'objectBody', false);
        if(!body){
            return {error: 'Body of '+bodyOwner+' not found in room '+room.roomName+'.'};
        }
        LiveObjectsOverrides.changeProperty(groupKey, body, propertyKey, value, false);
        return {bodyOwner, propertyKey, value: body[propertyKey]};
    }

    static changeRoomProperty(room, groupKey, propertyKey, value)
    {
        let pathKeys = propertyKey.split('/');
        let lastKey = pathKeys.pop();
        let target = LiveObjectsOverrides.fetchPathTarget(room, pathKeys);
        if(!sc.isObject(target) || !sc.hasOwn(target, lastKey)){
            return {error: 'Property '+propertyKey+' not found in room '+room.roomName+'.'};
        }
        LiveObjectsOverrides.changeProperty(groupKey, target, lastKey, value, false);
        return {propertyKey, value: target[lastKey]};
    }

    static overrideMethod(groupKey, target, methodKey, behavior)
    {
        if(!sc.isFunction(target[methodKey])){
            return {error: 'Method '+methodKey+' not found in '+behavior.callsKey+'.'};
        }
        let passesCount = Number(sc.get(behavior, 'passesCount', 0));
        let sessionIds = sc.get(behavior, 'sessionIds', []);
        let acts = sc.get(behavior, 'acts', []);
        let calls = {
            left: behavior.failuresCount,
            done: 0,
            called: 0,
            held: 0,
            finished: 0,
            releaseEvent: 'release.'+sc.get(behavior, 'releaseKey', '')
        };
        LiveObjectsOverrides.methodFailures[behavior.callsKey+'.'+methodKey] = calls;
        let method = target[methodKey];
        LiveObjectsOverrides.changeProperty(groupKey, target, methodKey, async (...methodArguments) => {
            if(
                !LiveObjectsOverrides.hasArgumentValue(methodArguments, 'sessionId', sessionIds)
                || !LiveObjectsOverrides.hasArgumentValue(methodArguments, 'act', acts)
            ){
                return await method.apply(target, methodArguments);
            }
            calls.called++;
            let isHeldCall = calls.called <= Number(sc.get(behavior, 'holdsCount', 0));
            if(isHeldCall && !behavior.holdsAfterCall){
                await LiveObjectsOverrides.holdCall(calls);
            }
            if(0 < behavior.delayMs){
                await timersPromises.setTimeout(behavior.delayMs);
            }
            if(calls.called <= passesCount || 0 >= calls.left){
                let result = await method.apply(target, methodArguments);
                calls.finished++;
                if(isHeldCall && behavior.holdsAfterCall){
                    await LiveObjectsOverrides.holdCall(calls);
                }
                return result;
            }
            calls.left--;
            calls.done++;
            return behavior.rejects ? ErrorManager.error('E2E forced '+methodKey+' failure.') : false;
        }, false);
        return Object.assign({methodKey}, behavior);
    }

    static hasArgumentValue(methodArguments, propertyKey, values)
    {
        return 0 === values.length
            || methodArguments.some(argument => values.includes(sc.get(argument, propertyKey, '')));
    }

    static async holdCall(calls)
    {
        calls.held++;
        await once(LiveObjectsOverrides.heldCallsEvents, calls.releaseEvent);
    }

    static hideRoomClient(room, groupKey, playerName)
    {
        let playerSchema = RoomObjectsState.findPlayerByName(room, playerName);
        if(!playerSchema){
            return {error: 'Player '+playerName+' not found in room '+room.roomName+'.'};
        }
        let getClientById = room.getClientById;
        LiveObjectsOverrides.changeProperty(groupKey, room, 'getClientById', (sessionId) => {
            return playerSchema.sessionId === sessionId ? false : getClientById.call(room, sessionId);
        }, false);
        return {hiddenSessionId: playerSchema.sessionId};
    }

    static restoreGroup(groupKey)
    {
        LiveObjectsOverrides.releaseHeldCalls();
        let groupChanges = sc.get(LiveObjectsOverrides.changedProperties, groupKey, []);
        for(let change of [...groupChanges].reverse()){
            if(change.isSet){
                change.target[change.propertyKey] = change.value;
                continue;
            }
            delete change.target[change.propertyKey];
        }
        delete LiveObjectsOverrides.changedProperties[groupKey];
        return groupChanges.length;
    }

    static registerEndpoints(serverManager)
    {
        let app = serverManager.app;
        app.post('/api/e2e/live-objects/enemy-property', async (request, response) => {
            await RoomObjectsState.respondForRoom(
                serverManager,
                sc.get(request.body, 'roomName', ''),
                response,
                async (room) => LiveObjectsOverrides.changeEnemiesProperty(
                    room,
                    sc.get(request.body, 'group', ''),
                    sc.get(request.body, 'enemyKey', ''),
                    sc.get(request.body, 'propertyKey', ''),
                    sc.get(request.body, 'value', null),
                    true === sc.get(request.body, 'removeProperty', false)
                )
            );
        });
        app.post('/api/e2e/live-objects/teleport-option', async (request, response) => {
            await RoomObjectsState.respondForRoom(
                serverManager,
                sc.get(request.body, 'roomName', ''),
                response,
                async (room) => LiveObjectsOverrides.addTeleportOption(
                    room,
                    sc.get(request.body, 'group', ''),
                    sc.get(request.body, 'objectKey', ''),
                    String(sc.get(request.body, 'optionKey', '')),
                    sc.get(request.body, 'option', {}),
                    sc.get(request.body, 'destination', {})
                )
            );
        });
        app.post('/api/e2e/live-objects/body-property', async (request, response) => {
            await RoomObjectsState.respondForRoom(
                serverManager,
                sc.get(request.body, 'roomName', ''),
                response,
                async (room) => LiveObjectsOverrides.changeBodyProperty(
                    room,
                    sc.get(request.body, 'group', ''),
                    sc.get(request.body, 'bodyOwner', ''),
                    sc.get(request.body, 'propertyKey', ''),
                    sc.get(request.body, 'value', null)
                )
            );
        });
        app.post('/api/e2e/live-objects/room-property', async (request, response) => {
            await RoomObjectsState.respondForRoom(
                serverManager,
                sc.get(request.body, 'roomName', ''),
                response,
                async (room) => LiveObjectsOverrides.changeRoomProperty(
                    room,
                    sc.get(request.body, 'group', ''),
                    String(sc.get(request.body, 'propertyKey', '')),
                    sc.get(request.body, 'value', null)
                )
            );
        });
        app.post('/api/e2e/live-objects/hidden-client', async (request, response) => {
            await RoomObjectsState.respondForRoom(
                serverManager,
                sc.get(request.body, 'roomName', ''),
                response,
                async (room) => LiveObjectsOverrides.hideRoomClient(
                    room,
                    sc.get(request.body, 'group', ''),
                    sc.get(request.body, 'playerName', '')
                )
            );
        });
        app.post('/api/e2e/live-objects/dispose-room', async (request, response) => {
            await RoomObjectsState.respondForRoom(
                serverManager,
                sc.get(request.body, 'roomName', ''),
                response,
                async (room) => {
                    await room.disconnect();
                    return {disposed: room.roomName};
                }
            );
        });
        app.post('/api/e2e/live-objects/restore', (request, response) => {
            response.json({restored: LiveObjectsOverrides.restoreGroup(sc.get(request.body, 'group', ''))});
        });
        Logger.info('[live-objects-overrides] Live objects overrides endpoints registered.');
    }

}

module.exports.LiveObjectsOverrides = LiveObjectsOverrides;
