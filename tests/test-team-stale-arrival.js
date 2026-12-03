/**
 *
 * Reldens - Test Team Stale Arrival
 *
 * Tests a failed arrival of a team disbanded while its request waited for the destination answer (ISSUE #567): the
 * owner disbands the team and forms a new one with the same owner ID meanwhile, then the failed answer of a member or
 * owner mover changes nothing (the new team is kept, no update or leave is sent), and a removal on the stale team
 * never deletes the newer team of the same owner. A copy only dropped meanwhile because another local member moved away
 * first still applies the failed arrival: the owner sends its disband to every team server (the destination included)
 * and a member is removed with its update sent.
 *
 */

const { BaseTest } = require('./base-test');
const { ClanFixturesBuilder } = require('./fixtures/clan-fixtures-builder');
const { Team } = require('../lib/teams/server/team');
const { TeamLeave } = require('../lib/teams/server/message-actions/team-leave');
const { CreatePlayerTeamHandler } = require('../lib/teams/server/event-handlers/create-player-team-handler');
const { TeamsConst } = require('../lib/teams/constants');
const { sc } = require('@reldens/utils');

class TestTeamStaleArrival extends BaseTest
{

    constructor(config)
    {
        super(config);
        this.serversUrls = {self: 'http://self:8080', b: 'http://server-b:8080', c: 'http://server-c:8080'};
    }

    createWaitingArrivalTeam(sentRequests, whileTheArrivalWaits)
    {
        let team = ClanFixturesBuilder.createTeamWithMemberships(this.serversUrls, sentRequests);
        let member = {player_id: '4', playerName: 'player4', sessionId: 's4', loginCount: 6, currentTeam: 1};
        team.join(member, {ref: {readyState: 1}, send: () => true}, 'm4');
        let sendRequest = team.serversSync.sendRequest;
        team.serversSync.sendRequest = async (serverUrl, action, targetId, payload) => {
            let answer = await sendRequest(serverUrl, action, targetId, payload);
            if(TeamsConst.SYNC.ARRIVE === action){
                await whileTheArrivalWaits();
                answer = {response: false, isServerDown: true};
            }
            return answer;
        };
        return {team, member};
    }

    createNewTeam(serversSync)
    {
        return new Team({
            owner: {player_id: 1, playerName: 'player1', sessionId: 's1-new', loginCount: 6},
            ownerClient: {send: () => true},
            sharedProperties: {},
            serversSync
        });
    }

    async failTheArrivalOfAReformedTeam(isOwnerMoving)
    {
        let sentRequests = [];
        let reformed = {newTeam: false, sentBeforeTheAnswer: 0};
        let waitingTeam = this.createWaitingArrivalTeam(sentRequests, async () => {
            let teamsPlugin = waitingTeam.team.serversSync.teamsPlugin;
            await waitingTeam.team.serversSync.removeTeamPlayer(waitingTeam.team, '');
            reformed.newTeam = this.createNewTeam(waitingTeam.team.serversSync);
            teamsPlugin.teams[1] = reformed.newTeam;
            reformed.sentBeforeTheAnswer = sentRequests.length;
        });
        return [
            await waitingTeam.team.serversSync.moveMemberToServer(
                isOwnerMoving ? waitingTeam.team.owner : waitingTeam.member,
                this.serversUrls.b
            ),
            waitingTeam.team.serversSync.teamsPlugin.teams[1] === reformed.newTeam,
            sentRequests.length - reformed.sentBeforeTheAnswer
        ];
    }

    async testAFailedArrivalOfAReformedTeamChangesNothing()
    {
        await this.test('a failed arrival of a member or of the owner of a team disbanded and formed again meanwhile keeps the new team and sends nothing (ISSUE #567)', async () => {
            this.assert.deepStrictEqual(
                [await this.failTheArrivalOfAReformedTeam(false), await this.failTheArrivalOfAReformedTeam(true)],
                [[false, true, 0], [false, true, 0]]
            );
        });
    }

