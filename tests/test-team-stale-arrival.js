/**
 *
 * Reldens - Test Team Stale Arrival
 *
 * Tests a failed arrival of a team disbanded while its request waited for the destination answer (ISSUE #567): the
 * owner disbands the team and forms a new one with the same owner ID meanwhile, then the failed answer of a member or
 * owner mover changes nothing (the new team is kept, no update or leave is sent), and a removal on the stale team
 * never deletes the newer team of the same owner.
 *
 */

const { BaseTest } = require('./base-test');
const { ClanFixturesBuilder } = require('./fixtures/clan-fixtures-builder');
const { Team } = require('../lib/teams/server/team');
const { TeamLeave } = require('../lib/teams/server/message-actions/team-leave');
const { TeamsConst } = require('../lib/teams/constants');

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
            delete teamsPlugin.teams[1];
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
