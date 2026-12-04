/**
 *
 * Reldens - Silent Status Servers Probe
 *
 * Server side e2e endpoints for the remote servers statuses: fake other servers on paths of this server whose status
 * route (a POST) records when each request arrives and the keys of its body and query, and never answers (the request
 * ends when its client aborts it), and a request of every server status of the rooms availability (the administration
 * servers list) with only those silent servers as the other servers and the given status timeout, both restored right
 * after it, answering how long it took, when each silent server got its request (milliseconds from the start), the
 * body and query keys of each request and whether each one was reachable, so a spec checks that the statuses are
 * requested together, the silent servers cost one timeout, not one each, and the token travels in the body only.
 *
 */

const { GameConst } = require('../../../lib/game/constants');
const { sc } = require('@reldens/utils');

class SilentStatusServersProbe
{

    static PATH = '/api/e2e/silent-status-servers/';
    static arrivals = {};
    static requestsShapes = {};

    static async fetchStatusesWithSilentServers(serverManager, serversCount, timeoutMs)
    {
        let roomsAvailability = serverManager.roomsAvailability;
        let remoteServersStatus = roomsAvailability.remoteServersStatus;
        let originalServersUrls = roomsAvailability.remoteServersUrls;
        let originalTimeoutMs = remoteServersStatus.timeoutMs;
        let silentServersAddress = serverManager.serverToServerMessengerProps.serverSelfAddress+SilentStatusServersProbe.PATH;
        let createdAt = Date.now();
        let silentServersKeys = [];
        let silentServersUrls = [];
        for(let serverIndex = 0; serverIndex < serversCount; serverIndex++){
            let serverKey = 's'+serverIndex+'-'+createdAt;
            silentServersKeys.push(serverKey);
            silentServersUrls.push(silentServersAddress+serverKey);
        }
        SilentStatusServersProbe.arrivals = {};
        SilentStatusServersProbe.requestsShapes = {};
        roomsAvailability.remoteServersUrls = silentServersUrls;
        remoteServersStatus.timeoutMs = timeoutMs;
        let startedAt = Date.now();
        let statuses = await roomsAvailability.fetchServersStatuses();
        let elapsedMs = Date.now() - startedAt;
        roomsAvailability.remoteServersUrls = originalServersUrls;
        remoteServersStatus.timeoutMs = originalTimeoutMs;
        let result = {elapsedMs, arrivalsMs: [], reachable: [], requestsShapes: []};
        for(let serverKey of silentServersKeys){
            delete remoteServersStatus.statusesByServer[silentServersAddress+serverKey];
            if(sc.hasOwn(SilentStatusServersProbe.arrivals, serverKey)){
                result.arrivalsMs.push(SilentStatusServersProbe.arrivals[serverKey] - startedAt);
                result.requestsShapes.push(SilentStatusServersProbe.requestsShapes[serverKey]);
            }
        }
        for(let status of statuses){
            if(!status.isSelf){
                result.reachable.push(status.isReachable);
            }
        }
        return result;
    }

    static registerEndpoints(serverManager)
    {
        let app = serverManager.app;
        app.post(SilentStatusServersProbe.PATH+':key'+GameConst.ROUTE_PATHS.SERVER_STATUS, (request, response) => {
            SilentStatusServersProbe.arrivals[String(request.params.key)] = Date.now();
            SilentStatusServersProbe.requestsShapes[String(request.params.key)] = {
                bodyKeys: Object.keys(sc.get(request, 'body', {}) || {}).sort(),
                queryKeys: Object.keys(request.query)
            };
            request.on('close', () => response.end());
        });
        app.post('/api/e2e/silent-status-servers/fetch', async (request, response) => {
            response.json(await SilentStatusServersProbe.fetchStatusesWithSilentServers(
                serverManager,
                Number(sc.get(request.body, 'serversCount', 1)),
                Number(sc.get(request.body, 'timeoutMs', GameConst.HEALTH.DEFAULTS.REMOTE_STATUS_TIMEOUT_MS))
            ));
        });
    }

}

module.exports.SilentStatusServersProbe = SilentStatusServersProbe;