    async testAFailedOwnerArrivalAfterTheLastMemberMovedStillDisbands()
    {
        await this.test('the owner arrival failing after the last local member moved away and dropped the copy still disbands the team on every server', async () => {
            let sentRequests = [];
            let team = ClanFixturesBuilder.createTeamWithMemberships(this.serversUrls, sentRequests);
            let serversSync = team.serversSync;
            let member = {player_id: '4', playerName: 'player4', sessionId: 's4', loginCount: 6, currentTeam: 1};
            team.join(member, {ref: {readyState: 1}, send: () => true}, 'm4');
            let sendRequest = serversSync.sendRequest;
            serversSync.sendRequest = async (serverUrl, action, targetId, payload) => {
                let answer = await sendRequest(serverUrl, action, targetId, payload);
                if(TeamsConst.SYNC.ARRIVE === action && '1' === String(payload.arrivingPlayerId)){
                    await serversSync.moveMemberToServer(member, this.serversUrls.b);
                    answer = {response: false, isServerDown: true};
                }
                return answer;
            };
            let ownerSession = {playerId: '', loginCount: 5, membershipId: 'm1'};
            let moveResult = await serversSync.moveMemberToServer(team.owner, this.serversUrls.b);
            let sentActions = sentRequests.map(
                sentRequest => [sentRequest[0], sentRequest[1], sentRequest[3].arrivingPlayerId || '']
            );
            let sentLeaves = sentRequests.filter(sentRequest => TeamsConst.SYNC.LEAVE === sentRequest[1]);
            this.assert.deepStrictEqual(
                [
                    moveResult,
                    Object.keys(serversSync.teamsPlugin.teams),
                    sentActions,
                    sentLeaves.map(sentRequest => sentRequest[3])
                ],
                [
                    true,
                    [],
                    [
                        [this.serversUrls.b, TeamsConst.SYNC.ARRIVE, 1],
                        [this.serversUrls.b, TeamsConst.SYNC.ARRIVE, '4'],
                        [this.serversUrls.b, TeamsConst.SYNC.LEAVE, ''],
                        [this.serversUrls.c, TeamsConst.SYNC.LEAVE, '']
                    ],
                    [ownerSession, ownerSession]
                ]
            );
        });
    }

    async joinTheCopyByArrival(serversSync, playerId)
    {
        let member = {player_id: playerId, playerName: 'player'+playerId, sessionId: 's'+playerId, loginCount: 5};
        serversSync.localPlayers[playerId] = {playerSchema: member, client: {send: () => true}};
        let players = {7: ClanFixturesBuilder.createMemberEntry(this.serversUrls.b, 7, 'm7')};
        let memberEntry = ClanFixturesBuilder.createMemberEntry(this.serversUrls.self, Number(playerId), 'm'+playerId);
        players[playerId] = memberEntry;
        await serversSync.arrivals.receiveArrival('7', {arrivingPlayerId: playerId, players});
        return member;
    }

