/**
 *
 * Reldens - Servers Signed Requests State
 *
 * Server side e2e endpoints for the signed requests between the servers of a multi-server setup: the signed tokens
 * secret of the server, of the logged users keys of its rooms usage and of every signed server to server messenger
 * (chat relay, deleted rooms close, teams and clans sync; the given one, or the server one again with none), the
 * shared rooms servers addresses and the other servers of the user disconnection and of those messengers listed again
 * from the reloaded rooms servers, the other servers the rooms availability asks for their status (listed again from the
 * current rooms servers like the server start does, with the cached statuses dropped) and the cached statuses (their
 * cache time, the cached ones expired, a status requested so it is cached); the fake servers a login or a room join
 * asks to disconnect the user, one route of this server per answer mode (a refused connection on a closed port, a
 * timeout, a 404 page, a 502 and a 503 proxy page, a 403 IP guard text, a 429 limiter text, a 2xx not JSON, a 2xx JSON
 * without a boolean isSuccess, the Reldens not logged, logged out and refused answers, the refusal also with a 500
 * status) set as the other servers of the user disconnection, after its current ones or alone (restored by the
 * LoginServerState reset), counting the requests of each mode and recording the errors logged for the spec group; and
 * the sessions check (closeStaleSessions) held for the spec group, so its interval never runs during a test, and run
 * on request, also with its stored users load failing or held until the release (so a spec acts while the check waits
 * on that load), and the user disconnection of one username throwing or answering false (so a check ending several
 * users meets one failed end), with the LoginCountUpdateHold endpoints registered next to them. The reset restores all of them before every test and clears the loopback addresses counters of every
 * route limiter, since the other servers of a test run call the limited routes (disconnect user, server status) from
 * the loopback address.
 *
 */

const { EventEmitter, once } = require('events');
const { ipKeyGenerator } = require('express-rate-limit');
const { ServerUrlMatcher } = require('../../../lib/game/server-url-matcher');
const { GameConst } = require('../../../lib/game/constants');
const { LiveObjectsOverrides } = require('./live-objects-overrides');
const { LoginCountUpdateHold } = require('./login-count-update-hold');
const { ErrorManager, Logger, sc } = require('@reldens/utils');

class ServersSignedRequestsState
{

    static LOOPBACK_ADDRESSES = ['127.0.0.1', '::1', '::ffff:127.0.0.1'];
    static SIGNED_MESSENGERS_PATHS = [
        ['chat', 'package', 'privateMessageRelay'],
        ['rooms', 'package', 'deletedRoomsCrossServerClose'],
        ['teams', 'package', 'teamCrossServerStateSync'],
        ['teams', 'package', 'clanCrossServerStateSync']
    ];
    static signedTokensSecret = '';
    static remoteServersUrls = [];
    static statusCacheMs = 0;
    static FAKE_DISCONNECT_PATH = '/api/e2e/security/fake-disconnect/';
    static REFUSED_CONNECTION_MODE = 'refused-connection';
    static REFUSED_CONNECTION_URL = 'http://127.0.0.1:9';
    static FAKE_DISCONNECT_ANSWERS = {
        'timeout': {status: 200, json: {isSuccess: true, wasLogged: false}, delayMs: GameConst.SERVERS_SYNC.REQUEST_TIMEOUT_MS * 3},
        'not-found-page': {status: 404, type: 'html', body: 'Not Found'},
        'proxy-502': {status: 502, type: 'html', body: '502 Bad Gateway'},
        'proxy-503': {status: 503, type: 'html', body: '503 Service Unavailable'},
        'ip-guard-403': {status: 403, type: 'text', body: 'Forbidden'},
        'limiter-429': {status: 429, type: 'text', body: 'Too many requests, please try again later.'},
        'ok-not-json': {status: 200, type: 'text', body: 'OK'},
        'ok-string-success': {status: 200, json: {isSuccess: 'true', wasLogged: false}},
        'ok-missing-success': {status: 200, json: {wasLogged: false}},
        'not-logged': {status: 200, json: {isSuccess: true, wasLogged: false}},
        'logged-out': {status: 200, json: {isSuccess: true, wasLogged: true}},
        'refused': {status: 200, json: {isSuccess: false}},
        'refused-500': {status: 500, json: {isSuccess: false}}
    };
    static fakeDisconnectHits = {};
    static heldStaleSessionsCheck = false;
    static staleSessionsLoadRelease = new EventEmitter();
    static loggedErrors = [];
    static errorsRecorder = false;

