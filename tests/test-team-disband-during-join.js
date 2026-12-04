/**
 *
 * Reldens - Test Team Disband During Join
 *
 * Tests that a local team disband deletes the stored team before its leave is sent to the team servers (ISSUE #576):
 * an invite of the owner accepted while that leave waits for the other servers creates and keeps a new stored team with
 * the owner and the joined player, never the emptied one; a disband returns whether its leave was sent (true when every
 * team server answered it, false when one did not) with the team already deleted while it is sent, and a disband
 * stopped by a reldens.beforeTeamDisband listener returns false, keeps the team and still sends its leave.
 *
 */

const { BaseTest } = require('./base-test');
const { ClanFixturesBuilder } = require('./fixtures/clan-fixtures-builder');
const { TeamJoin } = require('../lib/teams/server/message-actions/team-join');
const { TeamLeave } = require('../lib/teams/server/message-actions/team-leave');
const { TeamsConst } = require('../lib/teams/constants');

class TestTeamDisbandDuringJoin extends BaseTest
{

    constructor(config)
    {
        super(config);
        this.serversUrls = {self: 'http://self:8080', b: 'http://server-b:8080', c: 'http://server-c:8080'};
    }

    async testAnInviteAcceptedWhileTheDisbandIsSentCreatesANewTeam()
    {
        await this.test('an invite of the owner accepted while its disband leave is sent creates and keeps a new team with the owner and the joined player (ISSUE #576)', async () => {
            let sentRequests = [];
            let team = ClanFixturesBuilder.createTeamWithMemberships(this.serversUrls, sentRequests);
            let teamsPlugin = Object.assign(team.serversSync.teamsPlugin, {
                teamPendingInvites: {1: {4: true}},
                teamsSharedProperties: {},
                teamCrossServerStateSync: team.serversSync
            });
            let joiner = ClanFixturesBuilder.createOwnerSchema('4', 'player4');
            let client = {ref: {readyState: 1}, send: () => true};
            let room = {
                roomId: 'town',
                playerByPlayerIdFromState: () => team.owner,
                activePlayerByPlayerId: () => ({client})
            };
            let joinResults = [];
            team.serversSync.sendRequest = async (serverUrl, action) => {
                sentRequests.push([serverUrl, action]);
                if(this.serversUrls.b === serverUrl){
                    joinResults.push(await TeamJoin.execute(client, {id: 1}, room, joiner, teamsPlugin));
                }
                return {response: {isSuccess: true}, isServerDown: false};
            };
            let disbandResult = await TeamLeave.execute({}, team.owner, teamsPlugin, false);
            let joinedTeam = teamsPlugin.teams[1];
            this.assert.deepStrictEqual(
                [
                    disbandResult,
                    joinResults,
                    sentRequests,
                    Object.keys(teamsPlugin.teams),
                    team !== joinedTeam,
                    Object.keys(team.players),
                    Object.keys(joinedTeam.players),
                    Object.keys(joinedTeam.membershipIds),
                    'm1' !== joinedTeam.membershipIds[1],
                    [team.owner.currentTeam, joiner.currentTeam]
                ],
                [
                    true,
                    [true],
                    [[this.serversUrls.b, TeamsConst.SYNC.LEAVE], [this.serversUrls.c, TeamsConst.SYNC.LEAVE]],
                    ['1'],
                    true,
                    [],
                    ['1', '4'],
                    ['1', '4'],
                    true,
                    [1, 1]
                ]
            );
        });
    }

    async testADisbandReturnsWhetherItsLeaveWasSent()
    {
        await this.test('a disband deletes the team before its leave is sent and returns whether every team server answered it, a stopped disband returns false, keeps the team and still sends', async () => {
            let disbands = [
                {response: {isSuccess: true}, continueDisband: true},
                {response: false, continueDisband: true},
                {response: {isSuccess: true}, continueDisband: false}
            ];
            let results = [];
            for(let disband of disbands){
                let team = ClanFixturesBuilder.createTeamWithMemberships(this.serversUrls, []);
                let teamsPlugin = team.serversSync.teamsPlugin;
                let storedTeamsWhileSent = [];
                teamsPlugin.events = {
                    emit: async (eventName, event) => Object.assign(event, {continueDisband: disband.continueDisband})
                };
                team.serversSync.sendRequest = async () => {
                    storedTeamsWhileSent.push(Object.keys(teamsPlugin.teams));
                    return {response: disband.response, isServerDown: false};
                };
                results.push([
                    await TeamLeave.execute({}, team.owner, teamsPlugin, false),
                    storedTeamsWhileSent,
                    Object.keys(teamsPlugin.teams)
                ]);
            }
            this.assert.deepStrictEqual(
                results,
                [
                    [true, [[], []], []],
                    [false, [[], []], []],
                    [false, [['1'], ['1']], ['1']]
                ]
            );
        });
    }

}

module.exports.TestTeamDisbandDuringJoin = TestTeamDisbandDuringJoin;
