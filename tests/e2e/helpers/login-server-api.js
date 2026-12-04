/**
 *
 * Reldens - Login Server Api
 *
 * HTTP client for the e2e endpoints registered by LoginServerState: the overloaded server, the created rooms, the
 * unavailable rooms, the rooms origin validation, the other server of a multi-server setup, the disconnection of the
 * users on a server change switched off or on, the signed tokens secret
 * (another one set, the server one restored) and the signed disconnection
 * (the disconnect route path, the address of the server under test and the username) and server status tokens, and the
 * server usage report read from the e2e endpoint (the rate limited server status route is exhausted by the route limits
 * spec on the same address); the fake disconnect servers set by their answer modes and the sessions check (held on several servers, run, with its
 * users load failing or held, the held one released and its logged errors read), and the stored login count of the
 * user raised by one (a newer login elsewhere) held for the spec group or run (ServersSignedRequestsState).
 *
 */

const { expect } = require('@playwright/test');
const { SecurityApi } = require('./security-api');
const { E2eSeedAndRestoreApi } = require('./e2e-seed-and-restore-api');

class LoginServerApi
{

    static SIGNED_TOKENS_SECRET_PATH = '/api/e2e/login-server/signed-tokens-secret';
    static OTHER_SIGNED_TOKENS_SECRET = 'e2e-another-signed-tokens-secret';
    static STALE_SESSIONS_CHECK_ERRORS = [
        'Stale sessions check users load error.',
        'Outdated session end error, the next users are still checked.'
    ];

    static async setServerOverloaded(gameConfig, isOverloaded, monitorOptions = {})
    {
        return await SecurityApi.request(
            gameConfig,
            'POST',
            '/api/e2e/login-server/overloaded',
            {isOverloaded, ...monitorOptions}
        );
    }

    static async isRoomCreated(gameConfig, roomName)
    {
        return (await SecurityApi.request(
            gameConfig,
            'GET',
            '/api/e2e/login-server/room-created?roomName='+encodeURIComponent(roomName)
        )).isCreated;
    }

    static async fetchUsageReport(gameConfig)
    {
        return await SecurityApi.request(gameConfig, 'GET', '/api/e2e/login-server/usage-report');
    }

    static async setRoomsOrigin(gameConfig, roomsOrigin)
    {
        return await SecurityApi.request(gameConfig, 'POST', '/api/e2e/login-server/rooms-origin', roomsOrigin);
    }

    static async setDisconnectUsersOnServerChange(gameConfig, enabled)
    {
        return (await SecurityApi.request(
            gameConfig,
            'POST',
            '/api/e2e/login-server/disconnect-on-server-change',
            {enabled}
        )).enabled;
    }

    static async setOtherServer(gameConfig, serverUrl, disconnectUsersOnServerChange)
    {
        return await SecurityApi.request(
            gameConfig,
            'POST',
            '/api/e2e/login-server/other-server',
            {serverUrl, disconnectUsersOnServerChange}
        );
    }

    static async setSignedTokensSecret(gameConfig, isOtherSecret)
    {
        await SecurityApi.request(
            gameConfig,
            'POST',
            LoginServerApi.SIGNED_TOKENS_SECRET_PATH,
            isOtherSecret ? {secret: LoginServerApi.OTHER_SIGNED_TOKENS_SECRET} : {}
        );
    }

    static async setOtherServers(gameConfig, serversUrls, disconnectUsersOnServerChange)
    {
        return await SecurityApi.request(
            gameConfig,
            'POST',
            '/api/e2e/login-server/other-server',
            {serversUrls, disconnectUsersOnServerChange}
        );
    }

    static async fetchOtherServerHits(gameConfig)
    {
        return (await SecurityApi.request(gameConfig, 'GET', '/api/e2e/login-server/other-server-hits')).hits;
    }

    static async fetchOtherServersHits(gameConfig)
    {
        let {hits, answerHits} = await SecurityApi.request(gameConfig, 'GET', '/api/e2e/login-server/other-server-hits');
        return {hits, answerHits};
    }

