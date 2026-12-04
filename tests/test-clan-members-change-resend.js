/**
 *
 * Reldens - Test Clan Members Change Resend
 *
 * Tests the clan members change sent to the other servers: a server whose members load fails refuses the change, the
 * sender sends it again to that server after TeamsConst.SYNC.MEMBERS_CHANGE_RETRY_MS, and the removed member there
 * leaves the clan once the load works (ISSUE #536); an answered change schedules nothing, and the last attempt gives up.
 * On the receiver, the changes of a clan are applied one after the other (a failed load refuses only its change), a
 * local join or removal made while the stored members load makes the change load them again (the joined member is
 * never removed, the removed one never listed again), as does a login storing another row than the kept one (a rejoin
 * keeps its new row and stays online, a first-time member too) while a login with the same row counts nothing, and a
 * clan unloaded while its members load is left untouched.
 *
 */

const timersPromises = require('node:timers/promises');
const { BaseTest } = require('./base-test');
const { ClanServersBuilder } = require('./fixtures/clan-servers-builder');
const { ScheduledTimeouts } = require('./fixtures/scheduled-timeouts');
const { ClanFixturesBuilder } = require('./fixtures/clan-fixtures-builder');
const { ClanJoin } = require('../lib/teams/server/message-actions/clan-join');
const { ClanLeave } = require('../lib/teams/server/message-actions/clan-leave');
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

    createReceiver(playersData)
    {
        let receiver = {loads: [], joinerMember: {id: 503, player_id: 3, related_players: {name: 'Joiner'}}};
        receiver.teamsPlugin = this.clanServers.createServer(this.clanServers.secondServerUrl);
        receiver.teamsPlugin.clanCrossServerStateSync.otherServersUrls = [];
        receiver.teamsPlugin.dataServer = {getEntity: () => ({
            loadByWithRelations: () => new Promise((resolve, reject) => receiver.loads.push({resolve, reject})),
            create: async () => true,
            loadOneWithRelations: async () => receiver.joinerMember,
            delete: async () => true
        })};
        Object.assign(receiver, this.clanServers.loadClanWithPlayers(receiver.teamsPlugin, playersData));
        receiver.receiveChange = () => receiver.teamsPlugin.clanCrossServerStateSync.receiveMembersChange('10', false);
        return receiver;
    }

    async joinTheClan(receiver)
    {
        let joinerSchema = ClanFixturesBuilder.createOwnerSchema('3', 'Joiner');
        joinerSchema.privateData.clan = false;
        let joinerMessages = [];
        receiver.clan.addInvite('3', '1');
        await ClanJoin.execute(
            {ref: {readyState: 1}, send: (type, message) => joinerMessages.push(message.act)},
            {id: 10},
            {},
            joinerSchema,
            receiver.teamsPlugin
        );
        return joinerMessages;
    }

    async testALocalJoinDuringTheMembersLoadLoadsThemAgain()
    {
        await this.test('a received members change whose load started before a local join loads the members again, keeps the joined member online and never ends its membership', async () => {
            let receiver = this.createReceiver([{playerId: '2', playerName: 'Member', atk: 90}]);
            let receivingChange = receiver.receiveChange();
            await timersPromises.setImmediate();
            let joinerMessages = await this.joinTheClan(receiver);
            receiver.loads[0].resolve(this.clanServers.storedMembers);
            await timersPromises.setImmediate();
            receiver.loads[1].resolve([...this.clanServers.storedMembers, receiver.joinerMember]);
            this.assert.deepStrictEqual(
                [
                    ...await this.readReceiverState(receiver, receivingChange),
                    joinerMessages.indexOf(TeamsConst.ACTIONS.CLAN_REMOVED)
                ],
                [true, 2, ['1', '2', '3'], ['2', '3'], [], {10: 1}, -1]
            );
        });
    }

    async testALocalRemovalDuringTheMembersLoadLoadsThemAgain()
    {
        await this.test('a received members change whose load started before a local removal loads the members again and never lists the removed member', async () => {
            let receiver = this.createReceiver([
                {playerId: '1', playerName: 'ImRoot', atk: 100},
                {playerId: '2', playerName: 'Member', atk: 90}
            ]);
            let receivingChange = receiver.receiveChange();
            await timersPromises.setImmediate();
            let removeResult = await ClanLeave.execute(receiver.players[1].playerSchema, receiver.teamsPlugin, '2');
            receiver.loads[0].resolve(this.clanServers.storedMembers);
            await timersPromises.setImmediate();
            receiver.loads[1].resolve([this.clanServers.storedMembers[0]]);
            this.assert.deepStrictEqual(
                [
                    await receivingChange,
                    removeResult,
                    receiver.loads.length,
                    Object.keys(receiver.clan.members),
                    Object.keys(receiver.teamsPlugin.clanCrossServerStateSync.removedMembershipIds)
                ],
                [true, true, 2, ['1'], ['502']]
            );
        });
    }

    async joinDuringTheMembersLoad(playerSchema, memberModel, storedLoads)
    {
        let receiver = this.createReceiver([{playerId: '1', playerName: 'ImRoot', atk: 100}]);
        let receivingChange = receiver.receiveChange();
        await timersPromises.setImmediate();
        receiver.clan.join(playerSchema, {ref: {readyState: 1}, send: () => true}, memberModel);
        for(let storedMembers of storedLoads){
            [...receiver.loads].pop().resolve(storedMembers);
            await timersPromises.setImmediate();
        }
        return await this.readReceiverState(receiver, receivingChange);
    }

    async readReceiverState(receiver, receivingChange)
    {
        return [
            await receivingChange,
            receiver.loads.length,
            Object.keys(receiver.clan.members),
            Object.keys(receiver.clan.players),
            Object.keys(receiver.teamsPlugin.clanCrossServerStateSync.removedMembershipIds),
            receiver.teamsPlugin.clanCrossServerStateSync.membersWritesCounts
        ];
    }

    async testALoginDuringTheMembersLoadLoadsThemAgainOnlyForAnotherRow()
    {
        await this.test('a login storing another row (a rejoin or a first-time member) during a members load loads them again and keeps the member, a login with the same row counts nothing', async () => {
            let storedMembers = this.clanServers.storedMembers;
            let ownerMember = [...storedMembers].shift();
            let rejoinedMember = {id: 504, player_id: 2, related_players: {name: 'Member'}};
            let firstTimeMember = {id: 505, player_id: 3, related_players: {name: 'Joiner'}};
            this.assert.deepStrictEqual(
                [
                    await this.joinDuringTheMembersLoad(
                        ClanFixturesBuilder.createOwnerSchema('2', 'Member'),
                        rejoinedMember,
                        [[ownerMember], [ownerMember, rejoinedMember]]
                    ),
                    await this.joinDuringTheMembersLoad(
                        ClanFixturesBuilder.createOwnerSchema('2', 'Member'),
                        [...storedMembers].pop(),
                        [storedMembers]
                    ),
                    await this.joinDuringTheMembersLoad(
                        ClanFixturesBuilder.createOwnerSchema('3', 'Joiner'),
                        firstTimeMember,
                        [storedMembers, [...storedMembers, firstTimeMember]]
                    )
                ],
                [
                    [true, 2, ['1', '2'], ['1', '2'], ['502'], {10: 1}],
                    [true, 1, ['1', '2'], ['1', '2'], [], {}],
                    [true, 2, ['1', '2', '3'], ['1', '3'], [], {10: 1}]
                ]
            );
        });
    }

    async testTheReceivedChangesOfAClanAreAppliedOneAfterTheOther()
    {
        await this.test('the received members changes of a clan are applied one after the other and a failed load refuses only its change', async () => {
            let receiver = this.createReceiver([{playerId: '2', playerName: 'Member', atk: 90}]);
            let firstChange = receiver.receiveChange();
            let secondChange = receiver.receiveChange();
            await timersPromises.setImmediate();
            let loadsWhileTheFirstRuns = receiver.loads.length;
            receiver.loads[0].reject(new Error('Storage.'));
            let firstResult = await firstChange;
            await timersPromises.setImmediate();
            receiver.loads[1].resolve([this.clanServers.storedMembers[0]]);
            this.assert.deepStrictEqual(
                [
                    loadsWhileTheFirstRuns,
                    firstResult,
                    await secondChange,
                    Object.keys(receiver.clan.members),
                    Object.keys(receiver.clan.players)
                ],
                [1, false, true, ['1'], []]
            );
        });
    }

    async testAClanUnloadedDuringTheMembersLoadIsLeftUntouched()
    {
        await this.test('a clan unloaded while its members load is left untouched and the change answers as applied', async () => {
            let receiver = this.createReceiver([{playerId: '2', playerName: 'Member', atk: 90}]);
            let receivingChange = receiver.receiveChange();
            await timersPromises.setImmediate();
            delete receiver.teamsPlugin.clans[10];
            receiver.loads[0].resolve([this.clanServers.storedMembers[0]]);
            this.assert.deepStrictEqual(
                await this.readReceiverState(receiver, receivingChange),
                [true, 1, ['1', '2'], ['2'], [], {}]
            );
        });
    }

}

module.exports.TestClanMembersChangeResend = TestClanMembersChangeResend;
