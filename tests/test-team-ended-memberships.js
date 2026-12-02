/**
 *
 * Reldens - Test Team Ended Memberships
 *
 * Tests the ended team and clan memberships kept by the servers sync for the server life (ISSUES #548 and #549): they
 * outlive the team copy a server drops when its last local member moves away and the clan it unloads, so the group
 * created or loaded again never adds a removed member from an older members list; a disbanded team is never created
 * again by an arrival sent before its disband, while a new team of the same owner is; and a received leave or disband
 * names the membership it ends, so a late one never removes the newer membership of the player nor the newer team of
 * the owner, while the one of the current membership applies and a disband ends the membership of every member; and an
 * ended membership is kept for its lifetime and dropped by the next ended membership after it (ISSUE #552).
 *
 */

const { BaseTest } = require('./base-test');
const { ClanFixturesBuilder } = require('./fixtures/clan-fixtures-builder');
const { ClanServersBuilder } = require('./fixtures/clan-servers-builder');
const { Team } = require('../lib/teams/server/team');
const { TeamLeave } = require('../lib/teams/server/message-actions/team-leave');
const { ClanLeave } = require('../lib/teams/server/message-actions/clan-leave');
const { CreatePlayerTeamHandler } = require('../lib/teams/server/event-handlers/create-player-team-handler');
const {
    EndPlayerHitChangePointTeamHandler
} = require('../lib/teams/server/event-handlers/end-player-hit-change-point-team-handler');
const { TeamsConst } = require('../lib/teams/constants');

class TestTeamEndedMemberships extends BaseTest
{

    constructor(config)
    {
        super(config);
        this.serversUrls = {self: 'http://self:8080', b: 'http://server-b:8080', c: 'http://server-c:8080'};
        this.clanServers = new ClanServersBuilder();
    }

    createArrivalPlayers(ownerMembershipId, arrivingMembershipId)
    {
        return {
            1: ClanFixturesBuilder.createMemberEntry(this.serversUrls.b, 1, ownerMembershipId),
            2: ClanFixturesBuilder.createMemberEntry(this.serversUrls.b, 2, 'm2'),
            6: ClanFixturesBuilder.createMemberEntry(this.serversUrls.self, 6, arrivingMembershipId)
        };
    }

    async testATeamDroppedAndCreatedAgainKeepsItsEndedMemberships()
    {
        await this.test('a team copy dropped when its last local member moved away and created again by an arrival never adds back a member removed before (ISSUE #548)', async () => {
            let team = ClanFixturesBuilder.createTeamWithMemberships(this.serversUrls, []);
            let serversSync = team.serversSync;
            let teams = serversSync.teamsPlugin.teams;
            await TeamLeave.execute({}, team.owner, serversSync.teamsPlugin, '2');
            let isOwnerMoved = await serversSync.moveMemberToServer(team.owner, this.serversUrls.b);
            let teamsAfterMove = Object.keys(teams);
            let arrivalPayload = {arrivingPlayerId: '6', players: this.createArrivalPlayers('m1', 'm6')};
            let isArrivalKept = await serversSync.arrivals.receiveArrival('1', arrivalPayload);
            this.assert.deepStrictEqual(
                [
                    isOwnerMoved,
                    teamsAfterMove,
                    isArrivalKept,
                    Object.keys(teams),
                    Object.keys(teams[1].remotePlayers),
                    Object.keys(serversSync.removedMembershipIds)
                ],
                [true, [], true, ['1'], ['1'], ['m2']]
            );
        });
    }

    async testADisbandedTeamIsNeverCreatedAgainByAnOlderArrival()
    {
        await this.test('a team disbanded here is never created again by an arrival sent before the disband, a new team of the same owner is (ISSUE #548)', async () => {
            let team = ClanFixturesBuilder.createTeamWithMemberships(this.serversUrls, []);
            let serversSync = team.serversSync;
            let teams = serversSync.teamsPlugin.teams;
            let disbandResult = await TeamLeave.execute({}, team.owner, serversSync.teamsPlugin, false);
            let olderArrival = {arrivingPlayerId: '6', players: this.createArrivalPlayers('m1', 'm6')};
            let isOlderArrivalKept = await serversSync.arrivals.receiveArrival('1', olderArrival);
            let teamsAfterOlderArrival = Object.keys(teams);
            let newArrival = {arrivingPlayerId: '6', players: this.createArrivalPlayers('m1-new', 'm6-new')};
            let isNewArrivalKept = await serversSync.arrivals.receiveArrival('1', newArrival);
            this.assert.deepStrictEqual(
                [
                    disbandResult,
                    Object.keys(serversSync.removedMembershipIds),
                    isOlderArrivalKept,
                    teamsAfterOlderArrival,
                    isNewArrivalKept,
                    Object.keys(teams)
                ],
                [true, ['m1', 'm2', 'm3'], false, [], true, ['1']]
            );
        });
    }

