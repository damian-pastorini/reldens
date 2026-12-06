/**
 *
 * Reldens - Test Team Changing Room Memberships
 *
 * Tests the membership of a team member that is not playing in a scene here yet: a pending arrival from another server
 * or a member changing the scene on this server, both kept as a changing room record. A late leave of an older
 * membership of that member never drops the record of its newer one (ISSUE #553); a leave of the current one, or the
 * owner removing that member, ends its membership (sending the leave with it) and keeps the record, so its next join
 * here gets the left message and consumes it (ISSUE #554), while the ended record is no pending arrival any more.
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

class TestTeamChangingRoomMemberships extends BaseTest
{

    constructor(config)
    {
        super(config);
        this.serversUrls = {self: 'http://self:8080', b: 'http://server-b:8080', c: 'http://server-c:8080'};
    }

    async testALateLeaveNeverDropsANewerPendingArrival()
    {
        await this.test('a late leave of an older membership never drops the pending arrival of the newer one, a leave of the current one ends it and its join gets the left message (ISSUES #553 and #554)', async () => {
            let team = ClanFixturesBuilder.createTeamWithMemberships(this.serversUrls, []);
            let serversSync = team.serversSync;
            let teamsPlugin = serversSync.teamsPlugin;
            let changingRoomPlayers = teamsPlugin.teamChangingRoomPlayers;
            await serversSync.arrivals.receiveArrival('1', {
                arrivingPlayerId: '6',
                players: {6: ClanFixturesBuilder.createMemberEntry(this.serversUrls.self, 6, 'm6-new')}
            });
            let results = [
                await serversSync.receiveLeave('1', {playerId: '6', loginCount: 5, membershipId: 'm6-old'}),
                changingRoomPlayers['6'].membershipId,
                team.membershipIds['6'],
                await serversSync.receiveLeave('1', {playerId: '6', loginCount: 5, membershipId: 'm6-new'}),
                Object.keys(serversSync.arrivals.fetchPendingArrivals(team)),
                Object.keys(team.membershipIds),
                Object.keys(serversSync.removedMembershipIds)
            ];
            let joinMessages = [];
            let arrivingMember = {player_id: '6', playerName: 'player6', sessionId: 's6', loginCount: 5};
            results.push(await CreatePlayerTeamHandler.joinExistentTeam(
                {ref: {readyState: 1}, send: (type, message) => joinMessages.push(message.act)},
                arrivingMember,
                teamsPlugin
            ));
            results.push(joinMessages, Object.keys(changingRoomPlayers), Object.keys(team.players));
            this.assert.deepStrictEqual(results, [
                true,
                'm6-new',
                'm6-new',
                true,
                [],
                ['1'],
                ['m6-old', 'm6-new'],
                false,
                [TeamsConst.ACTIONS.TEAM_LEFT],
                [],
                ['1']
            ]);
        });
    }

    async testTheTimerOfAnEndedArrivalNeverTouchesANewerMembership()
    {
        await this.test('the timer of an arrival whose membership ended only drops its record and never removes the newer membership of that player (ISSUE #555)', async () => {
            let sentRequests = [];
            let team = ClanFixturesBuilder.createTeamWithMemberships(this.serversUrls, sentRequests);
            let serversSync = team.serversSync;
            let changingRoomPlayers = serversSync.teamsPlugin.teamChangingRoomPlayers;
            await serversSync.arrivals.receiveArrival('1', {
                arrivingPlayerId: '6',
                players: {6: ClanFixturesBuilder.createMemberEntry(this.serversUrls.self, 6, 'm6')}
            });
            let endedArrival = changingRoomPlayers['6'];
            await serversSync.receiveLeave('1', {playerId: '6', loginCount: 5, membershipId: 'm6'});
            let newerEntry = ClanFixturesBuilder.createMemberEntry(this.serversUrls.b, 6, 'm6-b');
            serversSync.receiveUpdate('1', {serverUrl: this.serversUrls.b, players: {2: team.remotePlayers[2], 6: newerEntry}});
            let sentBeforeTimer = sentRequests.length;
            let timerResult = await serversSync.arrivals.dropUnclaimedArrival('6', team, endedArrival);
            this.assert.deepStrictEqual(
                [
                    timerResult,
                    Object.keys(changingRoomPlayers),
                    team.remotePlayers['6'].membershipId,
                    Object.keys(serversSync.removedMembershipIds),
                    sentRequests.length - sentBeforeTimer
                ],
                [false, [], 'm6-b', ['m6'], 0]
            );
        });
    }

    async testALeaveOfTheOnlyPendingArrivalDropsTheTeamCopy()
    {
        await this.test('a received leave of the only pending arrival of a team copy without local players drops that copy, the left message record stays (ISSUE #556)', async () => {
            let serversSync = ClanFixturesBuilder.createTeamWithMemberships(this.serversUrls, []).serversSync;
            let teamsPlugin = serversSync.teamsPlugin;
            let arrivalPlayers = {
                7: ClanFixturesBuilder.createMemberEntry(this.serversUrls.b, 7, 'm7'),
                8: ClanFixturesBuilder.createMemberEntry(this.serversUrls.c, 8, 'm8'),
                6: ClanFixturesBuilder.createMemberEntry(this.serversUrls.self, 6, 'm6')
            };
            await serversSync.arrivals.receiveArrival('7', {arrivingPlayerId: '6', players: arrivalPlayers});
            let teamsWithTheCopy = Object.keys(teamsPlugin.teams);
            let leaveResult = await serversSync.receiveLeave('7', {playerId: '6', loginCount: 5, membershipId: 'm6'});
            this.assert.deepStrictEqual(
                [teamsWithTheCopy, leaveResult, Object.keys(teamsPlugin.teams), Object.keys(teamsPlugin.teamChangingRoomPlayers)],
                [['1', '7'], true, ['1'], ['6']]
            );
        });
    }

    async leaveAsTheLastLocalMember(isLeaveStopped)
    {
        let sentRequests = [];
        let serversSync = ClanFixturesBuilder.createTeamWithMemberships(this.serversUrls, sentRequests).serversSync;
        let teamsPlugin = serversSync.teamsPlugin;
        let disbandEventsKeys = [];
        teamsPlugin.events = {
            emit: async (eventName, event) => 'reldens.beforeTeamDisband' === eventName
                && disbandEventsKeys.push(Object.keys(event))
                && isLeaveStopped
                && Object.assign(event, {continueLeave: false})
        };
        let localMember = {player_id: '6', playerName: 'player6', sessionId: 's6', loginCount: 5, currentTeam: false};
        serversSync.localPlayers['6'] = {playerSchema: localMember, client: {ref: {readyState: 1}, send: () => true}};
        await serversSync.arrivals.receiveArrival('7', {
            arrivingPlayerId: '6',
            players: {
                7: ClanFixturesBuilder.createMemberEntry(this.serversUrls.b, 7, 'm7'),
                8: ClanFixturesBuilder.createMemberEntry(this.serversUrls.c, 8, 'm8'),
                6: ClanFixturesBuilder.createMemberEntry(this.serversUrls.self, 6, 'm6')
            }
        });
        let teamsWithTheCopy = Object.keys(teamsPlugin.teams);
        await TeamLeave.execute({}, localMember, teamsPlugin);
        return [
            teamsWithTheCopy,
            Object.keys(teamsPlugin.teams),
            sentRequests.map(sentRequest => [sentRequest[0], sentRequest[1], sentRequest[3].playerId]),
            disbandEventsKeys
        ];
    }

    async testTheLastLocalMemberLeavingDropsTheTeamCopy()
    {
        let testTitle = 'the last local member leaving a team copy drops it unless a listener stops the local leave, the'
            +' leave is sent in both cases (ISSUE #558) and reldens.beforeTeamDisband fires once with continueLeave'
            +' (ISSUE #595)';
        await this.test(testTitle, async () => {
            let sentLeaves = [
                [this.serversUrls.b, TeamsConst.SYNC.LEAVE, '6'],
                [this.serversUrls.c, TeamsConst.SYNC.LEAVE, '6']
            ];
            let leaveEventsKeys = [['singleRemoveId', 'room', 'playerSchema', 'teamsPlugin', 'continueLeave']];
            this.assert.deepStrictEqual(
                [await this.leaveAsTheLastLocalMember(false), await this.leaveAsTheLastLocalMember(true)],
                [
                    [['1', '7'], ['1'], sentLeaves, leaveEventsKeys],
                    [['1', '7'], ['1', '7'], sentLeaves, leaveEventsKeys]
                ]
            );
        });
    }

    async testTheOwnerRemovalOfAMemberChangingTheSceneEndsItsMembership()
    {
        await this.test('a member changing the scene keeps its record on a late leave of an older membership, the owner removal ends it, sends its membership and its next join gets the left message (ISSUES #553 and #554)', async () => {
            let sentRequests = [];
            let team = ClanFixturesBuilder.createTeamWithMemberships(this.serversUrls, sentRequests);
            let teamsPlugin = team.serversSync.teamsPlugin;
            let changingMember = {player_id: '5', playerName: 'player5', sessionId: 's5', loginCount: 6, currentTeam: 1};
            team.join(changingMember, {ref: {readyState: 1}, send: () => true}, 'm5');
            await EndPlayerHitChangePointTeamHandler.savePlayerTeam(changingMember, teamsPlugin);
            let staleLeave = await team.serversSync.receiveLeave('1', {playerId: '5', loginCount: 6, membershipId: 'm5-old'});
            let recordsAfterStaleLeave = Object.keys(teamsPlugin.teamChangingRoomPlayers);
            let removeResult = await TeamLeave.execute({}, team.owner, teamsPlugin, '5');
            let joinMessages = [];
            let nextSceneMember = {player_id: '5', playerName: 'player5', sessionId: 's5-next', loginCount: 6};
            let nextSceneJoin = await CreatePlayerTeamHandler.joinExistentTeam(
                {ref: {readyState: 1}, send: (type, message) => joinMessages.push(message.act)},
                nextSceneMember,
                teamsPlugin
            );
            let sentLeave = {playerId: '5', loginCount: 6, membershipId: 'm5'};
            this.assert.deepStrictEqual(
                [
                    staleLeave,
                    recordsAfterStaleLeave,
                    removeResult,
                    [nextSceneJoin, joinMessages, Object.keys(teamsPlugin.teamChangingRoomPlayers), Object.keys(team.players)],
                    Object.keys(team.serversSync.removedMembershipIds),
                    sentRequests
                ],
                [
                    true,
                    ['5'],
                    true,
                    [false, [TeamsConst.ACTIONS.TEAM_LEFT], [], ['1']],
                    ['m5-old', 'm5'],
                    [
                        [this.serversUrls.b, TeamsConst.SYNC.LEAVE, 1, sentLeave],
                        [this.serversUrls.c, TeamsConst.SYNC.LEAVE, 1, sentLeave]
                    ]
                ]
            );
        });
    }

}

module.exports.TestTeamChangingRoomMemberships = TestTeamChangingRoomMemberships;