    static recordLoggedErrors(groupKey)
    {
        ServersSignedRequestsState.loggedErrors = [];
        if(ServersSignedRequestsState.errorsRecorder === Logger.error){
            return true;
        }
        let loggerError = Logger.error;
        ServersSignedRequestsState.errorsRecorder = (...logArguments) => {
            ServersSignedRequestsState.loggedErrors.push(logArguments.map(logArgument => String(logArgument)).join(' '));
            return loggerError.apply(Logger, logArguments);
        };
        return LiveObjectsOverrides.changeProperty(groupKey, Logger, 'error', ServersSignedRequestsState.errorsRecorder, false);
    }

    static setFakeDisconnectServers(serverManager, groupKey, modes, keepCurrentServers, disconnectUsersOnServerChange)
    {
        let userDisconnection = serverManager.loginManager.userDisconnection;
        let fakeBaseUrl = serverManager.serverToServerMessengerProps.serverSelfAddress+ServersSignedRequestsState.FAKE_DISCONNECT_PATH;
        let fakeServersUrls = modes.map(mode => ServersSignedRequestsState.REFUSED_CONNECTION_MODE === mode
            ? ServersSignedRequestsState.REFUSED_CONNECTION_URL
            : fakeBaseUrl+mode
        );
        userDisconnection.otherServersUrls = [...(keepCurrentServers ? userDisconnection.otherServersUrls : []), ...fakeServersUrls];
        userDisconnection.disconnectUsersOnServerChange = disconnectUsersOnServerChange;
        ServersSignedRequestsState.fakeDisconnectHits = {};
        ServersSignedRequestsState.recordLoggedErrors(groupKey);
        return {serversUrls: fakeServersUrls, otherServersUrls: [...userDisconnection.otherServersUrls]};
    }

    static answerAsFakeDisconnectServer(request, response)
    {
        let mode = String(request.params.mode);
        let fakeAnswer = sc.get(ServersSignedRequestsState.FAKE_DISCONNECT_ANSWERS, mode, false);
        if(!fakeAnswer){
            return response.status(404).json({error: 'Unknown fake disconnect mode.'});
        }
        ServersSignedRequestsState.fakeDisconnectHits[mode] = sc.get(ServersSignedRequestsState.fakeDisconnectHits, mode, 0) + 1;
        let respond = () => fakeAnswer.json
            ? response.status(fakeAnswer.status).json(fakeAnswer.json)
            : response.status(fakeAnswer.status).type(fakeAnswer.type).send(fakeAnswer.body);
        if(fakeAnswer.delayMs){
            setTimeout(respond, fakeAnswer.delayMs);
            return false;
        }
        return respond();
    }

    static async checkStaleSessions(serverManager, groupKey, run)
    {
        let userDisconnection = serverManager.loginManager.userDisconnection;
        let closeStaleSessions = Object.getPrototypeOf(userDisconnection).closeStaleSessions;
        LiveObjectsOverrides.changeProperty(groupKey, userDisconnection, 'closeStaleSessions', async () => [], false);
        let usersRepository = userDisconnection.usersManager.usersRepository;
        let load = usersRepository.load;
        if('failedLoad' === run){
            LiveObjectsOverrides.overrideMethod(groupKey, usersRepository, 'load', {
                callsKey: 'staleSessionsUsersLoad',
                failuresCount: 1,
                rejects: true,
                delayMs: 0
            });
        }
        if('heldLoad' === run){
            LiveObjectsOverrides.changeProperty(groupKey, usersRepository, 'load', async (...loadArguments) => {
                await once(ServersSignedRequestsState.staleSessionsLoadRelease, 'release');
                return await load.apply(usersRepository, loadArguments);
            }, false);
            ServersSignedRequestsState.heldStaleSessionsCheck = closeStaleSessions.call(userDisconnection);
            return {closedUsernames: [], isHeld: true};
        }
        return {closedUsernames: false === run ? [] : await closeStaleSessions.call(userDisconnection)};
    }

