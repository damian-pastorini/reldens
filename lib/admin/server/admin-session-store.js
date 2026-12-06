/**
 *
 * Reldens - AdminSessionStore
 *
 * Express session store for the administration panel sessions over the admin_sessions entity, so the sessions are
 * shared by every server, survive a restart and expire. The creator calls setupSessionsExpiration, which applies the
 * default time to live (one day when none above 0 was given) and starts the interval that prunes the expired rows.
 * Every express-session
 * callback is called once, after the storage call, with its error or its result (as the express-session MemoryStore
 * does), so a callback that throws is never called again with its own error.
 *
 */

const { ExpressSession } = require('@reldens/server-utils');
const { Store } = ExpressSession;
const { Logger, sc } = require('@reldens/utils');

/**
 * @typedef {import('@reldens/storage').BaseDriver} BaseDriver
 *
 * @typedef {Object} AdminSessionStoreProps
 * @property {BaseDriver} sessionsRepository
 * @property {number} [ttlMs]
 * @property {number} [pruneIntervalMs]
 */
class AdminSessionStore extends Store
{

    /**
     * @param {AdminSessionStoreProps} props
     */
    constructor(props)
    {
        super();
        /** @type {BaseDriver} */
        this.sessionsRepository = props.sessionsRepository;
        /** @type {number} */
        this.ttlMs = Number(sc.get(props, 'ttlMs', 0));
        /** @type {number} */
        this.pruneIntervalMs = Number(sc.get(props, 'pruneIntervalMs', 3600000));
        /** @type {Object|boolean} */
        this.pruneTimer = false;
    }

    /**
     * @returns {boolean}
     */
    setupSessionsExpiration()
    {
        if(0 >= this.ttlMs){
            this.ttlMs = 86400000;
        }
        this.pruneTimer = setInterval(async () => {
            try {
                await this.pruneExpired(Date.now());
            } catch(error) {
                Logger.error('Admin sessions prune error: '+error.message);
            }
        }, this.pruneIntervalMs);
        this.pruneTimer.unref();
        return true;
    }

    /**
     * @param {string} sessionId
     * @param {function(Error|null, Object|null=): void} callback
     * @returns {Promise<void>}
     */
    async get(sessionId, callback)
    {
        let sessionData = null;
        try {
            sessionData = await this.loadSession(sessionId, Date.now());
        } catch(error) {
            return callback(error);
        }
        return callback(null, sessionData);
    }

    /**
     * @param {string} sessionId
     * @param {Object} sessionData
     * @param {function(Error|null=): void} callback
     * @returns {Promise<void>}
     */
    async set(sessionId, sessionData, callback)
    {
        await this.answerSessionsStorageWrite(async () => await this.storeSession(sessionId, sessionData), callback);
    }

    /**
     * @param {string} sessionId
     * @param {function(Error|null=): void} callback
     * @returns {Promise<void>}
     */
    async destroy(sessionId, callback)
    {
        await this.answerSessionsStorageWrite(
            async () => await this.sessionsRepository.delete({sid: sessionId}),
            callback
        );
    }

    /**
     * @param {string} sessionId
     * @param {Object} sessionData
     * @param {function(Error|null=): void} callback
     * @returns {Promise<void>}
     */
    async touch(sessionId, sessionData, callback)
    {
        await this.answerSessionsStorageWrite(
            async () => await this.sessionsRepository.update(
                {sid: sessionId},
                {expires: this.expirationTime(sessionData)}
            ),
            callback
        );
    }

    /**
     * @param {function(): Promise<any>} sessionsStorageWrite
     * @param {function(Error|null=): void} callback
     * @returns {Promise<void>}
     */
    async answerSessionsStorageWrite(sessionsStorageWrite, callback)
    {
        try {
            await sessionsStorageWrite();
        } catch(error) {
            return callback(error);
        }
        return callback(null);
    }

    /**
     * @param {string} sessionId
     * @param {number} now
     * @returns {Promise<Object|null>}
     */
    async loadSession(sessionId, now)
    {
        let storedSession = await this.sessionsRepository.loadOneBy('sid', sessionId);
        if(!storedSession){
            return null;
        }
        if(Number(storedSession.expires) <= now){
            await this.sessionsRepository.delete({sid: sessionId});
            return null;
        }
        return sc.parseJson(storedSession.data, null);
    }

    /**
     * @param {string} sessionId
     * @param {Object} sessionData
     * @returns {Promise<boolean>}
     */
    async storeSession(sessionId, sessionData)
    {
        let sessionRow = {data: sc.toJsonString(sessionData), expires: this.expirationTime(sessionData)};
        if(await this.sessionsRepository.loadOneBy('sid', sessionId)){
            await this.sessionsRepository.update({sid: sessionId}, sessionRow);
            return true;
        }
        await this.sessionsRepository.create({sid: sessionId, ...sessionRow});
        return true;
    }

    /**
     * @param {Object} sessionData
     * @returns {number}
     */
    expirationTime(sessionData)
    {
        let cookieExpires = sc.get(sessionData?.cookie, 'expires', false);
        if(cookieExpires){
            return new Date(cookieExpires).getTime();
        }
        return Date.now() + this.ttlMs;
    }

    /**
     * @param {number} now
     * @returns {Promise<boolean>}
     */
    async pruneExpired(now)
    {
        await this.sessionsRepository.delete({expires: {operator: 'LTE', value: now}});
        return true;
    }

}

module.exports.AdminSessionStore = AdminSessionStore;
