/**
 *
 * Reldens - Test Team Changing Room Members Count
 *
 * Tests the team members kept as a changing room record (a member changing the scene here, a pending arrival from
 * another server) counted as members: a leave keeps a team of three where one member is changing the scene, the owner
 * removal accepts a member changing the scene (its join gets the left message) and refuses a non member, the owner
 * disband ends the record membership, a leave on a team copy keeps it for its pending arrival, a received leave counts
 * the pending arrival and a received disband ends it, a member changing the scene is listed to the other servers with
 * its data, its record timer drops it like a leave (a team left with one member ends), and the removal of a member with
 * an older remote entry and a newer record ends both memberships. The test file is separated from the changing room
 * memberships tests to keep each test class under the class size limit.
 *
 */

const { BaseTest } = require('./base-test');
const { ClanFixturesBuilder } = require('./fixtures/clan-fixtures-builder');
const { TeamLeave } = require('../lib/teams/server/message-actions/team-leave');
const { CreatePlayerTeamHandler } = require('../lib/teams/server/event-handlers/create-player-team-handler');
const {
    EndPlayerHitChangePointTeamHandler
} = require('../lib/teams/server/event-handlers/end-player-hit-change-point-team-handler');
const { TeamsConst } = require('../lib/teams/constants');

class TestTeamChangingRoomMembersCount extends BaseTest
{

    constructor(config)
    {
        super(config);
        this.serversUrls = {self: 'http://self:8080', b: 'http://server-b:8080', c: 'http://server-c:8080'};
    }

    createLocalTeam()
    {
        let team = ClanFixturesBuilder.createTeamWithMemberships(this.serversUrls, []);
        delete team.remotePlayers[2];
        delete team.remotePlayers[3];
        return team;
    }

    addLocalMember(team, playerId, messages)
    {
        let playerSchema = {
            player_id: playerId,
            playerName: 'player'+playerId,
            sessionId: 's'+playerId,
            loginCount: 6,
            currentTeam: 1
        };
        let client = {ref: {readyState: 1}, send: (type, message) => messages.push(message.act)};
        team.join(playerSchema, client, 'm'+playerId);
        return playerSchema;
    }

    async changeTheScene(team, playerId)
    {
        let changingMember = this.addLocalMember(team, playerId, []);
        await EndPlayerHitChangePointTeamHandler.savePlayerTeam(changingMember, team.serversSync.teamsPlugin);
        return changingMember;
    }

    async joinTheNextScene(teamsPlugin, playerId)
    {
        let joinMessages = [];
        let nextSceneMember = {player_id: playerId, playerName: 'player'+playerId, sessionId: 'next', loginCount: 6};
        await CreatePlayerTeamHandler.joinExistentTeam(
            {send: (type, message) => joinMessages.push(message.act)},
            nextSceneMember,
            teamsPlugin
        );
        return {joinMessages, currentTeam: nextSceneMember.currentTeam};
    }

    async testALeaveKeepsATeamWithAMemberChangingTheScene()
    {
        await this.test('a member leave keeps a team of three where another member is changing the scene, which joins it after', async () => {
            let team = this.createLocalTeam();
            let teamsPlugin = team.serversSync.teamsPlugin;
            let leavingMember = this.addLocalMember(team, '4', []);
            await this.changeTheScene(team, '5');
            let leaveResult = await TeamLeave.execute({}, leavingMember, teamsPlugin);
            let teamsAfterLeave = Object.keys(teamsPlugin.teams);
            let nextSceneJoin = await this.joinTheNextScene(teamsPlugin, '5');
            this.assert.deepStrictEqual(
                [leaveResult, teamsAfterLeave, Object.keys(team.players), nextSceneJoin],
                [true, ['1'], ['1', '5'], {joinMessages: [TeamsConst.ACTIONS.TEAM_UPDATE], currentTeam: 1}]
            );
        });
    }

