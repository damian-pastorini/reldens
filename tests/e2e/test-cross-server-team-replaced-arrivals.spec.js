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
 * team the owner forms with it. The failed arrival keeps the new team on server-1 with the member box listing it (and
 * the owner box, when the owner did not move); the member move sends nothing (the disband already removed the mover),
 * while the owner move, still listed in its dropped old team, sends the disband of that old team to its servers with
 * the old owner membership (a server holding the new team ignores it, ISSUE #568), its teams sync requests recorded
 * from the release on (TeamSyncRequestsRecorder). And ISSUE #568: the owner arrival held on server-2 while the last
 * local member moves there (server-1 drops its copy), then applied by server-2 with its answer lost on server-1
 * (readServerAnswer failing once after one pass), sends the disband with the owner session: server-2 ends its copy and
 * the fake server C gets only that disband; two members moving to server-2 where the second arrival is refused: server-1
 * removes the second one, keeps the team and sends its leave (ISSUE #569), server-2 drops it from its copy. And ISSUE
 * #569: a member arrival server-2 applied with its answer lost on server-1 ends the team of two on server-1 and its leave
 * ends the server-2 copy (both boxes closed, server-1 sends the arrival then the leave, never an update); with the
 * owner playing on server-2, the member move from server-1 to the third (fake) server C failing ends the team of two
 * on server-2 and server-1 drops its team left without local members. The client of the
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
const { RoomObjectsApi } = require('./helpers/room-objects-api');
const { GameplayE2eStateApi } = require('./helpers/gameplay-e2e-state-api');
const { SecurityApi } = require('./helpers/security-api');
const { TimeConstants } = require('./helpers/time-constants');
const { TeamsConst } = require('../../lib/teams/constants');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestCrossServerTeamReplacedArrivals
{

    static ARRIVALS_CALLS_PATH = '/api/e2e/live-objects/room-method-failures?callsKey=teamCrossServerStateSync&methodKey=receiveArrival';
    static ANSWER_READS_PATH = '/api/e2e/live-objects/room-method-failures?callsKey=teamCrossServerStateSync&methodKey=readServerAnswer';
    static LEAVE_MESSAGE = {act: TeamsConst.ACTIONS.TEAM_LEAVE};

    static async overrideSyncMethod(serverConfig, e2eGroup, targetKeys, methodKey, behavior)
    {
        let override = await SecurityApi.request(
            serverConfig,
            'POST',
            '/api/e2e/teams/sync-method-failure',
            Object.assign({group: e2eGroup, targetKeys, methodKey}, behavior)
        );
        expect(override.methodKey, 'The '+methodKey+' calls of the server are overridden: '+override.error).toBe(methodKey);
    }

    static async moveToSecondServer(gameConfig, owner, mover, expectedMove, message)
    {
        let moved = await SecurityApi.request(gameConfig, 'POST', '/api/e2e/teams/move-member', {
            groupId: owner.playerId,
            playerId: mover.playerId,
            serverUrl: E2eServerInstances.forServer(gameConfig, CrossServerHouseAssignment.SECOND_SERVER).serverBaseUrl
        });
        expect(moved, message).toEqual(expectedMove);
    }

    static async holdMove(context, owner, mover, failuresCount = 1)
    {
        let {gameConfig, e2eGroup} = context;
        let secondServerConfig = E2eServerInstances.forServer(gameConfig, CrossServerHouseAssignment.SECOND_SERVER);
        let fakeState = await TeamOwnerRemovalSteps.setupFakeServers(context, owner);
        await TestCrossServerTeamReplacedArrivals.overrideSyncMethod(secondServerConfig, e2eGroup, ['arrivals'], 'receiveArrival', {holdsCount: 1, failuresCount});
        let moving = SecurityApi.request(gameConfig, 'POST', '/api/e2e/teams/move-member', {
            groupId: owner.playerId,
            playerId: mover.playerId,
            serverUrl: secondServerConfig.serverBaseUrl
        });
        await expect.poll(
            async () => (await SecurityApi.request(secondServerConfig, 'GET', TestCrossServerTeamReplacedArrivals.ARRIVALS_CALLS_PATH)).held,
            {message: 'The arrival of '+mover.playerName+' waits on server-2', timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(1);
        return {secondServerConfig, moving, fakeState};
    }

    static async runOwnerLostAnswerAfterMemberMoveTest(context)
    {
        let {gameConfig, e2eGroup} = context;
        let {owner, members} = await TeamOwnerRemovalSteps.enterTeam(context, 1);
        await TestCrossServerTeamReplacedArrivals.overrideSyncMethod(gameConfig, e2eGroup, [], 'readServerAnswer', {passesCount: 1, failuresCount: 1});
        let heldMove = await TestCrossServerTeamReplacedArrivals.holdMove(context, owner, owner, 0);
        await TestCrossServerTeamReplacedArrivals.moveToSecondServer(
            gameConfig,
            owner,
            members[0],
            {moved: true},
            'The last local member moves to server-2 while the owner arrival waits there'
        );
        await TeamSteps.expectTeams(gameConfig, [], 'Server-1 drops its team copy once its last local member moved');
        let released = await SecurityApi.request(heldMove.secondServerConfig, 'POST', '/api/e2e/live-objects/held-calls-release', {});
        expect(released.released, 'The held owner arrival is released and server-2 applies it').toBe(1);
        expect(await heldMove.moving, 'The owner arrival with its answer lost on server-1 sends the disband of its team').toEqual({moved: true});
        let answerReads = await SecurityApi.request(gameConfig, 'GET', TestCrossServerTeamReplacedArrivals.ANSWER_READS_PATH);
        let arrivalCalls = await SecurityApi.request(heldMove.secondServerConfig, 'GET', TestCrossServerTeamReplacedArrivals.ARRIVALS_CALLS_PATH);
        expect(
            [answerReads.done, arrivalCalls.called, arrivalCalls.done],
            'Server-1 lost one answer and server-2 applied both arrivals (the member and the owner ones)'
        ).toEqual([1, 2, 0]);
        await TeamSteps.expectTeams(heldMove.secondServerConfig, [], 'The disband with the owner session ends the server-2 copy that applied the owner arrival');
        await TeamOwnerRemovalSteps.expectOnlyDisbandSent(gameConfig, owner, heldMove.fakeState, 'The fake server C gets the disband of the owner');
    }

    static async runSecondMemberRefusedArrivalTest(context)
    {
        let {gameConfig, e2eGroup} = context;
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let {owner, members} = await TeamOwnerRemovalSteps.enterTeam(context);
        let [firstMover, secondMover] = members;
        let fakeState = await TeamOwnerRemovalSteps.setupFakeServers(context, owner);
        await TestCrossServerTeamReplacedArrivals.overrideSyncMethod(secondServerConfig, e2eGroup, ['arrivals'], 'receiveArrival', {passesCount: 1, failuresCount: 1});
        await TestCrossServerTeamReplacedArrivals.moveToSecondServer(gameConfig, owner, firstMover, {moved: true}, 'The first member arrival on server-2 is applied');
        await TeamSteps.expectTeams(
            secondServerConfig,
            [[owner.playerId, TeamSteps.sortedIds([owner, secondMover])]],
            'The server-2 copy lists the owner and the second member playing on server-1'
        );
        await TestCrossServerTeamReplacedArrivals.moveToSecondServer(
            gameConfig,
            owner,
            secondMover,
            {moved: true},
            'The second member arrival is refused by server-2 and its leave is answered by every team server'
        );
        await TeamSteps.expectTeams(
            gameConfig,
            [[owner.playerId, TeamSteps.sortedIds([owner, firstMover, ...TeamSteps.FAKE_MEMBERS])]],
            'Server-1 removes the member whose arrival failed and keeps the team'
        );
        await expect(secondMover.page.locator('#box-'+TeamsConst.KEY+owner.playerId), 'The member whose move failed gets its team box closed')
            .toHaveCount(0, {timeout: TimeConstants.SERVER_RESPONSE});
        await TeamSteps.expectTeams(secondServerConfig, [[owner.playerId, [owner.playerId]]], 'The leave of the member removes it from the server-2 copy');
        await TeamOwnerRemovalSteps.expectOnlyDisbandSent(gameConfig, owner, fakeState, 'The fake server C gets only the leave of the member (ISSUE #569)', secondMover);
    }

    static async runMemberLostAnswerTest(context)
    {
        let {gameConfig, e2eGroup} = context;
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let {owner, members} = await TeamOwnerRemovalSteps.enterTeam(context, 1);
        let [mover] = members;
        await TestCrossServerTeamReplacedArrivals.overrideSyncMethod(gameConfig, e2eGroup, [], 'readServerAnswer', {failuresCount: 1});
        await TeamOwnerRemovalSteps.recordSentRequests(gameConfig, e2eGroup);
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE, mover);
        expect(
            (await SecurityApi.request(gameConfig, 'GET', TestCrossServerTeamReplacedArrivals.ANSWER_READS_PATH)).done,
            'Server-1 loses the answer of the member arrival server-2 applied'
        ).toBe(1);
        await TeamOwnerRemovalSteps.expectDisbanded(
            [gameConfig, secondServerConfig],
            owner,
            [owner, mover],
            'The member arrival with its answer lost ends the team of two on server-1, and its leave ends the server-2 copy'
        );
        await TeamOwnerRemovalSteps.expectSentRequests(
            gameConfig,
            owner.page,
            [TeamsConst.SYNC.ARRIVE, TeamsConst.SYNC.LEAVE].map(action => ({serverUrl: secondServerConfig.serverBaseUrl, action, targetId: String(owner.playerId)})),
            'Server-1 sends the member arrival and then its leave to server-2, never an update (ISSUE #569)'
        );
    }

    static async runMemberFailedToThirdServerTest(context)
    {
        let {gameConfig, e2eGroup} = context;
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let {owner, members} = await TeamOwnerRemovalSteps.enterTeam(context, 1);
        let [mover] = members;
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE, owner);
        await TeamSteps.expectTeams(secondServerConfig, [[owner.playerId, TeamSteps.sortedIds([owner, mover])]], 'Server-2 holds the team of two with its owner there');
        await TeamSteps.expectMemberBox(mover, owner);
        let fakeState = await TeamOwnerRemovalSteps.setupFakeServers(context, owner);
        await TeamSteps.setFakeServerMode(gameConfig, 'c', 'fail');
        await TeamOwnerRemovalSteps.recordSentRequests(gameConfig, e2eGroup);
        let moved = await SecurityApi.request(gameConfig, 'POST', '/api/e2e/teams/move-member', {groupId: owner.playerId, playerId: mover.playerId, key: 'c'});
        expect(moved, 'The member move to the third server C fails and its leave is not answered by C').toEqual({moved: false});
        await TeamOwnerRemovalSteps.expectDisbanded(
            [secondServerConfig, gameConfig],
            owner,
            [owner, mover],
            'The leave of the member whose move to a third server failed ends the team of two on server-2 (its owner there)'
        );
        await TeamOwnerRemovalSteps.expectSentRequests(
            gameConfig,
            mover.page,
            [
                {serverUrl: fakeState.servers.c.serverUrl, action: TeamsConst.SYNC.ARRIVE, targetId: String(owner.playerId)},
                ...[secondServerConfig.serverBaseUrl, fakeState.servers.c.serverUrl, fakeState.servers.b.serverUrl].map(
                    serverUrl => ({serverUrl, action: TeamsConst.SYNC.LEAVE, targetId: String(owner.playerId)})
                )
            ],
            'Server-1 sends the failed arrival to C and then the member leave to every team server, never an update (ISSUE #569)'
        );
    }

    static async runMoverDroppedByUpdateTest(context)
    {
        let {gameConfig} = context;
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let {owner, members} = await TeamOwnerRemovalSteps.enterTeam(context);
        let [mover, remoteMember] = members;
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE, remoteMember);
        await TeamSteps.expectMemberBox(remoteMember, owner);
        let heldMove = await TestCrossServerTeamReplacedArrivals.holdMove(context, owner, mover);
        let remoteLife = (await GameplayE2eStateApi.fetchPlayer(secondServerConfig, CrossServerHouseAssignment.SECOND_HOUSE, remoteMember.playerName)).life;
        let lowered = await RoomObjectsApi.setPlayerAffectedProperty(secondServerConfig, CrossServerHouseAssignment.SECOND_HOUSE, remoteMember.playerName, remoteLife - 1);
        expect(lowered.value, 'The life of the member on server-2 is lowered, so server-2 sends its team update').toBe(remoteLife - 1);
        await expect.poll(
            async () => (await TeamSteps.fetchState(gameConfig)).teams[owner.playerId].playersIds,
            {message: 'The server-2 update, sent while the mover arrival waits there, drops the mover entry on server-1', timeout: TimeConstants.SERVER_RESPONSE}
        ).not.toContain(mover.playerId);
        let released = await SecurityApi.request(secondServerConfig, 'POST', '/api/e2e/live-objects/held-calls-release', {});
        expect(released.released, 'The held arrival is released and server-2 refuses it').toBe(1);
        expect(await heldMove.moving, 'The failed arrival sends the mover leave, answered by every team server').toEqual({moved: true});
        await TeamSteps.expectTeams(
            secondServerConfig,
            [[owner.playerId, TeamSteps.sortedIds([owner, remoteMember])]],
            'The mover leave reaches server-2, which removes it from its copy (ISSUE #570)'
        );
        await expect(mover.page.locator('#box-'+TeamsConst.KEY+owner.playerId), 'The mover whose arrival failed gets its team box closed')
            .toHaveCount(0, {timeout: TimeConstants.SERVER_RESPONSE});
        await TeamOwnerRemovalSteps.expectOnlyDisbandSent(gameConfig, owner, heldMove.fakeState, 'The fake server C gets only the mover leave (ISSUE #570)', mover);
    }

    static async failHeldArrival(context, owner, newMember, heldMove, expectedSentRequests, message)
    {
        let {gameConfig, e2eGroup} = context;
        await TeamOwnerRemovalSteps.recordSentRequests(gameConfig, e2eGroup);
        let released = await SecurityApi.request(heldMove.secondServerConfig, 'POST', '/api/e2e/live-objects/held-calls-release', {});
        expect(released.released, 'The held arrival is released and server-2 refuses it').toBe(1);
        expect(await heldMove.moving, 'The failed arrival of the replaced team changes nothing on server-1').toEqual({moved: false});
        await TeamSteps.expectTeams(gameConfig, [[owner.playerId, TeamSteps.sortedIds([owner, newMember])]], message);
        await TeamSteps.expectMemberBox(newMember, owner);
        await TeamOwnerRemovalSteps.expectSentRequests(gameConfig, owner.page, expectedSentRequests, message+', the requests server-1 sends');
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
            [],
            'The failed arrival of the member of the disbanded team keeps the new team of the same owner and sends nothing'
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
        let oldOwnerMembershipId = heldMove.fakeState.membershipIds[owner.playerId];
        expect(
            (await TeamSteps.fetchFakeServersState(gameConfig, owner.playerId, 'teams')).membershipIds[owner.playerId],
            'The new team gives the owner a new membership'
        ).not.toBe(oldOwnerMembershipId);
        let oldTeamServersUrls = [heldMove.secondServerConfig.serverBaseUrl, heldMove.fakeState.servers.b.serverUrl, heldMove.fakeState.servers.c.serverUrl];
        await TestCrossServerTeamReplacedArrivals.failHeldArrival(
            context,
            owner,
            member,
            heldMove,
            oldTeamServersUrls.map(serverUrl => ({serverUrl, action: TeamsConst.SYNC.LEAVE, targetId: String(owner.playerId)})),
            'The failed arrival of the owner still listed in its dropped old team keeps the new team and sends the old team'
                +' disband to the servers of the old team (ISSUE #568)'
        );
        expect(
            [...(await TeamSteps.fetchFakeServersState(gameConfig, owner.playerId, 'teams')).servers.c.requests].pop(),
            'The disband of the old team carries the old owner membership, so a server holding the new team ignores it'
        ).toEqual({action: TeamsConst.SYNC.LEAVE, targetId: String(owner.playerId), membershipId: oldOwnerMembershipId, playerId: ''});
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
            test('an owner arrival answer lost after the last local member moved disbands the team on the destination', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamReplacedArrivals.runOwnerLostAnswerAfterMemberMoveTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('the second of two members moving to server-2 refused there is removed and its leave sent', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamReplacedArrivals.runSecondMemberRefusedArrivalTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a member arrival applied by server-2 with its answer lost ends the team of two on both servers', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamReplacedArrivals.runMemberLostAnswerTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a member move to a third server that fails ends the team of two on the server of its owner', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamReplacedArrivals.runMemberFailedToThirdServerTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a failed arrival whose mover entry a destination update dropped still sends the mover leave', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamReplacedArrivals.runMoverDroppedByUpdateTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
        });
    }

}

TestCrossServerTeamReplacedArrivals.run();