    static failUserDisconnection(serverManager, groupKey, username, rejects)
    {
        ServersSignedRequestsState.recordLoggedErrors(groupKey);
        let userDisconnection = serverManager.loginManager.userDisconnection;
        let disconnectUserFromEveryRoom = userDisconnection.disconnectUserFromEveryRoom;
        LiveObjectsOverrides.changeProperty(groupKey, userDisconnection, 'disconnectUserFromEveryRoom', async (userModel, ...disconnectArguments) => {
            if(username !== sc.get(userModel, 'username', '')){
                return await disconnectUserFromEveryRoom.call(userDisconnection, userModel, ...disconnectArguments);
            }
            return rejects ? ErrorManager.error('E2E forced user disconnection failure.') : false;
        }, false);
        return {username, rejects};
    }

    static async releaseStaleSessionsCheck()
    {
        if(!ServersSignedRequestsState.heldStaleSessionsCheck){
            return {error: 'No held sessions check.'};
        }
        ServersSignedRequestsState.staleSessionsLoadRelease.emit('release');
        let closedUsernames = await ServersSignedRequestsState.heldStaleSessionsCheck;
        ServersSignedRequestsState.heldStaleSessionsCheck = false;
        return {closedUsernames};
    }

    static registerFakeDisconnectEndpoints(serverManager)
    {
        let app = serverManager.app;
        app.post(ServersSignedRequestsState.FAKE_DISCONNECT_PATH+':mode'+GameConst.ROUTE_PATHS.DISCONNECT_USER, (request, response) => {
            ServersSignedRequestsState.answerAsFakeDisconnectServer(request, response);
        });
        app.post('/api/e2e/login-server/fake-disconnect-servers', (request, response) => {
            response.json(ServersSignedRequestsState.setFakeDisconnectServers(
                serverManager,
                sc.get(request.body, 'group', ''),
                sc.get(request.body, 'modes', []),
                true === sc.get(request.body, 'keepCurrentServers', false),
                true === sc.get(request.body, 'disconnectUsersOnServerChange', true)
            ));
        });
        app.get('/api/e2e/login-server/fake-disconnect-state', (request, response) => {
            response.json({hits: ServersSignedRequestsState.fakeDisconnectHits, loggedErrors: ServersSignedRequestsState.loggedErrors});
        });
        app.post('/api/e2e/login-server/stale-sessions-check', async (request, response) => {
            response.json(await ServersSignedRequestsState.checkStaleSessions(
                serverManager,
                sc.get(request.body, 'group', ''),
                sc.get(request.body, 'run', false)
            ));
        });
        app.post('/api/e2e/login-server/failed-user-disconnection', (request, response) => {
            response.json(ServersSignedRequestsState.failUserDisconnection(
                serverManager,
                sc.get(request.body, 'group', ''),
                String(sc.get(request.body, 'username', '')),
                true === sc.get(request.body, 'rejects', false)
            ));
        });
        LoginCountUpdateHold.registerEndpoints(serverManager);
        app.post('/api/e2e/login-server/stale-sessions-check/release', async (request, response) => {
            response.json(await ServersSignedRequestsState.releaseStaleSessionsCheck());
        });
    }

    static setRemoteServersUrls(serverManager, remoteServersUrls)
    {
        let roomsAvailability = serverManager.roomsAvailability;
        roomsAvailability.remoteServersUrls = remoteServersUrls;
        roomsAvailability.remoteServersStatus.statusesByServer = {};
        roomsAvailability.remoteServersStatus.cacheMs = ServersSignedRequestsState.statusCacheMs;
    }

    static expireStatuses(remoteServersStatus)
    {
        for(let serverUrl of Object.keys(remoteServersStatus.statusesByServer)){
            remoteServersStatus.statusesByServer[serverUrl].requestedAt = Date.now() - remoteServersStatus.cacheMs - 1;
        }
    }

    static async resetLoopbackLimits(serverManager)
    {
        for(let routerLayer of sc.get(serverManager.app.router, 'stack', [])){
            if(!sc.isFunction(routerLayer?.handle?.resetKey)){
                continue;
            }
            await ServersSignedRequestsState.resetLimiterLoopbackKeys(routerLayer.handle);
        }
    }

