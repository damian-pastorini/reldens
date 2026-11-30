/**
 *
 * Reldens - Test User Login Count Raiser
 *
 * Tests the stored login count raised on a login: two logins of one user at the same time each store their own count
 * (the second one retries on the count the first stored), the update result is read as a number or as {count}, a user
 * that is not stored raises nothing, and a count that another login changes on every attempt gives up after the
 * attempts (ISSUE #528).
 *
 */

const { BaseTest } = require('./base-test');
const { UsersManager } = require('../lib/users/server/manager');
const { UserLoginCountRaiser } = require('../lib/users/server/user-login-count-raiser');
const { UsersConst } = require('../lib/users/constants');

class TestUserLoginCountRaiser extends BaseTest
{

    createRaiser(storedUsers, usesCountResult, attempts = UsersConst.LOGIN_COUNT_UPDATE_ATTEMPTS)
    {
        let usersRepository = {loadedIds: []};
        usersRepository.loadById = async (userId) => {
            usersRepository.loadedIds.push(userId);
            return storedUsers[userId] ? Object.assign({}, storedUsers[userId]) : null;
        };
        usersRepository.update = async (filters, updatePatch) => {
            let isUpdated = storedUsers[filters.id]?.login_count === filters.login_count;
            if(isUpdated){
                Object.assign(storedUsers[filters.id], updatePatch);
            }
            return usesCountResult ? {count: Number(isUpdated)} : Number(isUpdated);
        };
        return {
            usersRepository,
            raiser: new UserLoginCountRaiser({
                usersManager: new UsersManager({
                    events: {on: () => true},
                    dataServer: {getEntity: () => usersRepository},
                    config: {server: {players: {guestUser: {roleId: 2}}}}
                }),
                attempts
            })
        };
    }

    async testTwoLoginsAtTheSameTimeEachStoreTheirOwnCount()
    {
        await this.test('two logins of one user at the same time each store their own count, with a number or a {count} update result (ISSUE #528)', async () => {
            let results = [];
            for(let usesCountResult of [false, true]){
                let storedUsers = {7: {id: 7, login_count: 3}};
                let {raiser} = this.createRaiser(storedUsers, usesCountResult);
                let firstLogin = raiser.raise(7, '2026-11-29 19:00:00');
                let secondLogin = raiser.raise(7, '2026-11-29 19:00:01');
                results.push([(await firstLogin).login_count, (await secondLogin).login_count, storedUsers[7].login_count]);
            }
            this.assert.deepStrictEqual(results, [[4, 5, 5], [4, 5, 5]]);
        });
    }

    async testAMissingOrAlwaysChangedCountRaisesNothing()
    {
        await this.test('a user that is not stored raises nothing and a count changed on every attempt gives up after the attempts', async () => {
            let missingUser = this.createRaiser({}, false);
            let changingUsers = {7: {id: 7, login_count: 3}};
            let changedCount = this.createRaiser(changingUsers, false, 2);
            changedCount.usersRepository.update = async () => 0;
            this.assert.deepStrictEqual(
                [
                    await missingUser.raiser.raise(9, '2026-11-29 19:00:00'),
                    missingUser.usersRepository.loadedIds,
                    await changedCount.raiser.raise(7, '2026-11-29 19:00:00'),
                    changedCount.usersRepository.loadedIds,
                    changingUsers[7].login_count
                ],
                [false, [9], false, [7, 7], 3]
            );
        });
    }

}

module.exports.TestUserLoginCountRaiser = TestUserLoginCountRaiser;
