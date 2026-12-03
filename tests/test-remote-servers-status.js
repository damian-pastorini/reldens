/**
 *
 * Reldens - Test Remote Servers Status
 *
 */

const { BaseTest } = require('./base-test');
const { RemoteServersStatus } = require('../lib/game/server/health/remote-servers-status');
const { ServerStatusRoute } = require('../lib/game/server/health/server-status-route');
const { ExpiringHmacToken } = require('../lib/game/server/expiring-hmac-token');
const { GameConst } = require('../lib/game/constants');
const { sc } = require('@reldens/utils');

class TestRemoteServersStatus extends BaseTest
{

    constructor(config)
    {
        super(config);
        this.remoteServerUrl = 'http://localhost:8090';
        this.remoteUsageReport = {
            blockingEnabled: true,
            isOverloaded: true,
            isBlocking: true,
            exceededLimits: ['maxMemoryPercent'],
            limits: {maxMemoryPercent: 90, maxCpuPercent: 90, maxEventLoopDelayMs: 1000},
            usage: {memoryPercent: 94.2}
        };
    }

    createStatusRoute(remoteSecret)
    {
        return new ServerStatusRoute({
            serverHealthMonitor: {usageReport: this.remoteUsageReport},
            expiringHmacToken: new ExpiringHmacToken({secret: remoteSecret})
        });
    }

    answerStatusRequest(serverStatusRoute, request)
    {
        let statusCode = 200;
        let responseBody = false;
        let res = {
            status: (sentStatusCode) => {
                statusCode = sentStatusCode;
                return res;
            },
            json: (sentBody) => responseBody = sentBody
        };
        serverStatusRoute.handle(Object.assign({ip: ''}, request), res);
        return {ok: 200 === statusCode, status: statusCode, json: async () => responseBody};
    }

    answerStatusRequests(serverStatusRoute, requests)
    {
        let statuses = [];
        for(let request of requests){
            statuses.push(this.answerStatusRequest(serverStatusRoute, request).status);
        }
        return statuses;
    }

    createRemoteServerFetch(serverStatusRoute, sentRequests)
    {
        return async (requestUrl, options) => {
            let body = sc.parseJson(options.body);
            sentRequests.push({requestUrl, method: options.method, headers: options.headers, body});
            return this.answerStatusRequest(serverStatusRoute, {body});
        };
    }

    createRemoteServersStatus(localSecret, fetchCallback)
    {
        return new RemoteServersStatus({
            expiringHmacToken: new ExpiringHmacToken({secret: localSecret}),
            timeoutMs: 3000,
            cacheMs: 5000,
            fetchCallback
        });
    }

    async testTheSignedRequestReturnsTheRemoteUsageReport()
    {
        await this.test('the status is a POST with the nonce and the token only in its JSON body and returns the remote usage report', async () => {
            let sentRequests = [];
            let remoteServersStatus = this.createRemoteServersStatus(
                'shared-secret',
                this.createRemoteServerFetch(this.createStatusRoute('shared-secret'),sentRequests)
            );
            let serverStatus = await remoteServersStatus.fetchStatus(this.remoteServerUrl);
            this.assert.deepStrictEqual(
                [
                    [serverStatus.isReachable, serverStatus.isSelf, serverStatus.error, serverStatus.usageReport],
                    sentRequests.map(sentRequest => [sentRequest.requestUrl, sentRequest.method, sentRequest.headers]),
                    Object.keys([...sentRequests].shift().body)
                ],
                [
                    [true, false, '', this.remoteUsageReport],
                    [[
                        this.remoteServerUrl+GameConst.ROUTE_PATHS.SERVER_STATUS,
                        'POST',
                        {'Content-Type': 'application/json'}
                    ]],
                    ['nonce', 'token']
                ]
            );
        });
    }

    async testTheRequestSignedWithAnotherSecretIsRejected()
    {
        await this.test('the status signed with a different secret is rejected and the server is not reachable', async () => {
            let remoteServersStatus = this.createRemoteServersStatus(
                'local-secret',
                this.createRemoteServerFetch(this.createStatusRoute('remote-secret'), [])
            );
            let serverStatus = await remoteServersStatus.fetchStatus(this.remoteServerUrl);
            this.assert.strictEqual(serverStatus.isReachable, false);
            this.assert.strictEqual(serverStatus.usageReport, false);
            this.assert.strictEqual(serverStatus.error, 'Status request failed with status 403.');
        });
    }

