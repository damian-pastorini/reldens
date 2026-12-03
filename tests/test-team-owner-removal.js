/**
 *
 * Reldens - Test Team Owner Removal
 *
 * Tests that removing the team owner always disbands the team, on every path that removed it as a single member before:
 * the expired scene change record of the owner, its unclaimed or rejected pending arrival on a team copy, its failed
 * arrival to another server (the disband with its session reaches the destination that applied the arrival with a
 * lost answer), a received leave of the owner (an older membership is ignored), the owner removing its own ID, and the
 * owner accepting the invite of another team (its old team is disbanded and it joins the new one).
 *
 */

const { BaseTest } = require('./base-test');
const { ClanFixturesBuilder } = require('./fixtures/clan-fixtures-builder');
const { TeamLeave } = require('../lib/teams/server/message-actions/team-leave');
const { TeamJoin } = require('../lib/teams/server/message-actions/team-join');
const {
    EndPlayerHitChangePointTeamHandler
} = require('../lib/teams/server/event-handlers/end-player-hit-change-point-team-handler');
const { TeamsConst } = require('../lib/teams/constants');

class TestTeamOwnerRemoval extends BaseTest
{

    constructor(config)
    {
        super(config);
        this.serversUrls = {self: 'http://self:8080', b: 'http://server-b:8080', c: 'http://server-c:8080'};
    }

    createTeamWithLocalMember(sentRequests, memberMessages)
    {
        let team = ClanFixturesBuilder.createTeamWithMemberships(this.serversUrls, sentRequests);
        let member = {player_id: '4', playerName: 'player4', sessionId: 's4', loginCount: 6, currentTeam: 1};
        team.join(member, {ref: {readyState: 1}, send: (type, message) => memberMessages.push(message.act)}, 'm4');
        return team;
    }

    async receiveOwnerArrival(serversSync)
    {
        return await serversSync.arrivals.receiveArrival('7', {
            arrivingPlayerId: '7',
            players: {
                7: ClanFixturesBuilder.createMemberEntry(this.serversUrls.self, 7, 'm7'),
                8: ClanFixturesBuilder.createMemberEntry(this.serversUrls.b, 8, 'm8')
            }
        });
    }

    async testTheExpiredSceneChangeRecordOfTheOwnerDisbandsTheTeam()
    {
        await this.test('the expired scene change record of the owner disbands the team, every member leaves and the leave of the owner is sent (case a)', async () => {
            let sentRequests = [];
            let memberMessages = [];
            let team = this.createTeamWithLocalMember(sentRequests, memberMessages);
            let teamsPlugin = team.serversSync.teamsPlugin;
            await EndPlayerHitChangePointTeamHandler.savePlayerTeam(team.owner, teamsPlugin);
            let ownerRecord = teamsPlugin.teamChangingRoomPlayers['1'];
            let sentLeave = {playerId: '1', loginCount: 5, membershipId: 'm1'};
            let dropResult = await team.serversSync.arrivals.dropUnclaimedArrival('1', team, ownerRecord);
            let expectedLeaves = [this.serversUrls.b, this.serversUrls.c].map(
                serverUrl => [serverUrl, TeamsConst.SYNC.LEAVE, 1, sentLeave]
            );
            let removedMembershipIds = Object.keys(team.serversSync.removedMembershipIds);
            this.assert.deepStrictEqual(
                [dropResult, Object.keys(teamsPlugin.teams), memberMessages, removedMembershipIds, sentRequests],
                [true, [], [TeamsConst.ACTIONS.TEAM_LEFT], ['m1', 'm2', 'm3', 'm4'], expectedLeaves]
            );
        });
    }

    async testTheUnclaimedOrRejectedArrivalOfTheOwnerDisbandsTheCopy()
    {
        await this.test('the unclaimed or rejected pending arrival of the owner disbands the team copy (cases b and c)', async () => {
            let results = [];
            for(let dropArrival of [
                async (serversSync) => await serversSync.arrivals.dropUnclaimedArrival(
                    '7',
                    serversSync.teamsPlugin.teams[7],
                    serversSync.teamsPlugin.teamChangingRoomPlayers['7']
                ),
                async (serversSync) => await serversSync.arrivals.dropRejectedArrivals({related_players: [{id: 7}]})
            ]){
                let serversSync = ClanFixturesBuilder.createTeamWithMemberships(this.serversUrls, []).serversSync;
                let isArrivalKept = await this.receiveOwnerArrival(serversSync);
                await dropArrival(serversSync);
                results.push([
                    isArrivalKept,
                    Object.keys(serversSync.teamsPlugin.teams),
                    Object.keys(serversSync.removedMembershipIds)
                ]);
            }
            this.assert.deepStrictEqual(results, [[true, ['1'], ['m7', 'm8']], [true, ['1'], ['m7', 'm8']]]);
        });
    }

