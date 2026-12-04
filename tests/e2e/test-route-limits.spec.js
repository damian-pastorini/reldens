/**
 *
 * Reldens - Test Route Limits
 *
 * Tests the server status route, a POST with the nonce and the token in its JSON body: refused for the missing,
 * invalid, foreign, expired and disconnection tokens and for a valid token sent with another nonce, the usage report
 * for a valid token (also right after that refusal, a refused request marks nothing used), refused when the same token
 * comes again, and a GET with a valid token in its URL not answered (the 404 of the app, the token still unused); and the per
 * address limiters of the reset password, disconnect user, names check, terms, mailer, firebase, server status and
 * firebase verify routes, exhausted from the local address the browser does not use, with the spoofed forwarding headers
 * ignored.
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { GameRoomJoin } = require('./helpers/game-room-join');
const { DirectFormSubmit } = require('./helpers/direct-form-submit');
const { LoginServerApi } = require('./helpers/login-server-api');
const { PlayerReset } = require('./helpers/player-reset');
const { SecurityApi } = require('./helpers/security-api');
const { GameConst } = require('../../lib/game/constants');
const { FirebaseConst } = require('../../lib/firebase/constants');
const { sc } = require('@reldens/utils');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestRouteLimits
{

    static FORBIDDEN_STATUS = 403;
    static TOKEN_LIFETIME_MS = 60000;
    static SPOOFED_ADDRESS = '10.20.30.40';
    static REPORT_KEYS = ['blockingEnabled', 'exceededLimits', 'isBlocking', 'isOverloaded', 'limits', 'roomsUsage', 'usage'];
    static LIMITED_ROUTES = [
        GameConst.ROUTE_PATHS.DISCONNECT_USER,
        GameConst.ROUTE_PATHS.CHECK_USER_NAME,
        GameConst.ROUTE_PATHS.CHECK_PLAYER_NAME,
        GameConst.ROUTE_PATHS.FIREBASE,
        GameConst.ROUTE_PATHS.MAILER,
        GameConst.ROUTE_PATHS.RESET_PASSWORD,
        GameConst.ROUTE_PATHS.SERVER_STATUS,
        GameConst.ROUTE_PATHS.TERMS_AND_CONDITIONS,
        FirebaseConst.ROUTE_PATHS.VERIFY_ID_TOKEN
    ];

    static async fetchRoute(gameConfig, host, route, headers = {})
    {
        return await fetch(SecurityApi.hostUrl(gameConfig, host)+route, {headers, redirect: 'manual'});
    }

    static async postStatus(gameConfig, body)
    {
        return await fetch(SecurityApi.hostUrl(gameConfig, GameRoomJoin.IPV4_HOST)+GameConst.ROUTE_PATHS.SERVER_STATUS, {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: sc.toJsonString(body),
            redirect: 'manual'
        });
    }

    static async expectUsageReport(gameConfig, body, message)
    {
        let statusResponse = await TestRouteLimits.postStatus(gameConfig, body);
        expect(statusResponse.status, message).toBe(200);
        expect(Object.keys(await statusResponse.json()).sort(), message+': the usage report').toEqual(TestRouteLimits.REPORT_KEYS);
    }

    static async runServerStatusTest(gameConfig)
    {
        let statusRoute = GameConst.ROUTE_PATHS.SERVER_STATUS;
        let nonce = 'e2e-status-nonce-'+Date.now();
        let futureExpiration = Date.now() + TestRouteLimits.TOKEN_LIFETIME_MS;
        let statusValue = GameConst.HEALTH.STATUS_TOKEN_VALUE;
        let otherNonceToken = await LoginServerApi.fetchStatusToken(gameConfig, statusValue, nonce, futureExpiration);
        let rejectedBodies = {
            'no token': {},
            'bad token': {nonce, token: 'not-a-signed-token'},
            foreign: {nonce, token: await LoginServerApi.fetchStatusToken(gameConfig, 'e2e-not-the-status-value', nonce, futureExpiration)},
            expired: {nonce, token: await LoginServerApi.fetchStatusToken(gameConfig, statusValue, nonce, Date.now() - TestRouteLimits.TOKEN_LIFETIME_MS)},
            disconnection: {nonce, token: (await LoginServerApi.fetchDisconnectRequest(gameConfig, statusValue, futureExpiration)).token},
            'valid token with another nonce': {nonce: nonce+'-other', token: otherNonceToken}
        };
        for(let rejectedKey of Object.keys(rejectedBodies)){
            expect((await TestRouteLimits.postStatus(gameConfig, rejectedBodies[rejectedKey])).status, rejectedKey).toBe(
                TestRouteLimits.FORBIDDEN_STATUS
            );
        }
        await TestRouteLimits.expectUsageReport(
            gameConfig,
            {nonce, token: otherNonceToken},
            'The token refused with another nonce answers with its own nonce, a refused request marks nothing used'
        );
        expect(
            (await TestRouteLimits.postStatus(gameConfig, {nonce, token: otherNonceToken})).status,
            'The same token sent again is refused, each token is answered once'
        ).toBe(TestRouteLimits.FORBIDDEN_STATUS);
        let urlNonce = nonce+'-url';
        let urlToken = await LoginServerApi.fetchStatusToken(gameConfig, statusValue, urlNonce, futureExpiration);
        let getResponse = await TestRouteLimits.fetchRoute(
            gameConfig,
            GameRoomJoin.IPV4_HOST,
            statusRoute+'?nonce='+encodeURIComponent(urlNonce)+'&token='+encodeURIComponent(urlToken)
        );
        let getBody = await getResponse.text();
        expect(
            [getResponse.status, getBody.includes('Cannot GET '+statusRoute), getBody.includes('isBlocking')],
            'A GET to the status route, even with a valid token in its URL, is not answered: the 404 of the app, no usage report'
        ).toEqual([404, true, false]);
        await TestRouteLimits.expectUsageReport(gameConfig, {nonce: urlNonce, token: urlToken}, 'The token sent in the GET URL was never used');
    }

    static async runRouteLimitsTest(page, gameConfig)
    {
        await DirectFormSubmit.openPage(page);
        let browserAddress = await page.evaluate(
            async () => (await (await fetch('/api/e2e/security/client-address')).json()).address
        );
        let isBrowserOnIpv4 = browserAddress.includes(GameRoomJoin.IPV4_HOST);
        let limitedHost = isBrowserOnIpv4 ? GameRoomJoin.IPV6_HOST : GameRoomJoin.IPV4_HOST;
        let browserHost = isBrowserOnIpv4 ? GameRoomJoin.IPV4_HOST : GameRoomJoin.IPV6_HOST;
        for(let route of TestRouteLimits.LIMITED_ROUTES){
            await SecurityApi.exhaustRoute(gameConfig, limitedHost, route);
        }
        let spoofedHeaders = {
            'x-forwarded-for': TestRouteLimits.SPOOFED_ADDRESS,
            'x-real-ip': TestRouteLimits.SPOOFED_ADDRESS,
            'x-client-ip': TestRouteLimits.SPOOFED_ADDRESS
        };
        let termsRoute = GameConst.ROUTE_PATHS.TERMS_AND_CONDITIONS;
        expect((await TestRouteLimits.fetchRoute(gameConfig, limitedHost, termsRoute, spoofedHeaders)).status, 'Spoofed').toBe(
            SecurityApi.TOO_MANY_REQUESTS_STATUS
        );
        expect((await TestRouteLimits.fetchRoute(gameConfig, browserHost, termsRoute)).status, 'Another address').toBe(200);
    }

    static run()
    {
        test.describe('Route Limits', () => {
            test.beforeEach(async ({ gameConfig, e2eGroup }) => {
                await PlayerReset.resetAll(gameConfig, e2eGroup);
            });
            test('server status answers the usage report only once for a valid status token posted with its nonce', async ({ gameConfig }) => {
                await TestRouteLimits.runServerStatusTest(gameConfig);
            });
            test('limited routes answer too many requests over their limit and ignore spoofed headers', async ({ page, gameConfig }) => {
                await TestRouteLimits.runRouteLimitsTest(page, gameConfig);
            });
        });
    }

}

TestRouteLimits.run();