    async testATokenOfAnotherRouteIsRejectedByTheStatusRoute()
    {
        await this.test('a token signed for the disconnection route with the same nonce is rejected by the status route', async () => {
            let hmacToken = new ExpiringHmacToken({secret: 'shared-secret'});
            let expiresAt = Date.now()+GameConst.SIGNED_TOKENS.SERVER_STATUS_EXPIRATION;
            let disconnectToken = hmacToken.generate([GameConst.ROUTE_PATHS.DISCONNECT_USER, 'nonce-1'], expiresAt);
            let statusToken = hmacToken.generate([GameConst.HEALTH.STATUS_TOKEN_VALUE, 'nonce-1'], expiresAt);
            this.assert.deepStrictEqual(
                this.answerStatusRequests(this.createStatusRoute('shared-secret'), [
                    {body: {nonce: 'nonce-1', token: disconnectToken}},
                    {body: {nonce: 'nonce-1', token: statusToken}}
                ]),
                [403, 200]
            );
        });
    }

    async testTheStatusRouteAnswersEachValidTokenOnce()
    {
        await this.test('the status route refuses no body, a non string, expired, replayed or changed nonce token, and marks only the answered ones used', async () => {
            let hmacToken = new ExpiringHmacToken({secret: 'shared-secret'});
            let serverStatusRoute = this.createStatusRoute('shared-secret');
            let expiresAt = Date.now()+GameConst.SIGNED_TOKENS.SERVER_STATUS_EXPIRATION;
            let statusValue = GameConst.HEALTH.STATUS_TOKEN_VALUE;
            let validToken = hmacToken.generate([statusValue, 'nonce-1'], expiresAt);
            let freshToken = hmacToken.generate([statusValue, 'nonce-2'], expiresAt);
            let validRequest = {body: {nonce: 'nonce-1', token: validToken}};
            this.assert.deepStrictEqual(
                [
                    this.answerStatusRequests(serverStatusRoute, [
                        {},
                        {body: {nonce: 'nonce-1', token: 123}},
                        {body: {nonce: 'nonce-3', token: hmacToken.generate([statusValue, 'nonce-3'], Date.now() - 1)}},
                        {body: {nonce: 'nonce-2', token: validToken}},
                        validRequest,
                        validRequest,
                        {body: {nonce: 'nonce-2', token: freshToken}}
                    ]),
                    Object.keys(serverStatusRoute.expiringHmacToken.usedTokens)
                ],
                [[403, 403, 403, 403, 200, 403, 200], [validToken, freshToken]]
            );
        });
    }

    async testTokensWithTheSameExpirationAndDifferentNoncesAreBothAnswered()
    {
        await this.test('two status tokens with the same expiration and different nonces are both answered', async () => {
            let hmacToken = new ExpiringHmacToken({secret: 'shared-secret'});
            let expiresAt = Date.now()+GameConst.SIGNED_TOKENS.SERVER_STATUS_EXPIRATION;
            let firstToken = hmacToken.generate([GameConst.HEALTH.STATUS_TOKEN_VALUE, 'nonce-a'], expiresAt);
            let secondToken = hmacToken.generate([GameConst.HEALTH.STATUS_TOKEN_VALUE, 'nonce-b'], expiresAt);
            this.assert.deepStrictEqual(
                this.answerStatusRequests(this.createStatusRoute('shared-secret'), [
                    {body: {nonce: 'nonce-a', token: firstToken}},
                    {body: {nonce: 'nonce-b', token: secondToken}}
                ]),
                [200, 200]
            );
        });
    }

