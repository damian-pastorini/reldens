/**
 *
 * Reldens - Test Team Pending Arrivals
 *
 * Tests the team arrivals a server waits for, on a team with members on three servers: a pending arrival is sent as a
 * member of this server in the update answers (so the other servers keep this server for a leave or disband) and a
 * received leave for it drops its record and the team copy; an arrival for a player already in a team here is refused;
 * an unclaimed arrival or a rejected scene join drops its record and the team copy without local members, and sends the
 * leave of that player with its session to the team servers (ISSUE #523); and that leave ends the team of one on the
 * owner server while a team with another member continues (ISSUE #524).
 *
 */

const { BaseTest } = require('./base-test');
const { ClanFixturesBuilder } = require('./fixtures/clan-fixtures-builder');
const { TeamsConst } = require('../lib/teams/constants');

class TestTeamPendingArrivals extends BaseTest
{

    constructor(config)
    {
        super(config);
        this.serversUrls = {self: 'http://self:8080', b: 'http://server-b:8080', c: 'http://server-c:8080'};
        this.arrivalPlayers = {
            7: {serverUrl: this.serversUrls.b, data: {name: 'owner7', player_id: 7, sessionId: 's7'}},
            6: {serverUrl: this.serversUrls.self, data: {name: 'player6', player_id: 6, sessionId: 's6'}}
        };
    }

    createRecordedServersSync(sentRequests)
    {
        let serversSync = ClanFixturesBuilder.createTeamOnThreeServers(this.serversUrls, []).serversSync;
        serversSync.sendRequest = async (serverUrl, action, targetId, payload) => {
            sentRequests.push([serverUrl, action, targetId, payload]);
            return {response: {isSuccess: true}, isServerDown: false};
        };
        return serversSync;
    }

    async testAPendingArrivalIsAMemberOfThisServerUntilItsLeave()
    {
        await this.test('a pending arrival is sent as a member of this server in the update answers and a leave for it drops its record and the team copy (ISSUE #523)', async () => {
            let serversSync = this.createRecordedServersSync([]);
            await serversSync.receiveArrival('7', {arrivingPlayerId: '6', players: this.arrivalPlayers});
            let updateAnswer = serversSync.receiveUpdate('7', {serverUrl: this.serversUrls.b, players: {7: this.arrivalPlayers[7]}});
            let leaveResult = await serversSync.receiveLeave('7', {playerId: '6', sessionId: 's6'});
            this.assert.deepStrictEqual(
                [
                    Object.keys(updateAnswer.players),
                    updateAnswer.players[6].serverUrl,
                    updateAnswer.players[6].data.sessionId,
                    leaveResult,
                    serversSync.teamsPlugin.teamChangingRoomPlayers,
                    Object.keys(serversSync.teamsPlugin.teams)
                ],
                [['6'], this.serversUrls.self, 's6', true, {}, ['1']]
            );
        });
    }

    async testAnUnclaimedArrivalSendsTheLeaveOfItsPlayer()
    {
        await this.test('an arrival for a player in another team here is refused and an unclaimed one drops its record and team copy and sends the player leave (ISSUES #523 and #524)', async () => {
            let sentRequests = [];
            let serversSync = this.createRecordedServersSync(sentRequests);
            serversSync.localPlayers['5'] = {playerSchema: {player_id: '5', currentTeam: 1}, client: {send: () => true}};
            let refusedArrival = await serversSync.receiveArrival('7', {arrivingPlayerId: '5', players: this.arrivalPlayers});
            let teamsAfterRefusal = Object.keys(serversSync.teamsPlugin.teams);
            let pendingArrival = await serversSync.receiveArrival('7', {arrivingPlayerId: '6', players: this.arrivalPlayers});
            let pendingTeamId = serversSync.teamsPlugin.teamChangingRoomPlayers['6'].teamId;
            let teamCopy = serversSync.teamsPlugin.teams[7];
            let drops = [await serversSync.dropUnclaimedArrival('5', teamCopy), await serversSync.dropUnclaimedArrival('6', teamCopy)];
            this.assert.deepStrictEqual(
                [
                    refusedArrival,
                    teamsAfterRefusal,
                    pendingArrival,
                    pendingTeamId,
                    drops,
                    serversSync.teamsPlugin.teamChangingRoomPlayers,
                    Object.keys(serversSync.teamsPlugin.teams),
                    sentRequests
                ],
                [
                    false,
                    ['1'],
                    true,
                    7,
                    [false, true],
                    {},
                    ['1'],
                    [[this.serversUrls.b, TeamsConst.SYNC.LEAVE, 7, {playerId: '6', sessionId: 's6'}]]
                ]
            );
        });
    }

