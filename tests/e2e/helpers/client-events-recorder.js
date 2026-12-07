/**
 *
 * Reldens - Client Events Recorder
 *
 * Records the client events given by name on the game manager events of a page, so a spec proves a client event fired
 * exactly once with the same data on each path: startBeforeLogin adds an init script whose DOMContentLoaded listener is
 * registered before the one of the theme index (that one starts the client and shows the login), so it listens on
 * window.reldens (set when the bundle runs) before any scene join; start listens on the running game manager. A
 * listener is added once per event name and page, and every emit is stored on the page with its arguments summarized:
 * the game manager with the room name of its active room events at the emit time, a value kept as it is, an object by
 * its first identifier value (room name, name, id, session id or key), and an object without one by the summary of each
 * of its own properties. Only listeners are added, the events are never emitted. The emits of several events are read
 * per event in the given order, so a spec proves each path fires its own event and none of the others.
 *
 */

class ClientEventsRecorder
{

    static IDENTIFIER_KEYS = ['roomName', 'name', 'id', 'sessionId', 'key'];

    static installRecorder = (recorderOptions) => {
        let identify = (value) => {
            if(window.reldens && value === window.reldens){
                return 'gameManager:'+(window.reldens.activeRoomEvents ? window.reldens.activeRoomEvents.roomName : '');
            }
            if(null === value || 'object' !== typeof value){
                return 'function' === typeof value ? 'function' : value;
            }
            return recorderOptions.identifierKeys
                .filter(key => value[key] && 'object' !== typeof value[key])
                .map(key => key+':'+value[key])
                .shift() || 'object';
        };
        let summarize = (value) => {
            if('object' !== identify(value)){
                return identify(value);
            }
            let summary = {};
            for(let propertyKey of Object.keys(value)){
                summary[propertyKey] = identify(value[propertyKey]);
            }
            return summary;
        };
        let listen = () => {
            if(!window.e2eClientEvents){
                window.e2eClientEvents = {};
            }
            for(let eventName of recorderOptions.eventNames){
                if(window.e2eClientEvents[eventName]){
                    continue;
                }
                window.e2eClientEvents[eventName] = [];
                window.reldens.events.on(eventName, (...eventArguments) => {
                    window.e2eClientEvents[eventName].push(eventArguments.map(summarize));
                });
            }
        };
        if(recorderOptions.isBeforeLogin){
            window.addEventListener('DOMContentLoaded', listen);
            return;
        }
        listen();
    };

    static async startBeforeLogin(page, eventNames)
    {
        await page.addInitScript(ClientEventsRecorder.installRecorder, {
            eventNames,
            identifierKeys: ClientEventsRecorder.IDENTIFIER_KEYS,
            isBeforeLogin: true
        });
    }

    static async start(page, eventNames)
    {
        await page.evaluate(ClientEventsRecorder.installRecorder, {
            eventNames,
            identifierKeys: ClientEventsRecorder.IDENTIFIER_KEYS,
            isBeforeLogin: false
        });
    }

    static async fetchRecorded(page, eventName)
    {
        return page.evaluate(
            (recordedEventName) => window.e2eClientEvents && window.e2eClientEvents[recordedEventName]
                ? window.e2eClientEvents[recordedEventName]
                : [],
            eventName
        );
    }

    static async fetchRecordedByEvent(page, eventNames)
    {
        let recordedByEvent = [];
        for(let eventName of eventNames){
            recordedByEvent.push(await ClientEventsRecorder.fetchRecorded(page, eventName));
        }
        return recordedByEvent;
    }

    static async clear(page)
    {
        await page.evaluate(() => {
            for(let eventName of Object.keys(window.e2eClientEvents || {})){
                window.e2eClientEvents[eventName] = [];
            }
        });
    }

}

module.exports.ClientEventsRecorder = ClientEventsRecorder;