    async testTheFailedArrivalOfTheOwnerDisbandsTheTeamOnEveryServer()
    {
        await this.test('the failed arrival of the owner disbands the team, sends the disband with its session and the destination that applied it disbands its copy (case d)', async () => {
            let sentRequests = [];
            let memberMessages = [];
            let team = this.createTeamWithLocalMember(sentRequests, memberMessages);
            delete team.remotePlayers[3];
            let sendRequest = team.serversSync.sendRequest;
            team.serversSync.sendRequest = async (serverUrl, action, targetId, payload) => {
                let recordedAnswer = await sendRequest(serverUrl, action, targetId, payload);
                if(TeamsConst.SYNC.ARRIVE === action){
                    recordedAnswer = {response: false, isServerDown: true};
                }
                return recordedAnswer;
            };
            let moveResult = await team.serversSync.moveMemberToServer(team.owner, this.serversUrls.c);
            let destinationSync = ClanFixturesBuilder.createTeamWithMemberships(this.serversUrls, []).serversSync;
            let arrival = sentRequests.find(sentRequest => TeamsConst.SYNC.ARRIVE === sentRequest[1]);
            let lostAnswerArrival = Object.assign({}, arrival[3], {players: Object.assign({}, arrival[3].players)});
            lostAnswerArrival.players[1] = Object.assign({}, lostAnswerArrival.players[1], {serverUrl: this.serversUrls.self});
            await destinationSync.arrivals.receiveArrival('1', lostAnswerArrival);
            let disband = sentRequests.find(
                sentRequest => this.serversUrls.c === sentRequest[0] && TeamsConst.SYNC.LEAVE === sentRequest[1]
            );
            let disbandResult = await destinationSync.receiveLeave('1', disband[3]);
            let sentActions = sentRequests.map(sentRequest => [sentRequest[0], sentRequest[1]]);
            let expectedActions = [[this.serversUrls.c, TeamsConst.SYNC.ARRIVE]].concat(
                [this.serversUrls.c, this.serversUrls.b].map(serverUrl => [serverUrl, TeamsConst.SYNC.LEAVE])
            );
            let ownerTeams = Object.keys(team.serversSync.teamsPlugin.teams);
            let destinationTeams = Object.keys(destinationSync.teamsPlugin.teams);
            let ownerDisband = {playerId: '', loginCount: 5, membershipId: 'm1'};
            this.assert.deepStrictEqual(
                [moveResult, ownerTeams, memberMessages, sentActions, disband[3], disbandResult, destinationTeams],
                [true, [], [TeamsConst.ACTIONS.TEAM_LEFT], expectedActions, ownerDisband, true, []]
            );
        });
    }

    async receiveOwnerLeaveOnACopy(membershipId)
    {
        let memberMessages = [];
        let serversSync = ClanFixturesBuilder.createTeamWithMemberships(this.serversUrls, []).serversSync;
        let localMember = {player_id: '6', playerName: 'player6', sessionId: 's6', loginCount: 5, currentTeam: false};
        let memberClient = {ref: {readyState: 1}, send: (type, message) => memberMessages.push(message.act)};
        serversSync.localPlayers['6'] = {playerSchema: localMember, client: memberClient};
        let arrivalPlayers = {};
        for(let memberServer of [[7, this.serversUrls.b], [8, this.serversUrls.c], [6, this.serversUrls.self]]){
            let memberId = [...memberServer].shift();
            arrivalPlayers[memberId] = ClanFixturesBuilder.createMemberEntry([...memberServer].pop(), memberId, 'm'+memberId);
        }
        await serversSync.arrivals.receiveArrival('7', {arrivingPlayerId: '6', players: arrivalPlayers});
        return [
            await serversSync.receiveLeave('7', {playerId: '7', loginCount: 5, membershipId}),
            Object.keys(serversSync.teamsPlugin.teams),
            -1 !== memberMessages.indexOf(TeamsConst.ACTIONS.TEAM_LEFT)
        ];
    }

    async testAReceivedLeaveOfTheOwnerDisbandsTheCopy()
    {
        await this.test('a received leave of the owner current membership disbands the team copy, one of an older membership is ignored (case e)', async () => {
            this.assert.deepStrictEqual(
                [await this.receiveOwnerLeaveOnACopy('m7'), await this.receiveOwnerLeaveOnACopy('m7-old')],
                [[true, ['1'], true], [true, ['1', '7'], false]]
            );
        });
    }

