/**
 *
 * Reldens - Signed Sync Request Probe
 *
 * Server side e2e endpoint that builds a teams sync request body signed by this server for its own route, with a raw
 * payload of the given length (a JSON object padded to exactly that many characters) and a token expiring the given
 * milliseconds from now, so a spec posts it to the route and checks the shape checks of the signed requests (the payload
 * length and the token lifetime limits) before any HMAC work and the invalid requests limiter that counts them.
 *
 */

const { TeamsConst } = require('../../../lib/teams/constants');
const { sc } = require('@reldens/utils');

class SignedSyncRequestProbe
{

    static PAYLOAD_WRAPPER_LENGTH = '{"p":""}'.length;

    static createRequestBody(serverManager, payloadLength, expiresInMs)
    {
        let teamsSync = sc.getByPath(serverManager.featuresManager.featuresList, ['teams', 'package', 'teamCrossServerStateSync']);
        let serverSelfAddress = serverManager.serverToServerMessengerProps.serverSelfAddress;
        let payload = '{"p":"'+'x'.repeat(Math.max(0, payloadLength - SignedSyncRequestProbe.PAYLOAD_WRAPPER_LENGTH))+'"}';
        let requestBody = {
            action: TeamsConst.SYNC.UPDATE,
            targetId: 'e2e-signed-route-check',
            payload,
            nonce: 'e2e-nonce-'+Date.now()+'-'+Math.floor(Math.random() * 1000000)
        };
        requestBody.token = teamsSync.expiringHmacToken.generate(
            [teamsSync.routePath, serverSelfAddress, requestBody.action, requestBody.targetId, payload, requestBody.nonce],
            Date.now() + expiresInMs
        );
        return {requestBody, routePath: teamsSync.routePath, payloadLength: payload.length};
    }

    static registerEndpoints(serverManager)
    {
        serverManager.app.post('/api/e2e/security/signed-sync-request', (request, response) => {
            response.json(SignedSyncRequestProbe.createRequestBody(
                serverManager,
                Number(sc.get(request.body, 'payloadLength', SignedSyncRequestProbe.PAYLOAD_WRAPPER_LENGTH)),
                Number(sc.get(request.body, 'expiresInMs', 0))
            ));
        });
    }

}

module.exports.SignedSyncRequestProbe = SignedSyncRequestProbe;
