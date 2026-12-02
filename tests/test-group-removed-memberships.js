/**
 *
 * Reldens - Test Group Removed Memberships
 *
 * Tests the membership IDs of the team and clan members between servers (ISSUE #544): a member removed here, remote or
 * playing here (a team removal by the owner, a received team leave, a clan removal, a clan members change), keeps its
 * membership as removed, while a scene change or a move to another server does not, so a members list (a received update or an update answer) that a server sent before it got the removal
 * never adds that member again, while a new membership of the same player is applied; a remote entry without a
 * membership ID is never kept as removed; an arrival of a removed membership is refused and a new one is kept with its
 * membership ID; and the membership ID travels with the moves to another server and the scene changes, while every
 * accepted team invite gets a new one.
 *
 */

const { BaseTest } = require('./base-test');
const { ClanFixturesBuilder } = require('./fixtures/clan-fixtures-builder');
const { ClanServersBuilder } = require('./fixtures/clan-servers-builder');
const { TeamLeave } = require('../lib/teams/server/message-actions/team-leave');
const { TeamJoin } = require('../lib/teams/server/message-actions/team-join');
const { ClanLeave } = require('../lib/teams/server/message-actions/clan-leave');
const { CreatePlayerTeamHandler } = require('../lib/teams/server/event-handlers/create-player-team-handler');
const {
    EndPlayerHitChangePointTeamHandler
} = require('../lib/teams/server/event-handlers/end-player-hit-change-point-team-handler');
const { TeamCrossServerStateSync } = require('../lib/teams/server/team-cross-server-state-sync');
const { TeamsConst } = require('../lib/teams/constants');

class TestGroupRemovedMemberships extends BaseTest
{

    constructor(config)
    {
        super(config);
        this.serversUrls = {self: 'http://self:8080', b: 'http://server-b:8080', c: 'http://server-c:8080'};
        this.clanServers = new ClanServersBuilder();
    }

    createTeamWithMemberships(sentRequests, answerPlayers)
    {
        let team = ClanFixturesBuilder.createTeamOnThreeServers(this.serversUrls, []);
        team.owner.currentTeam = 1;
        team.remotePlayers[2].membershipId = 'm2';
        team.remotePlayers[3].membershipId = 'm3';
        team.serversSync.sendRequest = async (serverUrl, action, targetId, payload) => {
            sentRequests.push([serverUrl, action, targetId, payload]);
            return {response: {isSuccess: true, players: answerPlayers}, isServerDown: false};
        };
        return team;
    }

    createLocalMember(team, playerId, membershipId)
    {
        let playerSchema = {player_id: playerId, playerName: 'player'+playerId, sessionId: 's'+playerId, loginCount: 6};
        team.join(playerSchema, {ref: {readyState: 1}, send: () => true}, membershipId);
        playerSchema.currentTeam = 1;
        return playerSchema;
    }

    mapRemoteMemberships(group)
    {
        let memberships = {};
        for(let playerId of Object.keys(group.remotePlayers)){
            memberships[playerId] = group.remotePlayers[playerId].membershipId;
        }
        return memberships;
    }

    async testATeamMemberRemovedByTheOwnerIsNeverAddedBackByAnOlderUpdate()
    {
        await this.test('a remote and a local member removed by the owner are not added back by an update a server sent before the removal, a new membership is (ISSUE #544)', async () => {
            let team = this.createTeamWithMemberships([], {});
            let serversSync = team.serversSync;
            this.createLocalMember(team, '4', 'm4');
            let removeResults = [
                await TeamLeave.execute({}, team.owner, serversSync.teamsPlugin, '2'),
                await TeamLeave.execute({}, team.owner, serversSync.teamsPlugin, '4')
            ];
            let olderEntries = {
                2: ClanFixturesBuilder.createMemberEntry(this.serversUrls.b, 2, 'm2'),
                4: ClanFixturesBuilder.createMemberEntry(this.serversUrls.b, 4, 'm4')
            };
            serversSync.receiveUpdate('1', {serverUrl: this.serversUrls.b, players: olderEntries});
            let membershipsAfterOlderUpdate = this.mapRemoteMemberships(team);
            let newEntry = ClanFixturesBuilder.createMemberEntry(this.serversUrls.b, 2, 'm2-new');
            serversSync.receiveUpdate('1', {serverUrl: this.serversUrls.b, players: {2: newEntry}});
            this.assert.deepStrictEqual(
                [
                    removeResults,
                    Object.keys(team.serversSync.removedMembershipIds),
                    team.membershipIds,
                    membershipsAfterOlderUpdate,
                    this.mapRemoteMemberships(team)
                ],
                [[true, true], ['m2', 'm4'], {}, {3: 'm3'}, {2: 'm2-new', 3: 'm3'}]
            );
        });
    }