    async testTheOwnerRemovalAndDisbandOfAMemberChangingTheScene()
    {
        await this.test('the owner removal accepts a member changing the scene and refuses a non member, the owner disband ends the record membership', async () => {
            let removalTeam = this.createLocalTeam();
            let removalPlugin = removalTeam.serversSync.teamsPlugin;
            this.addLocalMember(removalTeam, '4', []);
            await this.changeTheScene(removalTeam, '5');
            let removeAction = TeamsConst.ACTIONS.TEAM_REMOVE;
            let results = [
                await TeamLeave.fromMessage({act: removeAction, remove: '9'}, {}, removalTeam.owner, removalPlugin),
                await TeamLeave.fromMessage({act: removeAction, remove: '5'}, {}, removalTeam.owner, removalPlugin),
                Object.keys(removalTeam.serversSync.removedMembershipIds),
                Object.keys(removalTeam.players),
                (await this.joinTheNextScene(removalPlugin, '5')).joinMessages
            ];
            let disbandTeam = this.createLocalTeam();
            let disbandPlugin = disbandTeam.serversSync.teamsPlugin;
            await this.changeTheScene(disbandTeam, '5');
            results.push(
                await TeamLeave.execute({}, disbandTeam.owner, disbandPlugin, false),
                Object.keys(disbandTeam.serversSync.removedMembershipIds),
                Object.keys(disbandPlugin.teams),
                (await this.joinTheNextScene(disbandPlugin, '5')).joinMessages
            );
            this.assert.deepStrictEqual(results, [
                false,
                true,
                ['m5'],
                ['1', '4'],
                [TeamsConst.ACTIONS.TEAM_LEFT],
                true,
                ['m1', 'm5'],
                [],
                [TeamsConst.ACTIONS.TEAM_LEFT]
            ]);
        });
    }

    async testALeaveOnACopyKeepsItForItsPendingArrival()
    {
        await this.test('the last local member leaving a team copy keeps it for its pending arrival and sends only its own leave', async () => {
            let sentRequests = [];
            let serversSync = ClanFixturesBuilder.createTeamWithMemberships(this.serversUrls, sentRequests).serversSync;
            let teamsPlugin = serversSync.teamsPlugin;
            let localMember = {player_id: '6', playerName: 'player6', sessionId: 's6', loginCount: 5, currentTeam: false};
            serversSync.localPlayers['6'] = {playerSchema: localMember, client: {ref: {readyState: 1}, send: () => true}};
            let ownerEntry = ClanFixturesBuilder.createMemberEntry(this.serversUrls.b, 7, 'm7');
            await serversSync.arrivals.receiveArrival('7', {
                arrivingPlayerId: '6',
                players: {7: ownerEntry, 6: ClanFixturesBuilder.createMemberEntry(this.serversUrls.self, 6, 'm6')}
            });
            await serversSync.arrivals.receiveArrival('7', {
                arrivingPlayerId: '8',
                players: {7: ownerEntry, 8: ClanFixturesBuilder.createMemberEntry(this.serversUrls.self, 8, 'm8')}
            });
            let leaveResult = await TeamLeave.execute({}, localMember, teamsPlugin);
            this.assert.deepStrictEqual(
                [
                    leaveResult,
                    Object.keys(teamsPlugin.teams),
                    Object.keys(serversSync.arrivals.fetchPendingArrivals(teamsPlugin.teams[7])),
                    sentRequests.map(sentRequest => [sentRequest[0], sentRequest[1], sentRequest[3]])
                ],
                [
                    false,
                    ['1', '7'],
                    ['8'],
                    [[this.serversUrls.b, TeamsConst.SYNC.LEAVE, {playerId: '6', loginCount: 5, membershipId: 'm6'}]]
                ]
            );
        });
    }

