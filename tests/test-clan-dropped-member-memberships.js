/**
 *
 * Reldens - Test Clan Dropped Member Memberships
 *
 * Tests the membership of a clan member already dropped here by an unanswered update (its remote entry gone without an
 * ended membership): removed by the owner here or by a received members change, its stored member row ID is kept as
 * removed, so the late answer of its server and an older update listing that row never add it back, while a new join
 * (a new row ID) is applied; a received disband ends that membership too, the owner removal of a member playing here
 * keeps its membership removed the same way, and a member stored without a row ID ends no membership.
 *
 */

const { BaseTest } = require('./base-test');
const { ClanServersBuilder } = require('./fixtures/clan-servers-builder');
const { FetchStubRouteDispatcher } = require('./fixtures/fetch-stub-route-dispatcher');
const { ClanLeave } = require('../lib/teams/server/message-actions/clan-leave');

class TestClanDroppedMemberMemberships extends BaseTest
{

    constructor(config)
    {
        super(config);
        this.clanServers = new ClanServersBuilder();
    }

    async createServersWithTheMemberDropped()
    {
        let servers = await this.clanServers.createServersWithTheMemberOnline();
        let firstClan = servers.firstClan.clan;
        await FetchStubRouteDispatcher.withServers(
            {[this.clanServers.firstServerUrl]: servers.first.clanCrossServerStateSync},
            async () => await firstClan.serversSync.sendUpdate(firstClan, 10)
        );
        servers.first.clanCrossServerStateSync.sendMembersChange = async () => true;
        servers.first.dataServer = {getEntity: () => ({
            delete: async () => true,
            loadByWithRelations: async () => [this.clanServers.storedMembers[0]]
        })};
        return servers;
    }

    async receiveTheOtherServerAnswer(servers)
    {
        let firstClan = servers.firstClan.clan;
        await this.clanServers.withServersFetch(
            servers,
            async () => await firstClan.serversSync.sendUpdate(firstClan, 10)
        );
        return this.clanServers.mapRemoteMemberships(firstClan);
    }

    async assertTheDroppedMemberStaysRemoved(removeDroppedMember)
    {
        let servers = await this.createServersWithTheMemberDropped();
        let membershipsAfterDrop = this.clanServers.mapRemoteMemberships(servers.firstClan.clan);
        let removeResult = await removeDroppedMember(servers);
        this.assert.deepStrictEqual(
            [
                membershipsAfterDrop,
                removeResult,
                Object.keys(servers.firstClan.clan.members),
                await this.receiveTheOtherServerAnswer(servers),
                ...this.clanServers.receiveMemberUpdates(servers)
            ],
            [{}, true, ['1'], {}, ['502'], {}, {2: '503'}]
        );
    }

    async testAnOwnerRemovalOfADroppedMemberKeepsItsMembershipRemoved()
    {
        await this.test('the owner removal of a member an unanswered update dropped keeps its row ID removed, its server late answer and an older update never add it back, a new join does', async () => {
            await this.assertTheDroppedMemberStaysRemoved(
                async (servers) => await ClanLeave.execute(
                    servers.firstClan.players['1'].playerSchema,
                    servers.first,
                    '2'
                )
            );
        });
    }

    async testAMembersChangeOfADroppedMemberKeepsItsMembershipRemoved()
    {
        await this.test('a received members change of a member an unanswered update dropped keeps its row ID removed, its server late answer and an older update never add it back, a new join does', async () => {
            await this.assertTheDroppedMemberStaysRemoved(
                async (servers) => await servers.first.clanCrossServerStateSync.receiveMembersChange('10', false)
            );
        });
    }

    async testAReceivedDisbandEndsTheMembershipOfADroppedMember()
    {
        await this.test('a received disband ends the membership of every member, the one an unanswered update dropped too', async () => {
            let servers = await this.createServersWithTheMemberDropped();
            let clanSync = servers.first.clanCrossServerStateSync;
            this.assert.deepStrictEqual(
                [
                    await clanSync.receiveMembersChange('10', true),
                    servers.first.clans,
                    Object.keys(clanSync.removedMembershipIds)
                ],
                [true, {}, ['501', '502']]
            );
        });
    }

    async testAMemberStoredWithoutARowIdEndsNoMembership()
    {
        await this.test('a removed member stored without a row ID ends no membership, by the owner removal or by a members change', async () => {
            let removalServers = this.createServersWithAMemberWithoutRowId();
            removalServers.first.dataServer = {getEntity: () => ({delete: async () => true})};
            let removeResult = await ClanLeave.execute(
                removalServers.firstClan.players['1'].playerSchema,
                removalServers.first,
                '2'
            );
            let changeServers = this.createServersWithAMemberWithoutRowId();
            changeServers.first.storedClanModel = {related_clan_members: [this.clanServers.storedMembers[0]]};
            let changeResult = await changeServers.first.clanCrossServerStateSync.receiveMembersChange('10', false);
            this.assert.deepStrictEqual(
                [
                    removeResult,
                    Object.keys(removalServers.firstClan.clan.members),
                    Object.keys(removalServers.first.clanCrossServerStateSync.removedMembershipIds),
                    changeResult,
                    Object.keys(changeServers.firstClan.clan.members),
                    Object.keys(changeServers.first.clanCrossServerStateSync.removedMembershipIds)
                ],
                [true, ['1'], [], true, ['1'], []]
            );
        });
    }

    createServersWithAMemberWithoutRowId()
    {
        let servers = this.clanServers.createServersWithClan([{playerId: '1', playerName: 'ImRoot', atk: 100}], []);
        servers.firstClan.clan.members['2'] = {player_id: 2, related_players: {name: 'Member'}};
        servers.first.clanCrossServerStateSync.sendMembersChange = async () => true;
        return servers;
    }

    async testAnOwnerRemovalOfAMemberPlayingHereKeepsItsMembershipRemoved()
    {
        await this.test('the owner removal of a member playing here keeps its row ID removed, an older update never adds it back, a new join does', async () => {
            let servers = this.clanServers.createServersWithClan(
                [{playerId: '1', playerName: 'ImRoot', atk: 100}, {playerId: '2', playerName: 'Member', atk: 90}],
                []
            );
            servers.first.clanCrossServerStateSync.sendMembersChange = async () => true;
            servers.first.dataServer = {getEntity: () => ({delete: async () => true})};
            let removeResult = await ClanLeave.execute(servers.firstClan.players['1'].playerSchema, servers.first, '2');
            this.assert.deepStrictEqual(
                [
                    removeResult,
                    Object.keys(servers.firstClan.clan.players),
                    Object.keys(servers.firstClan.clan.members),
                    ...this.clanServers.receiveMemberUpdates(servers)
                ],
                [true, ['1'], ['1'], ['502'], {}, {2: '503'}]
            );
        });
    }

}

module.exports.TestClanDroppedMemberMemberships = TestClanDroppedMemberMemberships;