    static async resetLimiterLoopbackKeys(limiter)
    {
        for(let loopbackAddress of ServersSignedRequestsState.LOOPBACK_ADDRESSES){
            await limiter.resetKey(ipKeyGenerator(loopbackAddress));
        }
    }

    static fetchSignedMessengers(serverManager)
    {
        let featuresList = serverManager.featuresManager.featuresList;
        let messengers = [];
        for(let messengerPath of ServersSignedRequestsState.SIGNED_MESSENGERS_PATHS){
            let messenger = sc.getByPath(featuresList, [...messengerPath], false);
            if(messenger){
                messengers.push(messenger);
            }
        }
        return messengers;
    }

    static setSignedTokensSecret(serverManager, secret)
    {
        serverManager.loginManager.expiringHmacToken.secret = secret;
        serverManager.roomsAvailability.roomsUsageCollector.usersKeysSecret = secret;
        for(let messenger of ServersSignedRequestsState.fetchSignedMessengers(serverManager)){
            messenger.expiringHmacToken.secret = secret;
        }
    }

    static reloadOtherServersUrls(serverManager, roomsServers)
    {
        let serversAddresses = ServerUrlMatcher.fetchServersAddresses(
            roomsServers,
            serverManager.serverToServerMessengerProps.serverSelfAddresses
        );
        Object.assign(serverManager.serverToServerMessengerProps.roomsServers, serversAddresses.addressesByKey);
        serverManager.loginManager.userDisconnection.otherServersUrls = [...serversAddresses.addresses];
        for(let messenger of ServersSignedRequestsState.fetchSignedMessengers(serverManager)){
            messenger.otherServersUrls = [...serversAddresses.addresses];
        }
        return serversAddresses.addresses;
    }

    static async resetAll(serverManager)
    {
        await ServersSignedRequestsState.resetLoopbackLimits(serverManager);
        ServersSignedRequestsState.setSignedTokensSecret(serverManager, ServersSignedRequestsState.signedTokensSecret);
        ServersSignedRequestsState.setRemoteServersUrls(serverManager, [...ServersSignedRequestsState.remoteServersUrls]);
    }

    static registerEndpoints(serverManager)
    {
        ServersSignedRequestsState.signedTokensSecret = serverManager.loginManager.expiringHmacToken.secret;
        ServersSignedRequestsState.remoteServersUrls = [...serverManager.roomsAvailability.remoteServersUrls];
        ServersSignedRequestsState.statusCacheMs = serverManager.roomsAvailability.remoteServersStatus.cacheMs;
        ServersSignedRequestsState.registerFakeDisconnectEndpoints(serverManager);
        let app = serverManager.app;
        app.post('/api/e2e/login-server/signed-tokens-secret', (request, response) => {
            ServersSignedRequestsState.setSignedTokensSecret(
                serverManager,
                String(sc.get(request.body, 'secret', ServersSignedRequestsState.signedTokensSecret))
            );
            response.json({ok: true});
        });
        app.post('/api/e2e/login-server/remote-status', async (request, response) => {
            let remoteServersStatus = serverManager.roomsAvailability.remoteServersStatus;
            remoteServersStatus.cacheMs = Number(sc.get(request.body, 'cacheMs', remoteServersStatus.cacheMs));
            if(true === sc.get(request.body, 'expire', false)){
                ServersSignedRequestsState.expireStatuses(remoteServersStatus);
            }
            let serverUrl = String(sc.get(request.body, 'serverUrl', ''));
            response.json({status: '' === serverUrl ? false : await remoteServersStatus.fetchStatus(serverUrl)});
        });
        app.post('/api/e2e/login-server/remote-servers', (request, response) => {
            let roomsAvailability = serverManager.roomsAvailability;
            ServersSignedRequestsState.setRemoteServersUrls(serverManager, ServerUrlMatcher.fetchServersAddresses(
                roomsAvailability.roomsServers,
                serverManager.serverToServerMessengerProps.serverSelfAddresses
            ).addresses);
            response.json({remoteServersUrls: roomsAvailability.remoteServersUrls});
        });
    }

}

module.exports.ServersSignedRequestsState = ServersSignedRequestsState;