    static async setFakeDisconnectServers(serverConfig, group, modes, keepCurrentServers, disconnectUsersOnServerChange = true)
    {
        return await SecurityApi.request(serverConfig, 'POST', '/api/e2e/login-server/fake-disconnect-servers', {
            group,
            modes,
            keepCurrentServers,
            disconnectUsersOnServerChange
        });
    }

    static async checkStaleSessions(serverConfig, group, run)
    {
        return (await SecurityApi.request(serverConfig, 'POST', '/api/e2e/login-server/stale-sessions-check', {
            group,
            run
        })).closedUsernames;
    }

    static async holdStaleSessionsChecks(serversConfigs, group)
    {
        for(let serverConfig of serversConfigs){
            await LoginServerApi.checkStaleSessions(serverConfig, group, false);
        }
    }

    static async raiseStoredLoginCount(gameConfig, group)
    {
        let [storedUser] = await E2eSeedAndRestoreApi.loadRows(gameConfig, 'users', {username: gameConfig.e2eUsername});
        await E2eSeedAndRestoreApi.updateWithPreserve(
            gameConfig,
            group,
            'users',
            {username: gameConfig.e2eUsername},
            {login_count: Number(storedUser.login_count) + 1}
        );
    }

    static async failUserDisconnection(serverConfig, group, username, rejects)
    {
        let failure = await SecurityApi.request(serverConfig, 'POST', '/api/e2e/login-server/failed-user-disconnection', {
            group,
            username,
            rejects
        });
        expect(failure.username, 'The user disconnection of '+username+' fails: '+failure.error).toBe(username);
    }

    static async fetchStaleSessionsCheckErrors(gameConfig)
    {
        let {loggedErrors} = await SecurityApi.request(gameConfig, 'GET', '/api/e2e/login-server/fake-disconnect-state');
        return loggedErrors.filter(loggedError => LoginServerApi.STALE_SESSIONS_CHECK_ERRORS.some(
            checkError => loggedError.includes(checkError)
        ));
    }

    static async releaseStaleSessionsCheck(serverConfig)
    {
        let released = await SecurityApi.request(serverConfig, 'POST', '/api/e2e/login-server/stale-sessions-check/release', {});
        expect(released.closedUsernames, 'The held sessions check is released: '+released.error).toBeDefined();
        return released.closedUsernames;
    }

    static async fetchActiveSessionsCount(gameConfig, username)
    {
        return (await LoginServerApi.fetchActiveSessions(gameConfig, username)).count;
    }

    static async fetchActiveSessions(gameConfig, username)
    {
        return await SecurityApi.request(
            gameConfig,
            'GET',
            '/api/e2e/login-server/active-sessions?username='+encodeURIComponent(username)
        );
    }

    static async fetchPlayersInRoom(gameConfig, roomName, playerName)
    {
        return (await SecurityApi.request(
            gameConfig,
            'GET',
            '/api/e2e/login-server/players-in-room?roomName='+encodeURIComponent(roomName)
            +'&playerName='+encodeURIComponent(playerName)
        )).count;
    }

    static async runGuestsCleanup(gameConfig, olderThanTime)
    {
        return (await SecurityApi.request(gameConfig, 'POST', '/api/e2e/login-server/guests-cleanup', {olderThanTime})).deleted;
    }

    static async fetchSignedToken(gameConfig, values, expiresAt)
    {
        return (await SecurityApi.request(gameConfig, 'POST', '/api/e2e/login-server/signed-token', {values, expiresAt})).token;
    }

    static async fetchDisconnectRequest(gameConfig, username, expiresAt)
    {
        return (await SecurityApi.request(
            gameConfig,
            'POST',
            '/api/e2e/login-server/disconnect-request',
            {username, expiresAt}
        )).requestBody;
    }

    static async fetchStatusToken(gameConfig, statusValue, nonce, expiresAt)
    {
        return await LoginServerApi.fetchSignedToken(gameConfig, [statusValue, nonce], expiresAt);
    }

}

module.exports.LoginServerApi = LoginServerApi;