    async testTheOwnerRemovingItsOwnIdDisbandsTheTeam()
    {
        await this.test('the owner removing its own ID disbands the team and sends the disband with its session (case f)', async () => {
            let sentRequests = [];
            let memberMessages = [];
            let team = this.createTeamWithLocalMember(sentRequests, memberMessages);
            let teamsPlugin = team.serversSync.teamsPlugin;
            let removeResult = await TeamLeave.fromMessage(
                {act: TeamsConst.ACTIONS.TEAM_REMOVE, remove: '1'},
                {},
                team.owner,
                teamsPlugin
            );
            let sentDisband = {playerId: '', loginCount: 5, membershipId: 'm1'};
            let expectedDisbands = [this.serversUrls.b, this.serversUrls.c].map(
                serverUrl => [serverUrl, TeamsConst.SYNC.LEAVE, 1, sentDisband]
            );
            this.assert.deepStrictEqual(
                [removeResult, Object.keys(teamsPlugin.teams), memberMessages, sentRequests],
                [true, [], [TeamsConst.ACTIONS.TEAM_LEFT], expectedDisbands]
            );
        });
    }

    async testACopyCreatedByItsOwnerArrivalNeverSyncsWithThisServer()
    {
        await this.test('a team copy created by its own owner arrival never sends a sync request to this server: its servers, its queued update, its unanswered servers and the leave of the dropped owner arrival only target the other servers (ISSUE #565)', async () => {
            let sentRequests = [];
            let serversSync = ClanFixturesBuilder.createTeamWithMemberships(this.serversUrls, sentRequests).serversSync;
            let ownerOnlyCopySync = ClanFixturesBuilder.createTeamWithMemberships(this.serversUrls, []).serversSync;
            await ownerOnlyCopySync.arrivals.receiveArrival('7', {
                arrivingPlayerId: '7',
                players: {7: ClanFixturesBuilder.createMemberEntry(this.serversUrls.self, 7, 'm7')}
            });
            await this.receiveOwnerArrival(serversSync);
            let copy = serversSync.teamsPlugin.teams[7];
            let copyServers = serversSync.fetchGroupServersUrls(copy);
            let sendRequest = serversSync.sendRequest;
            serversSync.sendRequest = async () => ({response: false, isServerDown: true});
            await serversSync.sendUpdate(copy, 7);
            let unansweredServers = [...copy.unansweredServersUrls];
            serversSync.sendRequest = sendRequest;
            await serversSync.arrivals.dropUnclaimedArrival('7', copy, serversSync.teamsPlugin.teamChangingRoomPlayers['7']);
            this.assert.deepStrictEqual(
                [
                    copyServers,
                    ownerOnlyCopySync.queueUpdate(ownerOnlyCopySync.teamsPlugin.teams[7], 7),
                    unansweredServers,
                    sentRequests.map(sentRequest => [sentRequest[0], sentRequest[1], sentRequest[3].playerId])
                ],
                [[this.serversUrls.b], false, [this.serversUrls.b], [[this.serversUrls.b, TeamsConst.SYNC.LEAVE, '7']]]
            );
        });
    }

    async testTheOwnerJoiningAnotherTeamDisbandsItsOldTeam()
    {
        await this.test('the owner accepting the invite of another team disbands its old team and joins the new one', async () => {
            let memberMessages = [];
            let team = this.createTeamWithLocalMember([], memberMessages);
            delete team.remotePlayers[2];
            delete team.remotePlayers[3];
            let teamsPlugin = Object.assign(team.serversSync.teamsPlugin, {
                teamPendingInvites: {9: {1: true}},
                teamsSharedProperties: {},
                teamCrossServerStateSync: team.serversSync
            });
            let newOwner = {player_id: 9, playerName: 'player9', sessionId: 's9', currentTeam: false};
            let room = {
                roomId: 1,
                playerByPlayerIdFromState: () => newOwner,
                activePlayerByPlayerId: () => ({client: {ref: {readyState: 1}, send: () => true}})
            };
            let joinResult = await TeamJoin.execute({send: () => true}, {id: 9}, room, team.owner, teamsPlugin);
            this.assert.deepStrictEqual(
                [joinResult, Object.keys(teamsPlugin.teams), Object.keys(teamsPlugin.teams[9].players), memberMessages],
                [true, ['9'], ['1', '9'], [TeamsConst.ACTIONS.TEAM_LEFT]]
            );
        });
    }

}

module.exports.TestTeamOwnerRemoval = TestTeamOwnerRemoval;
