/**
 *
 * Reldens - Test User Played Time Saver
 *
 * Tests the played time stored from a player session: a persist during the session adds only the whole seconds since
 * the previous save and keeps the remaining milliseconds for the next one, a second save right after adds nothing, and
 * only a session end writes the logout date of the last login (ISSUE #537).
 *
 */

const { BaseTest } = require('./base-test');
const { UsersManager } = require('../lib/users/server/manager');
const { UserPlayedTimeSaver } = require('../lib/users/server/user-played-time-saver');

class TestUserPlayedTimeSaver extends BaseTest
{

    createSaver()
    {
        let repository = {storedUpdates: [], loadOneBy: async () => ({id: 30})};
        repository.updateById = async (id, patch) => repository.storedUpdates.push([id, patch]);
        return {
            repository,
            saver: new UserPlayedTimeSaver({usersManager: new UsersManager({
                events: {on: () => true},
                dataServer: {getEntity: () => repository},
                config: {server: {players: {guestUser: {roleId: 2}}}}
            })})
        };
    }

    async testEverySaveCountsItsOwnSecondsAndOnlyTheEndWritesTheLogout()
    {
        await this.test('every played time save counts only the seconds since the previous one and only a session end writes the logout date (ISSUE #537)', async () => {
            let {saver, repository} = this.createSaver();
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
                [[110, 10000], 110, 110, [['played_time'], ['played_time'], ['played_time'], ['logout_date']], 30]
            );
            this.assert.strictEqual(await saver.save(false, true), false);
        });
    }

}

module.exports.TestUserPlayedTimeSaver = TestUserPlayedTimeSaver;