    async testARejectedSceneJoinDropsThePendingArrivalsOfTheUser()
    {
        await this.test('a rejected scene join drops the pending arrivals of the user players and sends their leaves, a record of a deleted team is only dropped (ISSUE #523)', async () => {
            let sentRequests = [];
            let serversSync = this.createRecordedServersSync(sentRequests);
            await serversSync.receiveArrival('7', {arrivingPlayerId: '6', players: this.arrivalPlayers});
            serversSync.teamsPlugin.teamChangingRoomPlayers['4'] = {teamId: 1};
            serversSync.teamsPlugin.teamChangingRoomPlayers['8'] = {teamId: 99};
            await serversSync.dropRejectedArrivals({related_players: [{id: 6}, {id: 4}, {id: 8}, {id: 9}]});
            this.assert.deepStrictEqual(
                [serversSync.teamsPlugin.teamChangingRoomPlayers, Object.keys(serversSync.teamsPlugin.teams), sentRequests],
                [
                    {},
                    ['1'],
                    [
                        [this.serversUrls.b, TeamsConst.SYNC.LEAVE, 7, {playerId: '6', sessionId: 's6'}],
                        [this.serversUrls.b, TeamsConst.SYNC.LEAVE, 1, {playerId: '4', sessionId: ''}],
                        [this.serversUrls.c, TeamsConst.SYNC.LEAVE, 1, {playerId: '4', sessionId: ''}]
                    ]
                ]
            );
        });
    }

    async testAnArrivalWithNoValidOwnerIsRefused()
    {
        await this.test('an arrival with no owner entry, an invalid owner data or an owner of an unknown server is refused and leaves no team copy', async () => {
            let serversSync = this.createRecordedServersSync([]);
            let arrivingEntry = this.arrivalPlayers[6];
            let results = [];
            for(let ownerEntry of [
                false,
                {serverUrl: this.serversUrls.b, data: {name: 'owner7', player_id: 8}},
                {serverUrl: 'http://unknown:8080', data: {name: 'owner7', player_id: 7}}
            ]){
                let players = ownerEntry ? {7: ownerEntry, 6: arrivingEntry} : {6: arrivingEntry};
                results.push(await serversSync.receiveArrival('7', {arrivingPlayerId: '6', players}));
            }
            this.assert.deepStrictEqual(
                [results, Object.keys(serversSync.teamsPlugin.teams), serversSync.teamsPlugin.teamChangingRoomPlayers],
                [[false, false, false], ['1'], {}]
            );
        });
    }

    async testTheLeaveOfADroppedArrivalEndsATeamOfOne()
    {
        await this.test('the leave of a dropped arrival ends the team of one on the owner server and a team with another member continues (ISSUE #524)', async () => {
            let teamOfTwo = ClanFixturesBuilder.createTeamOnThreeServers(this.serversUrls, []);
            delete teamOfTwo.remotePlayers[3];
            let teamOfThree = ClanFixturesBuilder.createTeamOnThreeServers(this.serversUrls, []);
            let leavePayload = {playerId: '2', sessionId: 's2'};
            let leaveResults = [
                await teamOfTwo.serversSync.receiveLeave(1, leavePayload),
                await teamOfThree.serversSync.receiveLeave(1, leavePayload)
            ];
            this.assert.deepStrictEqual(
                [
                    leaveResults,
                    teamOfTwo.serversSync.teamsPlugin.teams,
                    Object.keys(teamOfThree.serversSync.teamsPlugin.teams),
                    Object.keys(teamOfThree.remotePlayers)
                ],
                [[true, true], {}, ['1'], ['3']]
            );
        });
    }

}

module.exports.TestTeamPendingArrivals = TestTeamPendingArrivals;
