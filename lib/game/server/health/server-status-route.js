/**
 *
 * Reldens - ServerStatusRoute
 *
 * Answers the server status requested by the other servers of a multi-server setup (RemoteServersStatus): the
 * ServerHealthMonitor usage report, only for the POST requests whose JSON body carries a nonce and the token that signs
 * it with the shared signed tokens secret, and only once per token (a replayed token is refused until it expires, a
 * refused request marks nothing as used).
 *
 */

const { GameConst } = require('../../constants');
const { Logger, sc } = require('@reldens/utils');

/**
 * @typedef {import('./server-health-monitor').ServerHealthMonitor} ServerHealthMonitor
 * @typedef {import('../expiring-hmac-token').ExpiringHmacToken} ExpiringHmacToken
 * @typedef {import('express').Request} ExpressRequest
 * @typedef {import('express').Response} ExpressResponse
 */
class ServerStatusRoute
{

    /**
     * @param {Object} props
     * @param {ServerHealthMonitor} props.serverHealthMonitor
     * @param {ExpiringHmacToken} props.expiringHmacToken
     */
    constructor(props)
    {
        /** @type {ServerHealthMonitor} */
        this.serverHealthMonitor = props.serverHealthMonitor;
        /** @type {ExpiringHmacToken} */
        this.expiringHmacToken = props.expiringHmacToken;
        /** @type {number} */
        this.forbiddenStatusCode = 403;
    }

    /**
     * @param {ExpressRequest} req
     * @param {ExpressResponse} res
     * @returns {Object}
     */
    handle(req, res)
    {
        let token = sc.get(req.body, 'token', '');
        let now = Date.now();
        if(
            !this.expiringHmacToken.validate(
                [GameConst.HEALTH.STATUS_TOKEN_VALUE, String(sc.get(req.body, 'nonce', ''))],
                token,
                now
            )
            || !this.expiringHmacToken.markUsed(token, now)
        ){
            Logger.warning('Invalid server status token.', {requestAddress: req.ip});
            return res.status(this.forbiddenStatusCode).json({error: true});
        }
        return res.json(this.serverHealthMonitor.usageReport);
    }

}

module.exports.ServerStatusRoute = ServerStatusRoute;