    async testEveryStatusRequestSendsItsOwnNonce()
    {
        await this.test('every status request sends its own nonce and its token validates only with that nonce', async () => {
            let sentRequests = [];
            let remoteFetch = this.createRemoteServerFetch(this.createStatusRoute('shared-secret'),sentRequests);
            let reachableStatuses = [];
            for(let remoteServersStatus of [
                this.createRemoteServersStatus('shared-secret', remoteFetch),
                this.createRemoteServersStatus('shared-secret', remoteFetch)
            ]){
                reachableStatuses.push((await remoteServersStatus.fetchStatus(this.remoteServerUrl)).isReachable);
            }
            let hmacToken = new ExpiringHmacToken({secret: 'shared-secret'});
            let statusValue = GameConst.HEALTH.STATUS_TOKEN_VALUE;
            let firstBody = [...sentRequests].shift().body;
            let secondBody = [...sentRequests].pop().body;
            let now = Date.now();
            this.assert.deepStrictEqual(
                [
                    reachableStatuses,
                    firstBody.nonce === secondBody.nonce,
                    hmacToken.validate([statusValue, firstBody.nonce], firstBody.token, now),
                    hmacToken.validate([statusValue, secondBody.nonce], firstBody.token, now),
                    hmacToken.validate([statusValue, secondBody.nonce], secondBody.token, now),
                    hmacToken.validate([statusValue, firstBody.nonce], secondBody.token, now)
                ],
                [[true, true], false, true, false, true, false]
            );
        });
    }

    async testTheRequestErrorMakesTheServerNotReachable()
    {
        await this.test('a status request that fails or times out makes the server not reachable', async () => {
            let remoteServersStatus = this.createRemoteServersStatus(
                'shared-secret',
                () => Promise.reject({message: 'The operation was aborted due to timeout'})
            );
            let serverStatus = await remoteServersStatus.fetchStatus(this.remoteServerUrl);
            this.assert.strictEqual(serverStatus.isReachable, false);
            this.assert.strictEqual(serverStatus.error, 'Status request error: The operation was aborted due to timeout');
        });
    }

    async testTheStatusIsNotRequestedWithoutTheSecret()
    {
        await this.test('the status is not requested when the signed tokens secret is empty', async () => {
            let sentRequests = [];
            let remoteServersStatus = this.createRemoteServersStatus(
                '',
                this.createRemoteServerFetch(this.createStatusRoute('shared-secret'),sentRequests)
            );
            let serverStatus = await remoteServersStatus.fetchStatus(this.remoteServerUrl);
            this.assert.strictEqual(serverStatus.isReachable, false);
            this.assert.strictEqual(sentRequests.length, 0);
        });
    }

    async testTheStatusIsCachedForTheCacheTime()
    {
        await this.test('the status of a server is requested once within the cache time', async () => {
            let sentRequests = [];
            let remoteServersStatus = this.createRemoteServersStatus(
                'shared-secret',
                this.createRemoteServerFetch(this.createStatusRoute('shared-secret'),sentRequests)
            );
            await Promise.all([
                remoteServersStatus.fetchStatus(this.remoteServerUrl),
                remoteServersStatus.fetchStatus(this.remoteServerUrl)
            ]);
            await remoteServersStatus.fetchStatus(this.remoteServerUrl);
            this.assert.strictEqual(sentRequests.length, 1);
        });
    }

    async testTheStatusesOfSeveralServersAreRequestedTogether()
    {
        await this.test('the statuses of several servers are all requested before any answer, keyed by server and once each (ISSUE #543)', async () => {
            let secondServerUrl = 'http://localhost:8100';
            let sentRequests = [];
            let startedWhenAnswered = [];
            let remoteFetch = this.createRemoteServerFetch(this.createStatusRoute('shared-secret'),sentRequests);
            let remoteServersStatus = this.createRemoteServersStatus('shared-secret', async (requestUrl, options) => {
                let response = remoteFetch(requestUrl, options);
                await Promise.resolve();
                startedWhenAnswered.push(sentRequests.length);
                return await response;
            });
            let statusesByServer = await remoteServersStatus.fetchStatuses(
                [this.remoteServerUrl, secondServerUrl, this.remoteServerUrl]
            );
            this.assert.deepStrictEqual(
                [
                    Object.keys(statusesByServer),
                    Object.values(statusesByServer).map(serverStatus => [serverStatus.serverUrl, serverStatus.isReachable]),
                    startedWhenAnswered,
                    await remoteServersStatus.fetchStatuses([])
                ],
                [
                    [this.remoteServerUrl, secondServerUrl],
                    [[this.remoteServerUrl, true], [secondServerUrl, true]],
                    [2, 2],
                    {}
                ]
            );
        });
    }

}

module.exports.TestRemoteServersStatus = TestRemoteServersStatus;
