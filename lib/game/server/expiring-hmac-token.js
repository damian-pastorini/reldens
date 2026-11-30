/**
 *
 * Reldens - ExpiringHmacToken
 *
 * Generates and validates expiring HMAC tokens signed with a server secret. The signed data is composed by the given
 * values and the expiration time, so any change on the values (for example, the user password hash) or an expired
 * time invalidates the token. A token marked as used (markUsed) is rejected again until it expires; the used tokens are
 * a plain object lookup, and the expired ones are dropped on the next markUsed, so checking a request never scans
 * them. isWithinLifetime tells, before any HMAC work, whether a well formed token expires within a given lifetime.
 *
 */

const { Encryptor } = require('@reldens/server-utils');
const { sc } = require('@reldens/utils');

class ExpiringHmacToken
{

    /**
     * @param {Object} props
     * @param {string} props.secret
     */
    constructor(props)
    {
        /** @type {string} */
        this.secret = sc.get(props, 'secret', '');
        /** @type {typeof Encryptor} */
        this.encryptor = Encryptor;
        /** @type {string} */
        this.tokenSeparator = '.';
        /** @type {RegExp} */
        this.tokenPattern = /^\d{1,16}\.[0-9a-f]{64}$/;
        /** @type {Object<string, number>} */
        this.usedTokens = {};
    }

    /**
     * @param {Array<string>} values
     * @param {number} expiresAt
     * @returns {string|false}
     */
    generate(values, expiresAt)
    {
        let signature = this.encryptor.generateHMAC(sc.toJsonString([...values, expiresAt]), this.secret);
        if(!signature){
            return false;
        }
        return expiresAt+this.tokenSeparator+signature;
    }

    /**
     * @param {Array<string>} values
     * @param {string} token
     * @param {number} now
     * @returns {boolean}
     */
    validate(values, token, now)
    {
        if(!sc.isString(token)){
            return false;
        }
        if(!this.tokenPattern.test(token)){
            return false;
        }
        let expiresAt = Number(token.split(this.tokenSeparator).shift());
        if(!sc.isValidInteger(expiresAt)){
            return false;
        }
        if(now > expiresAt){
            return false;
        }
        return this.encryptor.constantTimeCompare(token, this.generate(values, expiresAt));
    }

    /**
     * @param {string} token
     * @param {number} now
     * @param {number} lifetimeMs
     * @returns {boolean}
     */
    isWithinLifetime(token, now, lifetimeMs)
    {
        return sc.isString(token)
            && this.tokenPattern.test(token)
            && now + lifetimeMs >= Number(token.split(this.tokenSeparator).shift());
    }

    /**
     * @param {string} token
     * @param {number} now
     * @returns {boolean}
     */
    markUsed(token, now)
    {
        for(let usedToken of Object.keys(this.usedTokens)){
            if(now > this.usedTokens[usedToken]){
                delete this.usedTokens[usedToken];
            }
        }
        if(sc.hasOwn(this.usedTokens, token)){
            return false;
        }
        this.usedTokens[token] = Number(token.split(this.tokenSeparator).shift());
        return true;
    }

}

module.exports.ExpiringHmacToken = ExpiringHmacToken;