    async testAFailedMemberArrivalAfterAnotherMemberMovedIsRemoved()
    {
        await this.test('a member arrival failing after the other local member moved away and dropped the copy removes that member and sends its leave (ISSUES #568 and #569)', async () => {
            let sentRequests = [];
            let serversSync = ClanFixturesBuilder.createTeamWithMemberships(this.serversUrls, sentRequests).serversSync;
            let members = {};
            for(let playerId of ['6', '9']){
                members[playerId] = await this.joinTheCopyByArrival(serversSync, playerId);
            }
            let copy = serversSync.teamsPlugin.teams[7];
            let sendRequest = serversSync.sendRequest;
            serversSync.sendRequest = async (serverUrl, action, targetId, payload) => {
                let answer = await sendRequest(serverUrl, action, targetId, payload);
                if(TeamsConst.SYNC.ARRIVE === action && '9' === String(payload.arrivingPlayerId)){
                    await serversSync.moveMemberToServer(members['6'], this.serversUrls.c);
                    answer = {response: false, isServerDown: true};
                }
                return answer;
            };
            let sentBeforeTheMoves = sentRequests.length;
            let moveResult = await serversSync.moveMemberToServer(members['9'], this.serversUrls.c);
            this.assert.deepStrictEqual(
                [
                    moveResult,
                    Object.keys(serversSync.teamsPlugin.teams),
                    sc.hasOwn(copy.remotePlayers, '9'),
                    Object.keys(serversSync.removedMembershipIds),
                    sentRequests.slice(sentBeforeTheMoves).map(sentRequest => [sentRequest[0], sentRequest[1]])
                ],
                [
                    true,
                    ['1'],
                    false,
                    ['m9'],
                    [
                        [this.serversUrls.c, TeamsConst.SYNC.ARRIVE],
                        [this.serversUrls.c, TeamsConst.SYNC.ARRIVE],
                        [this.serversUrls.c, TeamsConst.SYNC.LEAVE],
                        [this.serversUrls.b, TeamsConst.SYNC.LEAVE]
                    ]
                ]
            );
        });
    }

    async testTheLeaveOfAFailedMemberArrivalReachesTheDestinationThatAppliedIt()
    {
        await this.test('a member arrival applied by the destination with a lost answer sends the member leave, which disbands the copy there and closes the member team box on its join (ISSUE #569)', async () => {
            let sentRequests = [];
            let origin = ClanFixturesBuilder.createTeamWithMemberships(this.serversUrls, sentRequests);
            delete origin.remotePlayers[2];
            delete origin.remotePlayers[3];
            let member = {player_id: '4', playerName: 'player4', sessionId: 's4', loginCount: 6, currentTeam: 1};
            origin.join(member, {ref: {readyState: 1}, send: () => true}, 'm4');
            let destinationSync = ClanFixturesBuilder.createTeamWithMemberships(this.serversUrls, []).serversSync;
            delete destinationSync.teamsPlugin.teams[1];
            let sendRequest = origin.serversSync.sendRequest;
            origin.serversSync.sendRequest = async (serverUrl, action, targetId, payload) => {
                let answer = await sendRequest(serverUrl, action, targetId, payload);
                if(TeamsConst.SYNC.ARRIVE === action){
                    let appliedPlayers = Object.assign({}, payload.players);
                    appliedPlayers[4] = Object.assign({}, appliedPlayers[4], {serverUrl: this.serversUrls.self});
                    appliedPlayers[1] = Object.assign({}, appliedPlayers[1], {serverUrl: this.serversUrls.c});
                    let appliedArrival = {arrivingPlayerId: '4', players: appliedPlayers};
                    await destinationSync.arrivals.receiveArrival('1', appliedArrival);
                    answer = {response: false, isServerDown: true};
                }
                return answer;
            };
            let moveResult = await origin.serversSync.moveMemberToServer(member, this.serversUrls.b);
            let sentLeave = sentRequests.find(sentRequest => TeamsConst.SYNC.LEAVE === sentRequest[1]);
            let leaveResult = await destinationSync.receiveLeave('1', sentLeave[3]);
            let joinMessages = [];
            await CreatePlayerTeamHandler.joinExistentTeam(
                {ref: {readyState: 1}, send: (type, message) => joinMessages.push(message.act)},
                {player_id: '4', playerName: 'player4', sessionId: 's4-b', loginCount: 6},
                destinationSync.teamsPlugin
            );
            this.assert.deepStrictEqual(
                [
                    moveResult,
                    Object.keys(origin.serversSync.teamsPlugin.teams),
                    sentRequests.map(sentRequest => [sentRequest[0], sentRequest[1]]),
                    sentLeave[3],
                    leaveResult,
                    Object.keys(destinationSync.teamsPlugin.teams),
                    joinMessages
                ],
                [
                    true,
                    [],
                    [[this.serversUrls.b, TeamsConst.SYNC.ARRIVE], [this.serversUrls.b, TeamsConst.SYNC.LEAVE]],
                    {playerId: '4', loginCount: 6, membershipId: 'm4'},
                    true,
                    [],
                    [TeamsConst.ACTIONS.TEAM_LEFT]
                ]
            );
        });
    }

