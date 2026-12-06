/**
 *
 * Reldens - Server Events Recorder
 *
 * Server side e2e endpoints that record the server events given by name for a parallel spec group, so a spec proves an
 * event fired exactly once with the same data on each path: a listener per event name, added once with the group as
 * the events manager master key (onWithKey), records every emit with its arguments summarized (a value kept as it is,
 * an object by its first identifier value: session id, room name, username, player id, key or id, and an object without
 * one by the summary of each of its own properties). The records of a group are read by event name, and the group
 * reset removes the group listeners and records. The startup group (never reset) records the events the server emits
 * once while it starts, before any spec runs: the e2e server boot starts it right after creating the ServerManager.
 *
 */

const { Logger, sc } = require('@reldens/utils');

class ServerEventsRecorder
{

    static IDENTIFIER_KEYS = ['sessionId', 'roomName', 'username', 'player_id', 'key', 'id'];
    static MASTER_KEY_PREFIX = 'e2eServerEvents.';
    static STARTUP_GROUP = 'startup';
    static STARTUP_EVENTS = ['reldens.afterCreateAdminManager'];
    static recordedEvents = {};

    static summarizeValue(value)
    {
        if(!sc.isObject(value)){
            return sc.isFunction(value) ? 'function' : value;
        }
        return ServerEventsRecorder.IDENTIFIER_KEYS
            .filter(key => value[key] && !sc.isObject(value[key]))
            .map(key => key+':'+value[key])
            .shift() || 'object';
    }

    static summarizeReference(value)
    {
        return sc.isArray(value)
            ? value.map(item => ServerEventsRecorder.summarizeValue(item))
            : ServerEventsRecorder.summarizeValue(value);
    }

    static summarizeArgument(argument)
    {
        if(!sc.isObject(argument) || 'object' !== ServerEventsRecorder.summarizeValue(argument)){
            return ServerEventsRecorder.summarizeReference(argument);
        }
        let summary = {};
        for(let propertyKey of Object.keys(argument)){
            summary[propertyKey] = ServerEventsRecorder.summarizeReference(argument[propertyKey]);
        }
        return summary;
    }

    static start(events, groupKey, eventNames)
    {
        let masterKey = ServerEventsRecorder.MASTER_KEY_PREFIX+groupKey;
        if(!sc.hasOwn(ServerEventsRecorder.recordedEvents, groupKey)){
            ServerEventsRecorder.recordedEvents[groupKey] = [];
        }
        let groupEvents = ServerEventsRecorder.recordedEvents[groupKey];
        for(let eventName of eventNames){
            events.onWithKey(eventName, (...eventArguments) => {
                groupEvents.push({
                    eventName,
                    data: eventArguments.map(eventArgument => ServerEventsRecorder.summarizeArgument(eventArgument))
                });
            }, eventName, masterKey);
        }
        return {listening: eventNames.filter(
            eventName => sc.hasOwn(sc.get(events.eventsByRemoveKeys, masterKey, {}), eventName)
        )};
    }

    static fetchRecorded(groupKey, eventName)
    {
        return sc.get(ServerEventsRecorder.recordedEvents, groupKey, [])
            .filter(recordedEvent => eventName === recordedEvent.eventName)
            .map(recordedEvent => recordedEvent.data);
    }

    static stop(events, groupKey)
    {
        delete ServerEventsRecorder.recordedEvents[groupKey];
        return events.offByMasterKey(ServerEventsRecorder.MASTER_KEY_PREFIX+groupKey);
    }

    static registerEndpoints(serverManager)
    {
        serverManager.app.post('/api/e2e/server-events/record', (request, response) => {
            response.json(ServerEventsRecorder.start(
                serverManager.events,
                String(sc.get(request.body, 'group', '')),
                sc.get(request.body, 'eventNames', []).map(eventName => String(eventName))
            ));
        });
        serverManager.app.get('/api/e2e/server-events/recorded', (request, response) => {
            response.json({events: ServerEventsRecorder.fetchRecorded(
                String(sc.get(request.query, 'group', '')),
                String(sc.get(request.query, 'eventName', ''))
            )});
        });
        Logger.info('[server-events-recorder] Server events recorder endpoints registered.');
    }

}

module.exports.ServerEventsRecorder = ServerEventsRecorder;
