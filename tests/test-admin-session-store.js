/**
 *
 * Reldens - Test Admin Session Store
 *
 */

const { BaseTest } = require('./base-test');
const { AdminSessionStore } = require('../lib/admin/server/admin-session-store');
const { ScheduledTimeouts } = require('./fixtures/scheduled-timeouts');
const { LoggerOutputCapture } = require('./fixtures/logger-output-capture');
const { Logger, sc } = require('@reldens/utils');
const util = require('util');

class TestAdminSessionStore extends BaseTest
{

    createSessionStore(sharedRows)
    {
        let storeSetup = {rows: sharedRows || {}};
        storeSetup.sessionStore = new AdminSessionStore({
            ttlMs: 60000,
            pruneIntervalMs: 3600000,
            sessionsRepository: {
                loadOneBy: async (field, sessionId) => sc.get(storeSetup.rows, sessionId, false),
                create: async (row) => storeSetup.rows[row.sid] = row,
                update: async (filters, patch) => Object.assign(storeSetup.rows[filters.sid], patch),
                delete: async (filters) => delete storeSetup.rows[filters.sid]
            }
        });
        storeSetup.setSession = util.promisify(storeSetup.sessionStore.set.bind(storeSetup.sessionStore));
        storeSetup.getSession = util.promisify(storeSetup.sessionStore.get.bind(storeSetup.sessionStore));
        storeSetup.destroySession = util.promisify(storeSetup.sessionStore.destroy.bind(storeSetup.sessionStore));
        return storeSetup;
    }

    async testTheStoredSessionIsLoadedUntilItExpires()
    {
        await this.test('a stored session is loaded before its expiration and removed after it', async () => {
            let storeSetup = this.createSessionStore();
            let sessionData = {cookie: {}, user: {id: 5}};
            await storeSetup.setSession('session-a', sessionData);
            let loadedSession = await storeSetup.sessionStore.loadSession('session-a', Date.now());
            this.assert.deepStrictEqual(loadedSession, sessionData);
            let expires = storeSetup.rows['session-a'].expires;
            this.assert.strictEqual(await storeSetup.sessionStore.loadSession('session-a', expires), null);
            this.assert.strictEqual(sc.hasOwn(storeSetup.rows, 'session-a'), false);
        });
    }

    async testTheDestroyedSessionIsRemoved()
    {
        await this.test('a destroyed session is removed from the storage', async () => {
            let storeSetup = this.createSessionStore();
            await storeSetup.setSession('session-a', {cookie: {}, user: {id: 5}});
            await storeSetup.destroySession('session-a');
            this.assert.strictEqual(await storeSetup.getSession('session-a'), null);
        });
    }

    async testTheSessionSurvivesARestartUntilItsMaxAge()
    {
        await this.test('a session stored before a restart is loaded by the new store until its cookie max age ends', async () => {
            let maxAgeMs = 86400000;
            let firstStore = this.createSessionStore();
            let sessionData = {cookie: {expires: new Date(Date.now()+maxAgeMs)}, user: {id: 7}};
            await firstStore.setSession('session-r', sessionData);
            let restartedStore = this.createSessionStore(firstStore.rows);
            let expires = firstStore.rows['session-r'].expires;
            this.assert.deepStrictEqual(
                sc.toJsonString(await restartedStore.getSession('session-r')),
                sc.toJsonString(sessionData)
            );
            this.assert.strictEqual(await restartedStore.sessionStore.loadSession('session-r', expires - 1) !== null, true);
            this.assert.strictEqual(await restartedStore.sessionStore.loadSession('session-r', expires), null);
            this.assert.strictEqual(sc.hasOwn(restartedStore.rows, 'session-r'), false);
        });
    }

    async testARejectedStorageAnswersEveryCallbackOnceWithItsError()
    {
        await this.test('a rejected sessions storage answers the get, set, destroy and touch callbacks once with its error', async () => {
            let storeSetup = this.createSessionStore();
            let storageError = {message: 'The sessions storage is not available.'};
            let rejectStorage = async () => {
                throw storageError;
            };
            Object.assign(storeSetup.sessionStore.sessionsRepository, {
                loadOneBy: rejectStorage,
                create: rejectStorage,
                update: rejectStorage,
                delete: rejectStorage
            });
            let callbacksArgs = [];
            let recordCallback = (...callbackArgs) => callbacksArgs.push(callbackArgs);
            await storeSetup.sessionStore.get('session-a', recordCallback);
            await storeSetup.sessionStore.set('session-a', {cookie: {}}, recordCallback);
            await storeSetup.sessionStore.destroy('session-a', recordCallback);
            await storeSetup.sessionStore.touch('session-a', {cookie: {}}, recordCallback);
            this.assert.deepStrictEqual(callbacksArgs, [[storageError], [storageError], [storageError], [storageError]]);
        });
    }

