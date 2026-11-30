/**
 *
 * Reldens - Test Clan Members Change Resend
 *
 * Tests the clan members change sent to the other servers: a server whose members load fails refuses the change, the
 * sender sends it again to that server after TeamsConst.SYNC.MEMBERS_CHANGE_RETRY_MS, and the removed member there
 * leaves the clan once the load works (ISSUE #536); an answered change schedules nothing, and the last attempt gives up.
 *
 */

const { BaseTest } = require('./base-test');
const { ClanServersBuilder } = require('./fixtures/clan-servers-builder');
const { ScheduledTimeouts } = require('./fixtures/scheduled-timeouts');
const { TeamsConst } = require('../lib/teams/constants');

class TestClanMembersChangeResend extends BaseTest
{

    constructor(config)
    {
        super(config);
        this.clanServers = new ClanServersBuilder();
    }

    createServersWithFailingLoad(failuresCount)
    {
        let servers = this.clanServers.createServersWithClan(
            [{playerId: '1', playerName: 'ImRoot', atk: 100}],
            [{playerId: '2', playerName: 'Member', atk: 90}]
        );
        let loadFailures = {count: failuresCount};
        servers.second.dataServer = {getEntity: () => ({
            loadByWithRelations: async () => 0 < loadFailures.count--
                ? Promise.reject(new Error('Storage.'))
                : [this.clanServers.storedMembers[0]]
        })};
        return servers;
    }

    async sendCapturedMembersChange(servers, attempt)
    {
        let queuedTimeouts = new ScheduledTimeouts();
        let changeResult = true;
        await this.clanServers.withServersFetch(servers, async () => {
            await queuedTimeouts.capture(async () => {
                changeResult = await servers.first.clanCrossServerStateSync.sendMembersChange(
                    10,
                    [this.clanServers.secondServerUrl],
                    false,
                    attempt
                );
            });
        });
        return {changeResult, queuedTimeouts};
    }

    async testARefusedMembersChangeIsSentAgainUntilTheMemberLeaves()
    {
        await this.test('a members change refused by a failed members load is sent again and the removed member leaves the clan there (ISSUE #536)', async () => {
            let servers = this.createServersWithFailingLoad(1);
            let firstSend = await this.sendCapturedMembersChange(servers, 0);
            let playersAfterFailure = Object.keys(servers.secondClan.clan.players);
            let resendResult = false;
            await this.clanServers.withServersFetch(servers, async () => {
                resendResult = await firstSend.queuedTimeouts.scheduledTimeouts[0].timeoutCallback();
            });
            this.assert.deepStrictEqual(
                [
                    firstSend.changeResult,
                    firstSend.queuedTimeouts.scheduledTimeouts.map(scheduledTimeout => scheduledTimeout.delayMs),
                    playersAfterFailure,
                    resendResult,
                    Object.keys(servers.secondClan.clan.players)
                ],
                [false, [TeamsConst.SYNC.MEMBERS_CHANGE_RETRY_MS], ['2'], true, []]
            );
        });
    }

    async testAnAnsweredOrLastMembersChangeSchedulesNothing()
    {
        await this.test('an answered members change and the last refused attempt schedule no new send', async () => {
            let answered = await this.sendCapturedMembersChange(this.createServersWithFailingLoad(0), 0);
            let lastAttempt = await this.sendCapturedMembersChange(
                this.createServersWithFailingLoad(1),
                TeamsConst.SYNC.MEMBERS_CHANGE_ATTEMPTS - 1
            );
            this.assert.deepStrictEqual(
                [answered.changeResult, answered.queuedTimeouts.scheduledTimeouts, lastAttempt.changeResult, lastAttempt.queuedTimeouts.scheduledTimeouts],
                [true, [], false, []]
            );
        });
    }

}

module.exports.TestClanMembersChangeResend = TestClanMembersChangeResend;
