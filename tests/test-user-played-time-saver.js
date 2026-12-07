/**
 *
 * Reldens - Test User Played Time Saver
 *
 * Tests the played time stored from a player session: a persist during the session adds only the whole seconds since
 * the previous save and keeps the remaining milliseconds for the next one, a second save right after adds nothing, and
 * only a session end writes the logout date (ISSUE #537); the logout goes to the users_login row of the session login
 * (ISSUE #655): the row a new login creates, also when another row of the user has the same login second or a newer
 * row exists (a login of the account on another server), every session end of the same login (scene changes) writes
 * that row, a login continued from another server keeps the newest row of the user by ID, and a continued login whose
 * rows load fails or finds no row keeps none (the load error logged), so its session end writes no logout and warns.
 *
 */

const { BaseTest } = require('./base-test');
const { LoggerOutputCapture } = require('./fixtures/logger-output-capture');
const { UsersManager } = require('../lib/users/server/manager');
const { Logger } = require('@reldens/utils');

class TestUserPlayedTimeSaver extends BaseTest
{

    createSaver()
    {
        let repository = {storedUpdates: [], logoutRowIds: [], createdRows: [], loadedQueries: [], newestRows: []};
        repository.updateById = async (id, patch) => {
            repository.storedUpdates.push([id, patch]);
            if('logout_date' in patch){
                repository.logoutRowIds.push(id);
            }
        };
        repository.create = async (row) => {
            repository.createdRows.push(row);
            return {id: 40 + repository.createdRows.length};
        };
        repository.preserveEntityState = () => ({});
        repository.restoreEntityState = () => true;
        repository.loadEntityData = async (filters, queryOptions) => {
            repository.loadedQueries.push([filters, queryOptions]);
            return 'error' === repository.newestRows ? Promise.reject(new Error('Storage.')) : repository.newestRows;
        };
        let usersManager = new UsersManager({
            events: {on: () => true},
            dataServer: {getEntity: () => repository},
            config: {server: {players: {guestUser: {roleId: 2}}}}
        });
        usersManager.userLoginCountRaiser.raise = async () => true;
        return {repository, usersManager, saver: usersManager.userPlayedTimeSaver};
    }

    async testEverySaveCountsItsOwnSecondsAndOnlyTheEndWritesTheLogout()
    {
        await this.test('every played time save counts only the seconds since the previous one and only a session end writes the logout date (ISSUE #537)', async () => {
            let {saver, repository, usersManager} = this.createSaver();
            await usersManager.updateUserLastLogin({id: '7'});
            let playStartTime = Date.now() - 10400;
            let playerSchema = {userId: '7', player_id: '9', playedTime: 100, playStartTime};
            await saver.save(playerSchema, false);
            let afterPersist = [playerSchema.playedTime, playerSchema.playStartTime - playStartTime];
            await saver.save(playerSchema, false);
            let afterSecondPersist = playerSchema.playedTime;
            await saver.save(playerSchema, true);
            let storedUpdates = repository.storedUpdates;
            this.assert.deepStrictEqual(
                [afterPersist, afterSecondPersist, playerSchema.playedTime, storedUpdates.map(update => Object.keys(update[1])), storedUpdates[3][0]],
                [[110, 10000], 110, 110, [['played_time'], ['played_time'], ['played_time'], ['logout_date']], 41]
            );
            this.assert.strictEqual(await saver.save(false, true), false);
        });
    }

    async testEachSessionEndWritesTheRowOfItsOwnLogin()
    {
        await this.test('a session end writes the row its own login created, never a row of the same second or a newer login of another server, and every end of that login writes the same row (ISSUE #655)', async () => {
            let {saver, repository, usersManager} = this.createSaver();
            let playerSchema = {userId: 7, player_id: 9, playedTime: 0, playStartTime: Date.now()};
            await usersManager.updateUserLastLogin({id: 7});
            repository.newestRows = [{id: 42, login_date: repository.createdRows[0].login_date}];
            await saver.save(playerSchema, true);
            await saver.save(playerSchema, true);
            await usersManager.updateUserLastLogin({id: 7});
            await saver.save(playerSchema, true);
            this.assert.deepStrictEqual(
                [repository.logoutRowIds, repository.loadedQueries, saver.loginRowIdsByUserId],
                [[41, 41, 42], [], {7: 42}]
            );
        });
    }

    async keepContinuedLoginAndEndIt(newestRows)
    {
        let {saver, repository} = this.createSaver();
        repository.newestRows = newestRows;
        return [
            (await LoggerOutputCapture.capture(Logger.logLevels.error, async () => {
                await saver.keepContinuedLoginRowId(7);
            })).includes('Continued login row not loaded, its session end writes no logout date.'),
            (await LoggerOutputCapture.capture(Logger.logLevels.warning, async () => {
                await saver.save({userId: 7, player_id: 9, playedTime: 0, playStartTime: Date.now()}, true);
            })).includes('Session login row not found, no logout date written.'),
            saver.loginRowIdsByUserId[7],
            repository.logoutRowIds,
            repository.loadedQueries
        ];
    }

    async testAContinuedLoginKeepsTheNewestRowOrNone()
    {
        await this.test('a continued login keeps the newest login row by ID, a failed or empty rows load keeps none and its session end only warns (ISSUE #655)', async () => {
            let newestRowQuery = [{user_id: 7}, {limit: 1, sortBy: 'id', sortDirection: 'DESC'}];
            this.assert.deepStrictEqual(
                [
                    await this.keepContinuedLoginAndEndIt([{id: 55}]),
                    await this.keepContinuedLoginAndEndIt('error'),
                    await this.keepContinuedLoginAndEndIt([])
                ],
                [
                    [false, false, 55, [55], [newestRowQuery]],
                    [true, true, false, [], [newestRowQuery]],
                    [false, true, false, [], [newestRowQuery]]
                ]
            );
        });
    }

    async testASessionEndWithNoLoginOnThisServerWritesNoLogout()
    {
        await this.test('a session end of a user with no login kept on this server writes no logout and warns (ISSUE #655)', async () => {
            let {saver, repository} = this.createSaver();
            let warningLog = await LoggerOutputCapture.capture(Logger.logLevels.warning, async () => {
                await saver.save({userId: 8, player_id: 10, playedTime: 0, playStartTime: Date.now()}, true);
            });
            this.assert.deepStrictEqual(
                [
                    repository.logoutRowIds,
                    repository.storedUpdates.length,
                    warningLog.includes('Session login row not found, no logout date written.')
                ],
                [[], 1, true]
            );
        });
    }

}

module.exports.TestUserPlayedTimeSaver = TestUserPlayedTimeSaver;
