/**
 *
 * Reldens - Test Teams Cancelled Leave Syncs
 *
 * Tests that a listener stopping the local part of a leave never stops the other servers sync: a clan member
 * disconnecting with reldens.clanDisconnectAfterSendUpdate stopped is still dropped from the other server clan
 * (ISSUE #531), and a team disband or member leave with reldens.beforeTeamDisband stopped still sends the disband or
 * the leave, with its session, to the servers of the members removed here (ISSUE #532); each path emits
 * reldens.beforeTeamDisband once, the disband with continueDisband and the leave with continueLeave (ISSUE #595).
 *
 */

const { BaseTest } = require('./base-test');
const { ClanServersBuilder } = require('./fixtures/clan-servers-builder');
const { ClanFixturesBuilder } = require('./fixtures/clan-fixtures-builder');
const { ClanDisconnect } = require('../lib/teams/server/message-actions/clan-disconnect');
const { TeamLeave } = require('../lib/teams/server/message-actions/team-leave');
const { TeamsConst } = require('../lib/teams/constants');

class TestTeamsCancelledLeaveSyncs extends BaseTest
{

    constructor(config)
    {
        super(config);
        this.clanServers = new ClanServersBuilder();
        this.serversUrls = {self: 'http://self:8080', b: 'http://server-b:8080', c: 'http://server-c:8080'};
    }

    async testAStoppedClanDisconnectUpdateStillDropsTheMemberOnTheOtherServer()
    {
        await this.test('a clan member disconnecting with its local clan update stopped is still dropped on the other server (ISSUE #531)', async () => {
            let servers = this.clanServers.createServersWithClan(
                [{playerId: '1', playerName: 'ImRoot', atk: 100}, {playerId: '2', playerName: 'Member', atk: 90}],
                []
            );
            servers.first.events = {emit: async (eventName, event) => 'reldens.clanDisconnectAfterSendUpdate' === eventName
                && Object.assign(event, {continueLeave: false})};
            let disconnectResult = true;
            await this.clanServers.withServersFetch(servers, async () => {
                await this.clanServers.sendClanUpdate(servers.firstClan.clan);
                disconnectResult = await ClanDisconnect.disconnectPlayer(servers.firstClan.players['2'].playerSchema, servers.first);
            });
            this.assert.deepStrictEqual(
                [disconnectResult, Object.keys(servers.firstClan.clan.players), Object.keys(servers.secondClan.clan.remotePlayers)],
                [false, ['1'], ['1']]
            );
        });
    }

    createStoppedDisbandTeam(sentRequests, stoppedEvents)
    {
        let team = ClanFixturesBuilder.createTeamOnThreeServers(this.serversUrls, []);
        team.owner.currentTeam = 1;
        team.serversSync.sendRequest = async (serverUrl, action, targetId, payload) => {
            sentRequests.push([serverUrl, action, targetId, payload]);
            return {response: {isSuccess: true}, isServerDown: false};
        };
        team.serversSync.teamsPlugin.events = {emit: async (eventName, event) => 'reldens.beforeTeamDisband' === eventName
            && stoppedEvents.push([eventName, Object.keys(event)])
            && Object.assign(event, {continueDisband: false, continueLeave: false})};
        return team;
    }

    async testAStoppedTeamDisbandOrLeaveStillTellsTheOtherServers()
    {
        let testTitle = 'a team disband or member leave with its local part stopped still sends the disband or leave to'
            +' the other servers (ISSUE #532), each path emitting reldens.beforeTeamDisband once (ISSUE #595)';
        await this.test(testTitle, async () => {
            let disbandRequests = [];
            let disbandEvents = [];
            let disbandTeam = this.createStoppedDisbandTeam(disbandRequests, disbandEvents);
            delete disbandTeam.remotePlayers[3];
            let disbandPlugin = disbandTeam.serversSync.teamsPlugin;
            let disbandResult = await TeamLeave.execute({}, disbandTeam.owner, disbandPlugin, false);
            let leaveRequests = [];
            let leaveEvents = [];
            let leaveTeam = this.createStoppedDisbandTeam(leaveRequests, leaveEvents);
            let leaveResult = await TeamLeave.execute({}, leaveTeam.owner, leaveTeam.serversSync.teamsPlugin, '2');
            let eventKeys = ['singleRemoveId', 'room', 'playerSchema', 'teamsPlugin'];
            this.assert.deepStrictEqual(
                [
                    disbandResult,
                    disbandRequests,
                    Object.keys(disbandPlugin.teams),
                    disbandEvents,
                    leaveResult,
                    leaveRequests,
                    Object.keys(leaveTeam.remotePlayers),
                    leaveEvents
                ],
                [
                    false,
                    [[this.serversUrls.b, TeamsConst.SYNC.LEAVE, 1, {playerId: '', loginCount: 5, membershipId: ''}]],
                    ['1'],
                    [['reldens.beforeTeamDisband', [...eventKeys, 'continueDisband']]],
                    false,
                    [
                        [this.serversUrls.b, TeamsConst.SYNC.LEAVE, 1, {playerId: '2', loginCount: 5, membershipId: ''}],
                        [this.serversUrls.c, TeamsConst.SYNC.LEAVE, 1, {playerId: '2', loginCount: 5, membershipId: ''}]
                    ],
                    ['3'],
                    [['reldens.beforeTeamDisband', [...eventKeys, 'continueLeave']]]
                ]
            );
        });
    }

}

module.exports.TestTeamsCancelledLeaveSyncs = TestTeamsCancelledLeaveSyncs;