    async testAThrowingCallbackIsCalledOnceAndRejectsTheCall()
    {
        await this.test('a callback that throws is called once by get, set, touch and destroy with the storage result or error, and its error rejects the call (ISSUE #651)', async () => {
            let storeSetup = this.createSessionStore();
            await storeSetup.setSession('session-a', {cookie: {}, user: {id: 5}});
            let failingSetup = this.createSessionStore();
            let storageError = {message: 'The sessions storage is not available.'};
            failingSetup.sessionStore.sessionsRepository = {
                loadOneBy: async () => Promise.reject(storageError),
                create: async () => Promise.reject(storageError),
                update: async () => Promise.reject(storageError),
                delete: async () => Promise.reject(storageError)
            };
            let callbackError = {message: 'The session middleware failed.'};
            let callbacksArgs = [];
            let throwingCallback = (...callbackArgs) => {
                callbacksArgs.push(callbackArgs);
                throw callbackError;
            };
            let rejections = [];
            for(let sessionStore of [storeSetup.sessionStore, failingSetup.sessionStore]){
                rejections.push(
                    await sessionStore.get('session-a', throwingCallback).catch(error => error),
                    await sessionStore.set('session-b', {cookie: {}}, throwingCallback).catch(error => error),
                    await sessionStore.touch('session-a', {cookie: {}}, throwingCallback).catch(error => error),
                    await sessionStore.destroy('session-a', throwingCallback).catch(error => error)
                );
            }
            this.assert.deepStrictEqual(
                [callbacksArgs, rejections],
                [
                    [
                        [null, {cookie: {}, user: {id: 5}}],
                        [null],
                        [null],
                        [null],
                        [storageError],
                        [storageError],
                        [storageError],
                        [storageError]
                    ],
                    new Array(8).fill(callbackError)
                ]
            );
        });
    }

    async testTheTouchedSessionStoresItsCookieExpiration()
    {
        await this.test('a touched session stores its cookie expiration and answers its callback with no error', async () => {
            let storeSetup = this.createSessionStore();
            await storeSetup.setSession('session-a', {cookie: {}});
            let cookieExpires = new Date(Date.now()+120000);
            let callbacksArgs = [];
            await storeSetup.sessionStore.touch(
                'session-a',
                {cookie: {expires: cookieExpires}},
                (...callbackArgs) => callbacksArgs.push(callbackArgs)
            );
            this.assert.deepStrictEqual(callbacksArgs, [[null]]);
            this.assert.strictEqual(storeSetup.rows['session-a'].expires, cookieExpires.getTime());
        });
    }

    async testThePruneIntervalStartsOnTheExpirationSetupAndLogsAFailure()
    {
        await this.test('the store starts no timer, the expiration setup starts the prune interval, which deletes the expired sessions on each tick and logs a rejected prune (ISSUE #652)', async () => {
            let deletedFilters = [];
            let scheduledTimeouts = new ScheduledTimeouts();
            let sessionStore = await scheduledTimeouts.capture(async () => new AdminSessionStore({
                pruneIntervalMs: 500,
                sessionsRepository: {delete: async (filters) => deletedFilters.push(filters)}
            }));
            let constructed = [sessionStore.ttlMs, sessionStore.pruneTimer, scheduledTimeouts.scheduledIntervals.length];
            let setupResult = await scheduledTimeouts.capture(async () => sessionStore.setupSessionsExpiration());
            let pruneInterval = scheduledTimeouts.scheduledIntervals[0];
            this.assert.deepStrictEqual(
                [constructed, setupResult, scheduledTimeouts.scheduledIntervals.length, pruneInterval.delayMs],
                [[0, false, 0], true, 1, 500]
            );
            let tickedAfter = Date.now();
            let runTick = async () => await LoggerOutputCapture.capture(
                Logger.logLevels.error,
                async () => await pruneInterval.intervalCallback()
            );
            this.assert.strictEqual(await runTick(), '');
            let pruneFilter = [...deletedFilters].pop();
            this.assert.strictEqual(pruneFilter.expires.operator, 'LTE');
            this.assert.ok(pruneFilter.expires.value >= tickedAfter && pruneFilter.expires.value <= Date.now());
            sessionStore.sessionsRepository.delete = async () => {
                throw {message: 'The expired sessions could not be deleted.'};
            };
            let loggedText = await runTick();
            this.assert.ok(
                loggedText.includes('Admin sessions prune error: The expired sessions could not be deleted.'),
                loggedText
            );
        });
    }

    async testTheExpirationSetupKeepsAGivenTimeToLive()
    {
        await this.test('the expiration setup keeps a time to live above 0 and applies one day to a missing, 0 or negative one (ISSUE #652)', async () => {
            let timesToLive = [];
            for(let ttlProps of [{ttlMs: 60000}, {}, {ttlMs: 0}, {ttlMs: -5}]){
                let sessionStore = new AdminSessionStore(Object.assign({sessionsRepository: {}}, ttlProps));
                let givenTtlMs = sessionStore.ttlMs;
                await new ScheduledTimeouts().capture(async () => sessionStore.setupSessionsExpiration());
                timesToLive.push([givenTtlMs, sessionStore.ttlMs]);
            }
            this.assert.deepStrictEqual(timesToLive, [[60000, 60000], [0, 86400000], [0, 86400000], [-5, 86400000]]);
        });
    }

    async testTheCookieExpirationIsUsedAsTheSessionExpiration()
    {
        await this.test('the session cookie expiration is stored as the session expiration', async () => {
            let storeSetup = this.createSessionStore();
            let cookieExpires = new Date(Date.now()+120000);
            await storeSetup.setSession('session-a', {cookie: {expires: cookieExpires}});
            this.assert.strictEqual(storeSetup.rows['session-a'].expires, cookieExpires.getTime());
        });
    }

}

module.exports.TestAdminSessionStore = TestAdminSessionStore;