    async testALateLeaveNeverRemovesANewerMembership()
    {
        await this.test('a late leave or disband of an ended membership is ignored and kept as ended, the one of the current membership applies and a disband ends every member (ISSUE #549)', async () => {
            let team = ClanFixturesBuilder.createTeamWithMemberships(this.serversUrls, []);
            let serversSync = team.serversSync;
            let newMember = {player_id: '4', playerName: 'player4', sessionId: 's4', loginCount: 6};
            team.join(newMember, {send: () => true}, 'm4-new');
            let results = [
                await serversSync.receiveLeave('1', {playerId: '4', loginCount: 6, membershipId: 'm4-old'}),
                Object.keys(team.players),
                await serversSync.receiveLeave('1', {playerId: '', loginCount: 5, membershipId: 'm1-old'}),
                Object.keys(serversSync.teamsPlugin.teams),
                await serversSync.receiveLeave('1', {playerId: '4', loginCount: 6, membershipId: 'm4-new'}),
                Object.keys(team.players),
                await serversSync.receiveLeave('1', {playerId: '', loginCount: 5, membershipId: 'm1'}),
                Object.keys(serversSync.teamsPlugin.teams),
                Object.keys(serversSync.removedMembershipIds)
            ];
            this.assert.deepStrictEqual(results, [
                true,
                ['1', '4'],
                true,
                ['1'],
                true,
                ['1'],
                true,
                [],
                ['m4-old', 'm1-old', 'm4-new', 'm1', 'm2', 'm3']
            ]);
        });
    }

    async testAnIgnoredOlderLoginLeaveKeepsTheCurrentMembership()
    {
        await this.test('a leave or disband ignored as an older login keeps the current membership it names, a leave of another membership or an unknown team ends it (ISSUE #551)', async () => {
            let team = ClanFixturesBuilder.createTeamWithMemberships(this.serversUrls, []);
            let serversSync = team.serversSync;
            team.join({player_id: '4', playerName: 'player4', sessionId: 's4', loginCount: 6}, {send: () => true}, 'm4');
            let results = [
                await serversSync.receiveLeave('1', {playerId: '4', loginCount: 5, membershipId: 'm4'}),
                await serversSync.receiveLeave('1', {playerId: '', loginCount: 4, membershipId: 'm1'}),
                Object.keys(team.players),
                Object.keys(serversSync.teamsPlugin.teams),
                await serversSync.receiveLeave('1', {playerId: '4', loginCount: 5, membershipId: 'm4-old'}),
                await serversSync.receiveLeave('9', {playerId: '4', loginCount: 6, membershipId: 'm4-other-team'}),
                Object.keys(serversSync.removedMembershipIds)
            ];
            this.assert.deepStrictEqual(
                results,
                [true, true, ['1', '4'], ['1'], true, false, ['m4-old', 'm4-other-team']]
            );
        });
    }

    async testTheLastMemberLeaveIsSentAsItsOwnLeave()
    {
        await this.test('a member leaving a team of two sends its own leave, which ends the team only where that membership is still held (ISSUE #549)', async () => {
            let sentPayloads = [];
            let senderTeam = ClanFixturesBuilder.createTeamWithMemberships(this.serversUrls, []);
            delete senderTeam.remotePlayers[3];
            senderTeam.serversSync.sendRequest = async (serverUrl, action, targetId, payload) => {
                sentPayloads.push([serverUrl, action, targetId, payload]);
                return {response: {isSuccess: true}, isServerDown: false};
            };
            let leaveResult = await TeamLeave.execute({}, senderTeam.owner, senderTeam.serversSync.teamsPlugin, '2');
            let receiverTeam = ClanFixturesBuilder.createTeamWithMemberships(this.serversUrls, []);
            delete receiverTeam.remotePlayers[3];
            let receivedLeave = await receiverTeam.serversSync.receiveLeave('1', sentPayloads[0][3]);
            this.assert.deepStrictEqual(
                [leaveResult, sentPayloads, receivedLeave, Object.keys(receiverTeam.serversSync.teamsPlugin.teams)],
                [
                    true,
                    [[this.serversUrls.b, TeamsConst.SYNC.LEAVE, 1, {playerId: '2', loginCount: 5, membershipId: 'm2'}]],
                    true,
                    []
                ]
            );
        });
    }

