/**
 *
 * Reldens - Test Guests Cleanup
 *
 */

const { BaseTest } = require('./base-test');
const { GuestsCleanup } = require('../lib/users/server/guests-cleanup');
const { UsersManager } = require('../lib/users/server/manager');
const { GameConst } = require('../lib/game/constants');
const { ScheduledTimeouts } = require('./fixtures/scheduled-timeouts');
const { LoggerOutputCapture } = require('./fixtures/logger-output-capture');
const { Logger } = require('@reldens/utils');

class TestGuestsCleanup extends BaseTest
{

    constructor(config)
    {
        super(config);
        this.guestRoleId = 3;
    }

    createGuestsCleanup(activeSessions, staleGuests)
    {
        let cleanupSetup = {touchedUserIds: [], deletedUserIds: [], loadCalls: 0};
        cleanupSetup.guestsCleanup = new GuestsCleanup({
            usersManager: {
                touchGuests: async (guestRoleId, userIds) => cleanupSetup.touchedUserIds.push(...userIds),
                loadGuestsOlderThan: async () => {
                    cleanupSetup.loadCalls++;
                    return staleGuests;
                },
                deleteGuestUser: async (guestUser) => cleanupSetup.deletedUserIds.push(guestUser.id)
            },
            activePlayers: {playersSessionsByUserId: activeSessions},
            config: {getWithoutLogs: (path, defaultValue) => defaultValue},
            cleanupAfterMs: 60000,
            cleanupIntervalMs: 1000
        });
        cleanupSetup.guestsCleanup.guestRoleId = this.guestRoleId;
        return cleanupSetup;
    }

    createClaimUsersManager(claimResult, failingDeletion)
    {
        let managerSetup = {updates: [], deletedUserIds: [], playerDeletions: []};
        let usersManager = Object.create(UsersManager.prototype);
        usersManager.clanRepository = {loadOneBy: async () => false};
        usersManager.usersRepository = {
            update: async (filters, patch) => {
                managerSetup.updates.push({filters, patch});
                return claimResult;
            },
            updateById: async (userId, patch) => managerSetup.updates.push({userId, patch}),
            deleteById: async (userId) => managerSetup.deletedUserIds.push(userId)
        };
        usersManager.usersLoginRepository = {delete: async () => true};
        usersManager.usersLocaleRepository = {
            delete: async () => failingDeletion ? Promise.reject({message: 'Storage.'}) : true
        };
        usersManager.questsProgressRepository = {
            delete: async (filters) => managerSetup.playerDeletions.push({questsProgress: filters})
        };
        usersManager.playersRepository = {
            deleteById: async (playerId) => managerSetup.playerDeletions.push({player: playerId})
        };
        managerSetup.usersManager = usersManager;
        return managerSetup;
    }

    async testTheOverlappingRunsAreSkipped()
    {
        await this.test('a cleanup run started while another one is running is skipped', async () => {
            let cleanupSetup = this.createGuestsCleanup({}, [{id: 1}]);
            let guestsCleanup = cleanupSetup.guestsCleanup;
            let runs = await Promise.all([guestsCleanup.runCleanup(), guestsCleanup.runCleanup()]);
            this.assert.deepStrictEqual(runs, [1, 0]);
            this.assert.strictEqual(cleanupSetup.loadCalls, 1);
            this.assert.strictEqual(guestsCleanup.isRunning, false);
        });
    }

    async testTheLocalActiveGuestsAreTouchedAndKept()
    {
        await this.test('the guests with a local session are touched and kept, an emptied map is inactive', async () => {
            let cleanupSetup = this.createGuestsCleanup(
                {1: {'session-a': 'room-a'}, 2: {}},
                [{id: 1}, {id: 2}]
            );
            await cleanupSetup.guestsCleanup.runCleanup();
            this.assert.deepStrictEqual(cleanupSetup.touchedUserIds, [1]);
            this.assert.deepStrictEqual(cleanupSetup.deletedUserIds, [2]);
        });
    }

    async testTheGuestIsNotDeletedWhenTheClaimFails()
    {
        await this.test('a guest used again elsewhere is not deleted when the claim updates no row', async () => {
            let managerSetup = this.createClaimUsersManager(0, false);
            let guestUser = {id: 7, role_id: this.guestRoleId, status: '1', related_players: []};
            this.assert.strictEqual(await managerSetup.usersManager.deleteGuestUser(guestUser, Date.now()), false);
            this.assert.strictEqual(managerSetup.deletedUserIds.length, 0);
            let claimUpdate = [...managerSetup.updates].shift();
            this.assert.strictEqual(claimUpdate.filters.id, 7);
            this.assert.strictEqual(claimUpdate.filters.role_id, this.guestRoleId);
            this.assert.strictEqual(claimUpdate.filters.updated_at.operator, 'LT');
            this.assert.deepStrictEqual(claimUpdate.patch, {status: GameConst.BANNED_USER_STATUS});
        });
    }