    async failTheArrivalAfterADestinationUpdate(isOwnerMoving)
    {
        let sentRequests = [];
        let memberMessages = [];
        let team = ClanFixturesBuilder.createTeamWithMemberships(this.serversUrls, sentRequests);
        delete team.remotePlayers[2];
        let member = {player_id: '4', playerName: 'player4', sessionId: 's4', loginCount: 6, currentTeam: 1};
        team.join(member, {ref: {readyState: 1}, send: (type, message) => memberMessages.push(message.act)}, 'm4');
        let serversSync = team.serversSync;
        let sendRequest = serversSync.sendRequest;
        serversSync.sendRequest = async (serverUrl, action, targetId, payload) => {
            let answer = await sendRequest(serverUrl, action, targetId, payload);
            if(TeamsConst.SYNC.ARRIVE === action){
                serversSync.receiveUpdate('1', {serverUrl: this.serversUrls.b, players: {}});
                answer = {response: false, isServerDown: true};
            }
            return answer;
        };
        return [
            await serversSync.moveMemberToServer(isOwnerMoving ? team.owner : member, this.serversUrls.b),
            Object.keys(serversSync.teamsPlugin.teams),
            sentRequests.filter(sentRequest => TeamsConst.SYNC.LEAVE === sentRequest[1])
                .map(sentRequest => [sentRequest[0], sentRequest[3]]),
            -1 !== Object.keys(serversSync.removedMembershipIds).indexOf(isOwnerMoving ? 'm1' : 'm4'),
            -1 !== memberMessages.indexOf(TeamsConst.ACTIONS.TEAM_LEFT)
        ];
    }

    async testAFailedArrivalAfterADestinationUpdateDroppedTheMoverStillSendsTheLeave()
    {
        await this.test('a failed arrival whose mover entry was dropped by a destination update meanwhile still ends its membership and sends its leave or the owner disband, also to the destination', async () => {
            let memberLeave = {playerId: '4', loginCount: 6, membershipId: 'm4'};
            let ownerDisband = {playerId: '', loginCount: 5, membershipId: 'm1'};
            this.assert.deepStrictEqual(
                [await this.failTheArrivalAfterADestinationUpdate(false), await this.failTheArrivalAfterADestinationUpdate(true)],
                [
                    [true, ['1'], [[this.serversUrls.c, memberLeave], [this.serversUrls.b, memberLeave]], true, true],
                    [true, [], [[this.serversUrls.c, ownerDisband], [this.serversUrls.b, ownerDisband]], true, true]
                ]
            );
        });
    }

    async testAStaleTeamRemovalNeverDeletesTheCurrentTeam()
    {
        await this.test('a removal on a stale team disbanded meanwhile never deletes the newer team of the same owner, the disband of the current one deletes it (ISSUE #567)', async () => {
            let staleTeam = ClanFixturesBuilder.createTeamWithMemberships(this.serversUrls, []);
            let serversSync = staleTeam.serversSync;
            let teamsPlugin = serversSync.teamsPlugin;
            await TeamLeave.execute({}, staleTeam.owner, teamsPlugin, false);
            let newTeam = this.createNewTeam(serversSync);
            teamsPlugin.teams[1] = newTeam;
            let staleRemoval = await serversSync.removeTeamPlayer(staleTeam, '');
            let isNewTeamKept = teamsPlugin.teams[1] === newTeam;
            let currentRemoval = await serversSync.removeTeamPlayer(newTeam, '');
            this.assert.deepStrictEqual(
                [staleRemoval, isNewTeamKept, currentRemoval, Object.keys(teamsPlugin.teams)],
                [true, true, true, []]
            );
        });
    }

}

module.exports.TestTeamStaleArrival = TestTeamStaleArrival;