    async testAReceivedLeaveCountsThePendingArrivalAndItsDisbandEndsIt()
    {
        await this.test('a received leave counts the pending arrival and keeps the copy, a received disband ends the pending arrival membership', async () => {
            let serversSync = ClanFixturesBuilder.createTeamWithMemberships(this.serversUrls, []).serversSync;
            let teamsPlugin = serversSync.teamsPlugin;
            await serversSync.arrivals.receiveArrival('7', {
                arrivingPlayerId: '8',
                players: {
                    7: ClanFixturesBuilder.createMemberEntry(this.serversUrls.b, 7, 'm7'),
                    9: ClanFixturesBuilder.createMemberEntry(this.serversUrls.c, 9, 'm9'),
                    8: ClanFixturesBuilder.createMemberEntry(this.serversUrls.self, 8, 'm8')
                }
            });
            let results = [
                await serversSync.receiveLeave('7', {playerId: '9', loginCount: 5, membershipId: 'm9'}),
                Object.keys(teamsPlugin.teams),
                Object.keys(teamsPlugin.teams[7].remotePlayers),
                await serversSync.receiveLeave('7', {playerId: '', loginCount: 5, membershipId: 'm7'}),
                Object.keys(teamsPlugin.teams),
                Object.keys(serversSync.removedMembershipIds),
                Object.keys(teamsPlugin.teamChangingRoomPlayers)
            ];
            this.assert.deepStrictEqual(results, [true, ['1', '7'], ['7'], true, ['1'], ['m9', 'm7', 'm8'], ['8']]);
        });
    }

    async testAMemberChangingTheSceneIsListedToTheOtherServers()
    {
        await this.test('a member changing the scene is listed to the other servers with its login count, membership and data', async () => {
            let team = this.createLocalTeam();
            await this.changeTheScene(team, '5');
            this.assert.deepStrictEqual(team.serversSync.mapLocalPlayers(team)['5'], {
                serverUrl: this.serversUrls.self,
                loginCount: 6,
                membershipId: 'm5',
                data: {name: 'player5', player_id: '5', sessionId: 's5', sharedProperties: {}}
            });
        });
    }

    async dropTheChangingMemberByItsTimer(isWithThirdMember)
    {
        let team = this.createLocalTeam();
        let teamsPlugin = team.serversSync.teamsPlugin;
        let ownerMessages = [];
        team.clients[1] = {ref: {readyState: 1}, send: (type, message) => ownerMessages.push(message.act)};
        if(isWithThirdMember){
            this.addLocalMember(team, '4', []);
        }
        await this.changeTheScene(team, '5');
        let changingRoomRecord = teamsPlugin.teamChangingRoomPlayers['5'];
        return [
            await team.serversSync.arrivals.dropUnclaimedArrival('5', team, changingRoomRecord),
            Object.keys(teamsPlugin.teams),
            Object.keys(teamsPlugin.teamChangingRoomPlayers),
            Object.keys(team.serversSync.removedMembershipIds),
            ownerMessages
        ];
    }

    async testTheSceneChangeRecordTimerDropsTheMemberLikeALeave()
    {
        await this.test('a scene change record never claimed is dropped by its timer like a leave, a team left with one member ends', async () => {
            let teamUpdate = TeamsConst.ACTIONS.TEAM_UPDATE;
            this.assert.deepStrictEqual(
                [await this.dropTheChangingMemberByItsTimer(true), await this.dropTheChangingMemberByItsTimer(false)],
                [
                    [true, ['1'], [], ['m5'], [teamUpdate]],
                    [true, [], [], ['m5', 'm1'], [TeamsConst.ACTIONS.TEAM_LEFT]]
                ]
            );
        });
    }

    async testTheRemovalOfAnOldRemoteEntryAndANewerRecordEndsBothMemberships()
    {
        await this.test('the removal of a member with an older remote entry and a newer pending arrival ends both memberships', async () => {
            let team = ClanFixturesBuilder.createTeamWithMemberships(this.serversUrls, []);
            let serversSync = team.serversSync;
            await serversSync.arrivals.receiveArrival('1', {
                arrivingPlayerId: '2',
                players: {2: ClanFixturesBuilder.createMemberEntry(this.serversUrls.self, 2, 'm2-new')}
            });
            serversSync.removeSinglePlayer(team, '2');
            this.assert.deepStrictEqual(
                [Object.keys(serversSync.removedMembershipIds), Object.keys(team.remotePlayers), team.membershipIds],
                [['m2', 'm2-new'], ['3'], {1: 'm1'}]
            );
        });
    }

}

module.exports.TestTeamChangingRoomMembersCount = TestTeamChangingRoomMembersCount;