    async testATeamMemberLeftThroughAReceivedLeaveIsNeverAddedBackByAnOlderAnswer()
    {
        await this.test('a remote and a local member removed by a received leave are not added back by an update answer listing their older memberships (ISSUE #544)', async () => {
            let sentRequests = [];
            let staleAnswer = {
                2: ClanFixturesBuilder.createMemberEntry(this.serversUrls.b, 2, 'm2'),
                3: ClanFixturesBuilder.createMemberEntry(this.serversUrls.c, 3, 'm3'),
                5: ClanFixturesBuilder.createMemberEntry(this.serversUrls.b, 5, 'm5')
            };
            let team = this.createTeamWithMemberships(sentRequests, staleAnswer);
            let serversSync = team.serversSync;
            this.createLocalMember(team, '5', 'm5');
            let leaveResults = [
                await serversSync.receiveLeave('1', {playerId: '3', loginCount: 5}),
                await serversSync.receiveLeave('1', {playerId: '5', loginCount: 6})
            ];
            let updateResult = await serversSync.sendUpdate(team, 1);
            this.assert.deepStrictEqual(
                [
                    leaveResults,
                    updateResult,
                    sentRequests.map(sentRequest => [sentRequest[0], sentRequest[1]]),
                    Object.keys(team.serversSync.removedMembershipIds),
                    Object.keys(team.players),
                    this.mapRemoteMemberships(team)
                ],
                [[true, true], true, [[this.serversUrls.b, TeamsConst.SYNC.UPDATE]], ['m3', 'm5'], ['1'], {2: 'm2'}]
            );
        });
    }

    async testARemoteEntryWithoutMembershipIsNeverKeptAsRemoved()
    {
        await this.test('a removed remote entry without a membership ID is not kept as removed, so its next entry is applied (ISSUE #544)', async () => {
            let team = this.createTeamWithMemberships([], {});
            delete team.remotePlayers[3].membershipId;
            let serversSync = team.serversSync;
            await serversSync.receiveLeave('1', {playerId: '3', loginCount: 5});
            let entryWithoutMembership = ClanFixturesBuilder.createMemberEntry(this.serversUrls.c, 3, '');
            delete entryWithoutMembership.membershipId;
            serversSync.receiveUpdate('1', {serverUrl: this.serversUrls.c, players: {3: entryWithoutMembership}});
            this.assert.deepStrictEqual(
                [Object.keys(team.serversSync.removedMembershipIds), this.mapRemoteMemberships(team)],
                [[], {2: 'm2', 3: ''}]
            );
        });
    }

    async testAnArrivalOfARemovedMembershipIsRefused()
    {
        await this.test('an arrival of a membership removed here is refused and a new membership arrival is kept with its ID (ISSUE #544)', async () => {
            let team = this.createTeamWithMemberships([], {});
            let serversSync = team.serversSync;
            await serversSync.receiveLeave('1', {playerId: '2', loginCount: 5});
            let refusedArrival = await serversSync.arrivals.receiveArrival('1', {
                arrivingPlayerId: '2',
                players: {2: ClanFixturesBuilder.createMemberEntry(this.serversUrls.self, 2, 'm2')}
            });
            let recordsAfterRefusal = Object.keys(serversSync.teamsPlugin.teamChangingRoomPlayers);
            let pendingArrival = await serversSync.arrivals.receiveArrival('1', {
                arrivingPlayerId: '2',
                players: {2: ClanFixturesBuilder.createMemberEntry(this.serversUrls.self, 2, 'm2-new')}
            });
            this.assert.deepStrictEqual(
                [
                    refusedArrival,
                    recordsAfterRefusal,
                    Object.keys(serversSync.teamsPlugin.teams),
                    pendingArrival,
                    serversSync.teamsPlugin.teamChangingRoomPlayers['2'].membershipId,
                    serversSync.mapLocalPlayers(team)['2'].membershipId
                ],
                [false, [], ['1'], true, 'm2-new', 'm2-new']
            );
        });
    }

