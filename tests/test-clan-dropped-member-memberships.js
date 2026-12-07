/**
 *
 * Reldens - Test Clan Dropped Member Memberships
 *
 * Tests the membership of a clan member already dropped here by an unanswered update (its remote entry gone without an
 * ended membership): removed by the owner here or by a received members change, its stored member row ID is kept as
 * removed, so the late answer of its server and an older update listing that row never add it back, while a new join
 * (a new row ID) is applied; a received disband ends that membership too, the owner removal of a member playing here
 * keeps its membership removed the same way, a member removed and joined again on another server (stored with another
 * row ID) has only its old row ID ended, a join that replaces the row kept for the player ends the old row ID (the same
 * row or a new member ends nothing), and a member stored without a row ID ends no membership.
 *
 */

const { BaseTest } = require('./base-test');
const { ClanServersBuilder } = require('./fixtures/clan-servers-builder');
const { ClanFixturesBuilder } = require('./fixtures/clan-fixtures-builder');
const { FetchStubRouteDispatcher } = require('./fixtures/fetch-stub-route-dispatcher');
const { ClanLeave } = require('../lib/teams/server/message-actions/clan-leave');

class TestClanDroppedMemberMemberships extends BaseTest
{

    constructor(config)
    {
        super(config);
        this.clanServers = new ClanServersBuilder();
        this.joinedAgainMember = {id: 504, player_id: 2, related_players: {name: 'Member'}};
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
        await this.test('a member stored without a row ID ends no membership: removed by the owner or by a members change, or stored again with a row ID', async () => {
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
            let storedAgainServers = this.createServersWithAMemberWithoutRowId();
            storedAgainServers.first.storedClanModel = {
                related_clan_members: [[...this.clanServers.storedMembers].shift(), this.joinedAgainMember]
            };
            let storedAgainSync = storedAgainServers.first.clanCrossServerStateSync;
            let storedAgainResult = await storedAgainSync.receiveMembersChange('10', false);
            this.assert.deepStrictEqual(
                [
                    removeResult,
                    Object.keys(removalServers.firstClan.clan.members),
                    Object.keys(removalServers.first.clanCrossServerStateSync.removedMembershipIds),
                    changeResult,
                    Object.keys(changeServers.firstClan.clan.members),
                    Object.keys(changeServers.first.clanCrossServerStateSync.removedMembershipIds),
                    storedAgainResult,
                    Object.keys(storedAgainServers.firstClan.clan.members),
                    Object.keys(storedAgainSync.removedMembershipIds)
                ],
                [true, ['1'], [], true, ['1'], [], true, ['1', '2'], []]
            );
        });
    }

    async testAMemberJoinedAgainWithAnotherRowEndsItsOldRow()
    {
        await this.test('a members change of a member removed and joined again on another server ends only its old row ID and applies the new one, a later removal and a delayed update with the old row never list it', async () => {
            let servers = this.clanServers.createServersWithClan(
                [{playerId: '1', playerName: 'ImRoot', atk: 100}],
                []
            );
            let clanSync = servers.first.clanCrossServerStateSync;
            let ownerMember = [...this.clanServers.storedMembers].shift();
            servers.first.storedClanModel = {related_clan_members: [ownerMember, this.joinedAgainMember]};
            let joinedAgainResult = await clanSync.receiveMembersChange('10', false);
            let afterJoinedAgain = [
                joinedAgainResult,
                servers.firstClan.clan.members['2'].id,
                Object.keys(clanSync.removedMembershipIds)
            ];
            servers.first.storedClanModel = {related_clan_members: [ownerMember]};
            let removalResult = await clanSync.receiveMembersChange('10', false);
            this.assert.deepStrictEqual(
                [
                    afterJoinedAgain,
                    removalResult,
                    Object.keys(servers.firstClan.clan.members),
                    ...this.clanServers.receiveMemberUpdates(servers)
                ],
                [[true, 504, ['502']], true, ['1'], ['502', '504'], {}, {2: '503'}]
            );
        });
    }

    async testAJoinReplacingTheRowOfThePlayerEndsTheOldRow()
    {
        await this.test('a clan join that replaces the row kept for the player ends the old row ID, the same row or a new member ends nothing, a later removal and a delayed update with the old row never list it', async () => {
            let servers = this.clanServers.createServersWithClan(
                [{playerId: '1', playerName: 'ImRoot', atk: 100}],
                []
            );
            servers.first.dataServer = {getEntity: () => ({delete: async () => true})};
            servers.first.clanCrossServerStateSync.sendMembersChange = async () => true;
            let clan = servers.firstClan.clan;
            let clanSync = servers.first.clanCrossServerStateSync;
            let client = {ref: {readyState: 1}, send: () => true};
            let ownerSchema = servers.firstClan.players['1'].playerSchema;
            let joinerSchema = ClanFixturesBuilder.createOwnerSchema('3', 'Joiner');
            let memberSchema = ClanFixturesBuilder.createOwnerSchema('2', 'Member');
            let endedAfterJoins = [];
            for(let joining of [
                {playerSchema: ownerSchema, memberModel: clan.members['1']},
                {playerSchema: joinerSchema, memberModel: {id: 505, player_id: 3}},
                {playerSchema: memberSchema, memberModel: this.joinedAgainMember}
            ]){
                clan.join(joining.playerSchema, client, joining.memberModel);
                endedAfterJoins.push(Object.keys(clanSync.removedMembershipIds));
            }
            let removeResult = await ClanLeave.execute(ownerSchema, servers.first, '2');
            this.assert.deepStrictEqual(
                [
                    endedAfterJoins,
                    removeResult,
                    Object.keys(clan.members),
                    ...this.clanServers.receiveMemberUpdates(servers)
                ],
                [[[], [], ['502']], true, ['1', '3'], ['502', '504'], {}, {2: '503'}]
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
                    servers.first.leaveEvents,
                    servers.first.leaveEventsData,
                    ...this.clanServers.receiveMemberUpdates(servers)
                ],
                [
                    true,
                    ['1'],
                    ['1'],
                    [[this.clanServers.removeMemberEvent, '2', false]],
                    [[this.clanServers.leaveEventKeys, this.clanServers.ownerRemovedUpdate]],
                    ['502'],
                    {},
                    {2: '503'}
                ]
            );
        });
    }

}

module.exports.TestClanDroppedMemberMemberships = TestClanDroppedMemberMemberships;