    async testASceneChangeNeverJoinsATeamFormedAgain()
    {
        await this.test('a member changing the scene while its team was disbanded and formed again by the owner gets the left message, a pending arrival joins (ISSUE #550)', async () => {
            let team = ClanFixturesBuilder.createTeamWithMemberships(this.serversUrls, []);
            let teamsPlugin = team.serversSync.teamsPlugin;
            let changingMember = {player_id: '5', playerName: 'player5', sessionId: 's5', loginCount: 6, currentTeam: 1};
            team.join(changingMember, {send: () => true}, 'm5');
            await EndPlayerHitChangePointTeamHandler.savePlayerTeam(changingMember, teamsPlugin);
            teamsPlugin.teams[1] = new Team({
                owner: team.owner,
                ownerClient: {send: () => true},
                membershipIds: {1: 'm1-new'},
                sharedProperties: {},
                serversSync: team.serversSync
            });
            let memberMessages = [];
            let nextSceneMember = {player_id: '5', playerName: 'player5', sessionId: 's5-next', loginCount: 6};
            let sceneJoin = await CreatePlayerTeamHandler.joinExistentTeam(
                {ref: {readyState: 1}, send: (type, message) => memberMessages.push(message.act)},
                nextSceneMember,
                teamsPlugin
            );
            let arrivalPayload = {arrivingPlayerId: '6', players: this.createArrivalPlayers('m1-new', 'm6')};
            await team.serversSync.arrivals.receiveArrival('1', arrivalPayload);
            let arrivingMember = {player_id: '6', playerName: 'player6', sessionId: 's6', loginCount: 5};
            await CreatePlayerTeamHandler.joinExistentTeam({send: () => true}, arrivingMember, teamsPlugin);
            this.assert.deepStrictEqual(
                [sceneJoin, memberMessages, nextSceneMember.currentTeam, Object.keys(teamsPlugin.teams[1].players)],
                [false, [TeamsConst.ACTIONS.TEAM_LEFT], false, ['1', '6']]
            );
        });
    }

    async testADroppedArrivalEndsItsMembership()
    {
        await this.test('an arrival dropped by a rejected scene join ends its membership here (ISSUE #548)', async () => {
            let team = ClanFixturesBuilder.createTeamWithMemberships(this.serversUrls, []);
            let serversSync = team.serversSync;
            await serversSync.arrivals.receiveArrival('1', {arrivingPlayerId: '6', players: this.createArrivalPlayers('m1', 'm6')});
            let pendingMembership = team.membershipIds['6'];
            await serversSync.arrivals.dropRejectedArrivals({related_players: [{id: 6}]});
            this.assert.deepStrictEqual(
                [pendingMembership, team.membershipIds, Object.keys(serversSync.removedMembershipIds)],
                ['m6', {1: 'm1'}, ['m6']]
            );
        });
    }

    async testAClanLoadedAgainKeepsItsEndedMemberships()
    {
        await this.test('a clan unloaded after a member was removed and loaded again never adds that member back from an older update (ISSUE #548)', async () => {
            let servers = await this.clanServers.createServersWithTheMemberOnline();
            let clanSync = servers.first.clanCrossServerStateSync;
            servers.first.dataServer = {getEntity: () => ({delete: async () => true})};
            clanSync.sendToServers = async () => true;
            await ClanLeave.execute(servers.firstClan.players['1'].playerSchema, servers.first, '2');
            delete servers.first.clans[10];
            let reloaded = this.clanServers.loadClanWithPlayers(servers.first, [{playerId: '1', playerName: 'ImRoot', atk: 100}]);
            let senderUrl = this.clanServers.secondServerUrl;
            let olderEntry = {
                serverUrl: senderUrl,
                loginCount: 0,
                membershipId: '502',
                data: {name: 'Member', player_id: '2', sessionId: ''}
            };
            clanSync.receiveUpdate('10', {serverUrl: senderUrl, players: {2: olderEntry}});
            this.assert.deepStrictEqual(
                [Object.keys(clanSync.removedMembershipIds), Object.keys(reloaded.clan.remotePlayers)],
                [['502'], []]
            );
        });
    }

    async testTheEndedMembershipsAreDroppedAfterTheirLifetime()
    {
        await this.test('an ended membership is kept for its lifetime and dropped by the next ended membership after it (ISSUE #552)', async () => {
            let team = ClanFixturesBuilder.createTeamWithMemberships(this.serversUrls, []);
            let serversSync = team.serversSync;
            let startTime = Date.now();
            serversSync.keepEndedMembership('m-old');
            serversSync.keepEndedMembership('m-young');
            let youngExpiresAt = serversSync.removedMembershipIds['m-young'];
            serversSync.removedMembershipIds['m-old'] = startTime - 1;
            let keptBeforeTheNextEnd = Object.keys(serversSync.removedMembershipIds);
            serversSync.keepEndedMembership('');
            let lifetimeMs = TeamsConst.SYNC.ENDED_MEMBERSHIP_LIFETIME_MS;
            let oldMembershipEntry = ClanFixturesBuilder.createMemberEntry(this.serversUrls.b, 7, 'm-old');
            let youngMembershipEntry = ClanFixturesBuilder.createMemberEntry(this.serversUrls.b, 8, 'm-young');
            this.assert.deepStrictEqual(
                [
                    startTime + lifetimeMs <= youngExpiresAt && Date.now() + lifetimeMs >= youngExpiresAt,
                    keptBeforeTheNextEnd,
                    Object.keys(serversSync.removedMembershipIds),
                    serversSync.isRemoteEntry(team, '7', oldMembershipEntry),
                    serversSync.isRemoteEntry(team, '8', youngMembershipEntry)
                ],
                [true, ['m-old', 'm-young'], ['m-young'], true, false]
            );
        });
    }

}

module.exports.TestTeamEndedMemberships = TestTeamEndedMemberships;