    async testTheStatusIsRestoredAfterAFailedDeletion()
    {
        await this.test('the claimed guest status and update time are restored when a deletion step fails', async () => {
            let managerSetup = this.createClaimUsersManager(1, true);
            let updatedAt = '2026-01-10 08:30:00';
            let guestUser = {id: 7, role_id: this.guestRoleId, status: '1', updated_at: updatedAt, related_players: []};
            this.assert.strictEqual(await managerSetup.usersManager.deleteGuestUser(guestUser, Date.now()), false);
            this.assert.strictEqual(managerSetup.deletedUserIds.length, 0);
            this.assert.deepStrictEqual(
                [...managerSetup.updates].pop(),
                {userId: 7, patch: {status: '1', updated_at: updatedAt}}
            );
        });
    }

    async testTheClaimedGuestIsDeleted()
    {
        await this.test('a claimed stale guest is deleted', async () => {
            let managerSetup = this.createClaimUsersManager(1, false);
            let guestUser = {id: 7, role_id: this.guestRoleId, status: '1', related_players: []};
            this.assert.strictEqual(await managerSetup.usersManager.deleteGuestUser(guestUser, Date.now()), true);
            this.assert.deepStrictEqual(managerSetup.deletedUserIds, [7]);
        });
    }

    async testTheClaimedGuestPlayersAreDeletedWithTheirQuestsProgress()
    {
        await this.test('a claimed stale guest gets every player deleted after its quests progress', async () => {
            let managerSetup = this.createClaimUsersManager(1, false);
            let guestUser = {id: 7, role_id: this.guestRoleId, status: '1', related_players: [{id: 3}, {id: 4}]};
            this.assert.strictEqual(await managerSetup.usersManager.deleteGuestUser(guestUser, Date.now()), true);
            this.assert.deepStrictEqual(managerSetup.playerDeletions, [
                {questsProgress: {player_id: 3}},
                {player: 3},
                {questsProgress: {player_id: 4}},
                {player: 4}
            ]);
        });
    }

    async testAFailedQuestsProgressDeletionKeepsThePlayer()
    {
        await this.test('a failed quests progress deletion rejects the player deletion and keeps the player', async () => {
            let managerSetup = this.createClaimUsersManager(1, false);
            managerSetup.usersManager.questsProgressRepository = {delete: async () => Promise.reject({message: 'Storage.'})};
            await this.assert.rejects(managerSetup.usersManager.deletePlayer(3), {message: 'Storage.'});
            this.assert.deepStrictEqual(managerSetup.playerDeletions, []);
        });
    }

    async startCapturedInterval(cleanupSetup)
    {
        let scheduledTimeouts = new ScheduledTimeouts();
        cleanupSetup.guestsCleanup.enabled = true;
        this.assert.strictEqual(await scheduledTimeouts.capture(async () => cleanupSetup.guestsCleanup.start()), true);
        this.assert.deepStrictEqual(scheduledTimeouts.scheduledIntervals.map(interval => interval.delayMs), [1000]);
        return async () => await LoggerOutputCapture.capture(
            Logger.logLevels.error,
            async () => await scheduledTimeouts.scheduledIntervals[0].intervalCallback()
        );
    }

    async testTheStartedIntervalRunsTheCleanup()
    {
        await this.test('the started cleanup interval deletes the stale guests on each tick and logs no error', async () => {
            let cleanupSetup = this.createGuestsCleanup({}, [{id: 1}]);
            let runTick = await this.startCapturedInterval(cleanupSetup);
            this.assert.strictEqual(await runTick(), '');
            this.assert.deepStrictEqual(cleanupSetup.deletedUserIds, [1]);
            this.assert.strictEqual(cleanupSetup.guestsCleanup.isRunning, false);
        });
    }

    async testARejectedCleanupTickIsLoggedAndTheNextTickRuns()
    {
        await this.test('a rejected cleanup tick is logged, releases the running flag and the next tick cleans up', async () => {
            let cleanupSetup = this.createGuestsCleanup({}, [{id: 1}]);
            let loadGuests = cleanupSetup.guestsCleanup.usersManager.loadGuestsOlderThan;
            cleanupSetup.guestsCleanup.usersManager.loadGuestsOlderThan = async () => {
                cleanupSetup.guestsCleanup.usersManager.loadGuestsOlderThan = loadGuests;
                throw {message: 'The guests could not be loaded.'};
            };
            let runTick = await this.startCapturedInterval(cleanupSetup);
            let loggedText = await runTick();
            this.assert.ok(loggedText.includes('Guests cleanup error: The guests could not be loaded.'), loggedText);
            this.assert.strictEqual(cleanupSetup.guestsCleanup.isRunning, false);
            this.assert.deepStrictEqual(cleanupSetup.deletedUserIds, []);
            this.assert.strictEqual(await runTick(), '');
            this.assert.deepStrictEqual(cleanupSetup.deletedUserIds, [1]);
        });
    }

    async testTheCleanupDoesNotStartWithAnIntervalAboveTheCleanupTime()
    {
        await this.test('the cleanup does not start when the interval is not lower than the cleanup time', async () => {
            let cleanupSetup = this.createGuestsCleanup({}, []);
            cleanupSetup.guestsCleanup.enabled = true;
            cleanupSetup.guestsCleanup.cleanupIntervalMs = 60000;
            this.assert.strictEqual(cleanupSetup.guestsCleanup.start(), false);
            this.assert.strictEqual(cleanupSetup.guestsCleanup.intervalTimer, false);
        });
    }

}

module.exports.TestGuestsCleanup = TestGuestsCleanup;