    async testTheMembershipTravelsWithTheMovesAndTheSceneChanges()
    {
        await this.test('the membership ID is sent with a member moving to another server and kept by a scene change join, neither one removes it (ISSUE #544)', async () => {
            let sentRequests = [];
            let team = this.createTeamWithMemberships(sentRequests, {});
            let serversSync = team.serversSync;
            let teamsPlugin = serversSync.teamsPlugin;
            let movingMember = this.createLocalMember(team, '4', 'm4');
            let isMoved = await serversSync.moveMemberToServer(movingMember, this.serversUrls.b);
            let movedEntry = Object.assign({}, team.remotePlayers['4']);
            let changingMember = this.createLocalMember(team, '5', 'm5');
            await EndPlayerHitChangePointTeamHandler.savePlayerTeam(changingMember, teamsPlugin);
            let changingRoomRecord = Object.assign({}, teamsPlugin.teamChangingRoomPlayers['5']);
            let nextSceneMember = {player_id: '5', playerName: 'player5', sessionId: 's5-next', loginCount: 6};
            await CreatePlayerTeamHandler.joinExistentTeam({send: () => true}, nextSceneMember, teamsPlugin);
            this.assert.deepStrictEqual(
                [
                    isMoved,
                    sentRequests[0][1],
                    sentRequests[0][3].players['4'].membershipId,
                    movedEntry.membershipId,
                    changingRoomRecord.membershipId,
                    team.membershipIds['5'],
                    serversSync.mapLocalPlayers(team)['5'].membershipId,
                    Object.keys(team.serversSync.removedMembershipIds)
                ],
                [true, TeamsConst.SYNC.ARRIVE, 'm4', 'm4', 'm5', 'm5', 'm5', []]
            );
        });
    }

    createTeamJoinPlugin()
    {
        return {
            teams: {},
            teamPendingInvites: {1: {2: true}},
            events: {emit: async () => true},
            teamsSharedProperties: {},
            teamCrossServerStateSync: ClanFixturesBuilder.createServersSync(
                TeamCrossServerStateSync,
                TeamsConst.SYNC.TEAMS_ROUTE,
                []
            )
        };
    }

    async testEveryAcceptedTeamInviteIsANewMembership()
    {
        await this.test('every accepted team invite gives the joining player and a new team owner new membership IDs (ISSUE #544)', async () => {
            let teamsPlugin = this.createTeamJoinPlugin();
            let owner = ClanFixturesBuilder.createOwnerSchema('1', 'owner');
            let member = ClanFixturesBuilder.createOwnerSchema('2', 'member');
            let ownerClient = {ref: {readyState: 1}, send: () => true};
            let memberClient = {ref: {readyState: 1}, send: () => true};
            let room = {
                roomId: 'town',
                playerByPlayerIdFromState: () => owner,
                activePlayerByPlayerId: () => ({client: ownerClient})
            };
            let firstJoin = await TeamJoin.execute(memberClient, {id: '1'}, room, member, teamsPlugin);
            let firstMemberships = Object.assign({}, teamsPlugin.teams['1'].membershipIds);
            teamsPlugin.teamPendingInvites['1'] = {2: true};
            let secondJoin = await TeamJoin.execute(memberClient, {id: '1'}, room, member, teamsPlugin);
            let secondMemberships = teamsPlugin.teams['1'].membershipIds;
            this.assert.deepStrictEqual(
                [
                    firstJoin,
                    secondJoin,
                    Object.keys(firstMemberships),
                    Object.keys(firstMemberships).map(playerId => firstMemberships[playerId].length),
                    firstMemberships['1'] !== firstMemberships['2'],
                    firstMemberships['1'] !== secondMemberships['1'],
                    firstMemberships['2'] !== secondMemberships['2']
                ],
                [
                    true,
                    true,
                    ['1', '2'],
                    [TeamsConst.SYNC.MEMBERSHIP_ID_LENGTH, TeamsConst.SYNC.MEMBERSHIP_ID_LENGTH],
                    true,
                    true,
                    true
                ]
            );
        });
    }

