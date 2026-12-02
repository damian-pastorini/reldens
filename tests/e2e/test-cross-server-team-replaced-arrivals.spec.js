/**
 *
 * Reldens - Test Cross Server Team Replaced Arrivals
 *
 * Tests a team move to server-2 whose arrival answer comes back failed after the team it was sent for was replaced on
 * server-1 by a new team of the same owner (exclusive group, the TeamsProbe fake servers B and C listed in the old team
 * and the servers requests timeout raised for the group, the move started by the TeamsProbe move-member with the player
 * client kept in the town, and the server-2 received arrival held by TeamSyncMethodOverrides until its release, then
 * refused, ISSUE #567): a member moving while the owner disbands the team and forms a new one with another player, and
 * the owner moving while its last local member leaves (the old team dropped without local members) and joins the new
 * team the owner forms with it. The failed arrival changes nothing on server-1: the new team stays with the member box
 * listing it (and the owner box, when the owner did not move), and server-1 sends no update nor disband of the old team
 * to any server (its teams sync requests recorded from the release on, TeamSyncRequestsRecorder). The client of the
 * player whose move failed is still sent the team left message of that move (moveMemberToServer); in play that client
 * leaves the server right after, here the move-member probe keeps it in the town, so its own box is not checked.
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { CrossServerHouseAssignment } = require('./helpers/cross-server-house-assignment');
const { E2eServerInstances } = require('./helpers/e2e-server-instances');
const { TeamSteps } = require('./helpers/team-steps');
const { TeamOwnerRemovalSteps } = require('./helpers/team-owner-removal-steps');
const { RoomMessagesRecorder } = require('./helpers/room-messages-recorder');
const { SecurityApi } = require('./helpers/security-api');
const { TimeConstants } = require('./helpers/time-constants');
const { TeamsConst } = require('../../lib/teams/constants');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestCrossServerTeamReplacedArrivals
{

    static ARRIVALS_CALLS_PATH = '/api/e2e/live-objects/room-method-failures?callsKey=teamCrossServerStateSync&methodKey=receiveArrival';
    static LEAVE_MESSAGE = {act: TeamsConst.ACTIONS.TEAM_LEAVE};

    static async holdMove(context, owner, mover)
    {
        let {gameConfig, e2eGroup} = context;
        let secondServerConfig = E2eServerInstances.forServer(gameConfig, CrossServerHouseAssignment.SECOND_SERVER);
        await TeamOwnerRemovalSteps.setupFakeServers(context, owner);
        let held = await SecurityApi.request(secondServerConfig, 'POST', '/api/e2e/teams/sync-method-failure', {
            group: e2eGroup,
            targetKeys: ['arrivals'],
            methodKey: 'receiveArrival',
            holdsCount: 1,
            failuresCount: 1
        });
        expect(held.methodKey, 'Server-2 holds its next received team arrival, then refuses it: '+held.error).toBe('receiveArrival');
        let moving = SecurityApi.request(gameConfig, 'POST', '/api/e2e/teams/move-member', {
            groupId: owner.playerId,
            playerId: mover.playerId,
            serverUrl: secondServerConfig.serverBaseUrl
        });
        await expect.poll(
            async () => (await SecurityApi.request(secondServerConfig, 'GET', TestCrossServerTeamReplacedArrivals.ARRIVALS_CALLS_PATH)).held,
            {message: 'The arrival of '+mover.playerName+' waits on server-2', timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(1);
        return {secondServerConfig, moving};
    }

    static async failHeldArrival(context, owner, newMember, heldMove, message)
    {
        let {gameConfig, e2eGroup} = context;
        await TeamOwnerRemovalSteps.recordSentRequests(gameConfig, e2eGroup);
        let released = await SecurityApi.request(heldMove.secondServerConfig, 'POST', '/api/e2e/live-objects/held-calls-release', {});
        expect(released.released, 'The held arrival is released and server-2 refuses it').toBe(1);
        expect(await heldMove.moving, 'The failed arrival of the replaced team changes nothing on server-1').toEqual({moved: false});
        await TeamSteps.expectTeams(gameConfig, [[owner.playerId, TeamSteps.sortedIds([owner, newMember])]], message);
        await TeamSteps.expectMemberBox(newMember, owner);
        await TeamOwnerRemovalSteps.expectSentRequests(gameConfig, owner.page, [], 'Server-1 sends no update nor disband of the replaced team');
    }

    static async runReplacedTeamMemberArrivalTest(context)
    {
        let {gameConfig} = context;
        let {owner, members, others} = await TeamOwnerRemovalSteps.enterTeam(context, 1);
        let newMember = others[1];
        let heldMove = await TestCrossServerTeamReplacedArrivals.holdMove(context, owner, members[0]);
        await RoomMessagesRecorder.sendMessage(owner.page, TestCrossServerTeamReplacedArrivals.LEAVE_MESSAGE);
        await TeamSteps.expectTeams(gameConfig, [], 'The owner disbands its team while the arrival of its member waits on server-2');
        await TeamSteps.formTeam(gameConfig, owner, [newMember]);
        await TestCrossServerTeamReplacedArrivals.failHeldArrival(
            context,
            owner,
            newMember,
            heldMove,
            'The failed arrival of the member of the disbanded team keeps the new team of the same owner'
        );
        await expect(owner.page.locator('#box-'+TeamsConst.KEY+owner.playerId+' .team-player-'+newMember.playerId), 'The owner box keeps listing the new member')
            .toHaveCount(1, {timeout: TimeConstants.SERVER_RESPONSE});
    }

    static async runReplacedTeamOwnerArrivalTest(context)
    {
        let {gameConfig} = context;
        let {owner, members} = await TeamOwnerRemovalSteps.enterTeam(context, 1);
        let [member] = members;
        let heldMove = await TestCrossServerTeamReplacedArrivals.holdMove(context, owner, owner);
        await RoomMessagesRecorder.sendMessage(member.page, TestCrossServerTeamReplacedArrivals.LEAVE_MESSAGE);
        await TeamSteps.expectTeams(gameConfig, [], 'The last local member leaving drops the team whose owner arrival waits on server-2');
        await TeamSteps.formTeam(gameConfig, owner, [member]);
        await TestCrossServerTeamReplacedArrivals.failHeldArrival(
            context,
            owner,
            member,
            heldMove,
            'The failed arrival of the owner of the replaced team keeps its new team'
        );
    }

    static run()
    {
        test.describe('Cross Server Team Replaced Arrivals', () => {
            test('a failed member arrival of a team its owner disbanded and formed again keeps the new team', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamReplacedArrivals.runReplacedTeamMemberArrivalTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a failed owner arrival of a team replaced by a new team of the same owner keeps the new team', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamReplacedArrivals.runReplacedTeamOwnerArrivalTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
        });
    }

}

TestCrossServerTeamReplacedArrivals.run();
