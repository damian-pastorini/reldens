/**
 *
 * Reldens - Test Team Pending Arrivals
 *
 * Tests the team arrivals a server waits for, on a team with members on three servers: a pending arrival is sent as a
 * member of this server in the update answers (so the other servers keep this server for a leave or disband) and a
 * received leave for it ends its membership (its record stays for the left message of its join) and drops the team
 * copy; an arrival for a player already in a team here is refused;
 * an unclaimed arrival or a rejected scene join drops its record and the team copy without local members, and sends the
 * leave of that player with its session to the team servers (ISSUE #523); and that leave ends the team of one on the
 * owner server while a team with another member continues (ISSUE #524).
 *
 */

const { BaseTest } = require('./base-test');
const { ClanFixturesBuilder } = require('./fixtures/clan-fixtures-builder');
const { TeamsConst } = require('../lib/teams/constants');
const { sc } = require('@reldens/utils');

class TestTeamPendingArrivals extends BaseTest
{

    constructor(config)
    {
        super(config);
        this.serversUrls = {self: 'http://self:8080', b: 'http://server-b:8080', c: 'http://server-c:8080'};
        this.arrivalPlayers = {
            7: {serverUrl: this.serversUrls.b, loginCount: 8, data: {name: 'owner7', player_id: 7, sessionId: 's7'}},
            6: {serverUrl: this.serversUrls.self, loginCount: 3, membershipId: 'm6', data: {name: 'player6', player_id: 6, sessionId: 's6'}}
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
        await this.test('a pending arrival is sent as a member of this server in the update answers and a leave for it ends its membership, keeps its record for the left message and drops the team copy (ISSUES #523 and #554)', async () => {
            let serversSync = this.createRecordedServersSync([]);
            await serversSync.arrivals.receiveArrival('7', {arrivingPlayerId: '6', players: this.arrivalPlayers});
            let updateAnswer = serversSync.receiveUpdate('7', {serverUrl: this.serversUrls.b, players: {7: this.arrivalPlayers[7]}});
            let leaveResult = await serversSync.receiveLeave('7', {playerId: '6', loginCount: 3});
            this.assert.deepStrictEqual(
                [
                    Object.keys(updateAnswer.players),
                    updateAnswer.players[6].serverUrl,
                    updateAnswer.players[6].loginCount,
                    updateAnswer.players[6].data.sessionId,
                    leaveResult,
                    Object.keys(serversSync.teamsPlugin.teamChangingRoomPlayers),
                    Object.keys(serversSync.removedMembershipIds),
                    Object.keys(serversSync.teamsPlugin.teams)
                ],
                [['6'], this.serversUrls.self, 3, 's6', true, ['6'], ['m6'], ['1']]
            );
        });
    }

    async testAnUnclaimedArrivalSendsTheLeaveOfItsPlayer()
    {
        await this.test('an arrival for a player in another team here is refused and an unclaimed one drops its record and team copy and sends the player leave (ISSUES #523 and #524)', async () => {
            let sentRequests = [];
            let serversSync = this.createRecordedServersSync(sentRequests);
            serversSync.localPlayers['5'] = {playerSchema: {player_id: '5', currentTeam: 1}, client: {send: () => true}};
            let refusedArrival = await serversSync.arrivals.receiveArrival('7', {arrivingPlayerId: '5', players: this.arrivalPlayers});
            let teamsAfterRefusal = Object.keys(serversSync.teamsPlugin.teams);
            let pendingArrival = await serversSync.arrivals.receiveArrival('7', {arrivingPlayerId: '6', players: this.arrivalPlayers});
            let pendingTeamId = serversSync.teamsPlugin.teamChangingRoomPlayers['6'].teamId;
            let teamCopy = serversSync.teamsPlugin.teams[7];
            let drops = [
                await serversSync.arrivals.dropUnclaimedArrival('5', teamCopy, {teamId: 7}),
                await serversSync.arrivals.dropUnclaimedArrival('6', teamCopy, serversSync.teamsPlugin.teamChangingRoomPlayers['6'])
            ];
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
                    [[this.serversUrls.b, TeamsConst.SYNC.LEAVE, 7, {playerId: '6', loginCount: 3, membershipId: 'm6'}]]
                ]
            );
        });
    }

    async testARejectedSceneJoinDropsThePendingArrivalsOfTheUser()
    {
        await this.test('a rejected scene join drops the pending arrivals of the user players and sends their leaves, a record of a deleted team is only dropped (ISSUE #523)', async () => {
            let sentRequests = [];
            let serversSync = this.createRecordedServersSync(sentRequests);
            await serversSync.arrivals.receiveArrival('7', {arrivingPlayerId: '6', players: this.arrivalPlayers});
            serversSync.teamsPlugin.teamChangingRoomPlayers['4'] = {teamId: 1};
            serversSync.teamsPlugin.teamChangingRoomPlayers['8'] = {teamId: 99};
            await serversSync.arrivals.dropRejectedArrivals({related_players: [{id: 6}, {id: 4}, {id: 8}, {id: 9}]});
            this.assert.deepStrictEqual(
                [serversSync.teamsPlugin.teamChangingRoomPlayers, Object.keys(serversSync.teamsPlugin.teams), sentRequests],
                [
                    {},
                    ['1'],
                    [
                        [this.serversUrls.b, TeamsConst.SYNC.LEAVE, 7, {playerId: '6', loginCount: 3, membershipId: 'm6'}],
                        [this.serversUrls.b, TeamsConst.SYNC.LEAVE, 1, {playerId: '4', loginCount: 0, membershipId: ''}],
                        [this.serversUrls.c, TeamsConst.SYNC.LEAVE, 1, {playerId: '4', loginCount: 0, membershipId: ''}]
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
                results.push(await serversSync.arrivals.receiveArrival('7', {arrivingPlayerId: '6', players}));
            }
            this.assert.deepStrictEqual(
                [results, Object.keys(serversSync.teamsPlugin.teams), serversSync.teamsPlugin.teamChangingRoomPlayers],
                [[false, false, false], ['1'], {}]
            );
        });
    }

    async testADroppedArrivalLeavesNoStaleMemberInTheTeamCopy()
    {
        await this.test('a dropped arrival removes the old remote entry of its player from the team copy and updates the local members (ISSUE #542)', async () => {
            let sentRequests = [];
            let serversSync = this.createRecordedServersSync(sentRequests);
            let localMessages = [];
            let players = Object.assign({}, this.arrivalPlayers, {
                5: {serverUrl: this.serversUrls.b, loginCount: 4, data: {name: 'player5', player_id: 5, sessionId: 's5'}}
            });
            serversSync.localPlayers['5'] = {
                playerSchema: {player_id: '5', playerName: 'player5', currentTeam: false, stats: {}, statsBase: {}},
                client: {send: (type, message) => localMessages.push(Object.keys(sc.get(message, 'players', {})))}
            };
            await serversSync.arrivals.receiveArrival('7', {arrivingPlayerId: '5', players});
            players[6] = {serverUrl: this.serversUrls.b, loginCount: 3, data: {name: 'player6', player_id: 6, sessionId: 's6'}};
            await serversSync.receiveUpdate('7', {serverUrl: this.serversUrls.b, players: {7: players[7], 6: players[6]}});
            await serversSync.arrivals.receiveArrival('7', {arrivingPlayerId: '6', players: Object.assign({}, players, {6: this.arrivalPlayers[6]})});
            localMessages.length = 0;
            await serversSync.arrivals.dropRejectedArrivals({related_players: [{id: 6}]});
            let teamCopy = serversSync.teamsPlugin.teams[7];
            this.assert.deepStrictEqual(
                [Object.keys(teamCopy.players), Object.keys(teamCopy.remotePlayers), localMessages, sentRequests.map(request => request[3])],
                [['5'], ['7'], [['7']], [{playerId: '6', loginCount: 3, membershipId: 'm6'}]]
            );
        });
    }

    async testAnOldArrivalTimerNeverDropsANewerArrival()
    {
        await this.test('the timer of a claimed arrival never drops a newer arrival of the same player to the same team (ISSUE #541)', async () => {
            let sentRequests = [];
            let serversSync = this.createRecordedServersSync(sentRequests);
            await serversSync.arrivals.receiveArrival('7', {arrivingPlayerId: '6', players: this.arrivalPlayers});
            let claimedArrival = serversSync.teamsPlugin.teamChangingRoomPlayers['6'];
            delete serversSync.teamsPlugin.teamChangingRoomPlayers['6'];
            await serversSync.arrivals.receiveArrival('7', {arrivingPlayerId: '6', players: this.arrivalPlayers});
            let newerArrival = serversSync.teamsPlugin.teamChangingRoomPlayers['6'];
            let staleDrop = await serversSync.arrivals.dropUnclaimedArrival('6', serversSync.teamsPlugin.teams[7], claimedArrival);
            this.assert.deepStrictEqual(
                [staleDrop, serversSync.teamsPlugin.teamChangingRoomPlayers['6'] === newerArrival, Object.keys(serversSync.teamsPlugin.teams), sentRequests],
                [false, true, ['1', '7'], []]
            );
        });
    }

    async testAPendingArrivalKeepsTheTeamCopyForTheOtherArrivals()
    {
        await this.test('a dropped arrival or the last local member moving away keeps the team copy another pending arrival waits for (ISSUE #540)', async () => {
            let serversSync = this.createRecordedServersSync([]);
            let players = Object.assign({
                9: {serverUrl: this.serversUrls.self, loginCount: 2, data: {name: 'player9', player_id: 9, sessionId: 's9'}}
            }, this.arrivalPlayers);
            await serversSync.arrivals.receiveArrival('7', {arrivingPlayerId: '6', players});
            await serversSync.arrivals.receiveArrival('7', {arrivingPlayerId: '9', players});
            await serversSync.arrivals.dropRejectedArrivals({related_players: [{id: 6}]});
            let teamsAfterFirstDrop = Object.keys(serversSync.teamsPlugin.teams);
            await serversSync.arrivals.dropRejectedArrivals({related_players: [{id: 9}]});
            let teamsAfterLastDrop = Object.keys(serversSync.teamsPlugin.teams);
            serversSync.teamsPlugin.teamChangingRoomPlayers['8'] = {teamId: 1};
            let owner = serversSync.teamsPlugin.teams[1].owner;
            owner.currentTeam = 1;
            let isMoved = await serversSync.moveMemberToServer(owner, this.serversUrls.b);
            this.assert.deepStrictEqual(
                [teamsAfterFirstDrop, teamsAfterLastDrop, isMoved, Object.keys(serversSync.teamsPlugin.teams)],
                [['1', '7'], ['1'], true, ['1']]
            );
        });
    }

    async testTheLeaveOfADroppedArrivalEndsATeamOfOne()
    {
        await this.test('the leave of a dropped arrival ends the team of one on the owner server and a team with another member continues (ISSUE #524)', async () => {
            let teamOfTwo = ClanFixturesBuilder.createTeamOnThreeServers(this.serversUrls, []);
            delete teamOfTwo.remotePlayers[3];
            let teamOfThree = ClanFixturesBuilder.createTeamOnThreeServers(this.serversUrls, []);
            let leavePayload = {playerId: '2', loginCount: 5};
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