    createClanMemberEntry(membershipId)
    {
        return {
            serverUrl: this.clanServers.secondServerUrl,
            loginCount: 0,
            membershipId,
            data: {name: 'Member', player_id: '2', sessionId: '', sharedProperties: {atk: {label: 'ATK', value: 90, max: 100}}}
        };
    }

    receiveClanMemberUpdates(servers)
    {
        let clanSync = servers.first.clanCrossServerStateSync;
        let clan = servers.firstClan.clan;
        let senderUrl = this.clanServers.secondServerUrl;
        clanSync.receiveUpdate('10', {serverUrl: senderUrl, players: {2: this.createClanMemberEntry('502')}});
        let membershipsAfterOlderUpdate = this.mapRemoteMemberships(clan);
        clanSync.receiveUpdate('10', {serverUrl: senderUrl, players: {2: this.createClanMemberEntry('503')}});
        return [Object.keys(clan.serversSync.removedMembershipIds), membershipsAfterOlderUpdate, this.mapRemoteMemberships(clan)];
    }

    async testAClanMemberRemovedByTheOwnerIsNeverAddedBackByAnOlderUpdate()
    {
        await this.test('a remote clan member removed by the owner is dropped here and not added back by an older update, a new membership of it is (ISSUE #544)', async () => {
            let servers = await this.clanServers.createServersWithTheMemberOnline();
            let membershipsBeforeRemoval = this.mapRemoteMemberships(servers.firstClan.clan);
            servers.first.dataServer = {getEntity: () => ({delete: async () => true})};
            servers.firstClan.clan.serversSync.sendToServers = async () => true;
            let ownerSchema = servers.firstClan.players['1'].playerSchema;
            let removeResult = await ClanLeave.execute(ownerSchema, servers.first, '2');
            this.assert.deepStrictEqual(
                [membershipsBeforeRemoval, removeResult, ...this.receiveClanMemberUpdates(servers)],
                [{2: '502'}, true, ['502'], {}, {2: '503'}]
            );
        });
    }

    async testAClanMemberRemovedWhilePlayingHereIsNeverAddedBackByAnOlderUpdate()
    {
        await this.test('a clan member playing here removed by a members change is not added back by an older update of the other server (ISSUE #544)', async () => {
            let servers = this.clanServers.createServersWithClan(
                [{playerId: '1', playerName: 'ImRoot', atk: 100}, {playerId: '2', playerName: 'Member', atk: 90}],
                []
            );
            let ownerMember = {id: 501, player_id: 1, related_players: {name: 'ImRoot'}};
            servers.first.storedClanModel = {related_clan_members: [ownerMember]};
            let changeResult = await servers.first.clanCrossServerStateSync.receiveMembersChange('10', false);
            this.assert.deepStrictEqual(
                [changeResult, Object.keys(servers.firstClan.clan.players), ...this.receiveClanMemberUpdates(servers)],
                [true, ['1'], ['502'], {}, {2: '503'}]
            );
        });
    }

    async testAClanMembersChangeKeepsTheDroppedMembershipRemoved()
    {
        await this.test('a remote clan member dropped by a members change is not added back by an older update, a new membership of it is (ISSUE #544)', async () => {
            let servers = await this.clanServers.createServersWithTheMemberOnline();
            let ownerMember = {id: 501, player_id: 1, related_players: {name: 'ImRoot'}};
            servers.first.storedClanModel = {related_clan_members: [ownerMember]};
            let changeResult = await servers.first.clanCrossServerStateSync.receiveMembersChange('10', false);
            this.assert.deepStrictEqual(
                [changeResult, ...this.receiveClanMemberUpdates(servers)],
                [true, ['502'], {}, {2: '503'}]
            );
        });
    }

}

module.exports.TestGroupRemovedMemberships = TestGroupRemovedMemberships;
