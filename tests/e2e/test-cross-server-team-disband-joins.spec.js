/**
 *
 * Reldens - Test Cross Server Team Disband Joins
 *
 * Tests a team join accepted while the owner disband still waits on the answer of another team server (exclusive
 * group, the second house on server-2 and the town on server-1, ISSUE #576): the owner on server-1 with its member on
 * server-2 and a pending invite to a third player on server-1 disbands the team, the disband leave reaches server-2
 * (its member gets the team box closed and server-2 drops its copy) and server-1 waits on its answer (the result of
 * the teams sync sendLeave held by TeamSyncMethodOverrides holdsAfterCall), the invited player accepts meanwhile, and
 * once the answer is read the owner and that player are in one working team on server-1: the team is kept with both,
 * each one has its team box, and the joined player leaving the team ends it (both boxes closed, no team left).
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { CrossServerHouseAssignment } = require('./helpers/cross-server-house-assignment');
const { TeamSteps } = require('./helpers/team-steps');
const { TeamOwnerRemovalSteps } = require('./helpers/team-owner-removal-steps');
const { RoomMessagesRecorder } = require('./helpers/room-messages-recorder');
const { SecurityApi } = require('./helpers/security-api');
const { TimeConstants } = require('./helpers/time-constants');
const { TeamsConst } = require('../../lib/teams/constants');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestCrossServerTeamDisbandJoins
{

    static SEND_LEAVE_CALLS_PATH = '/api/e2e/live-objects/room-method-failures?callsKey=teamCrossServerStateSync&methodKey=sendLeave';

    static async runJoinDuringHeldDisbandTest(context)
    {
        let {page, gameConfig, e2eGroup} = context;
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let [member, owner, joiner] = await TeamSteps.enterPlayers(context, 3);
        await TeamSteps.formTeam(gameConfig, owner, [member]);
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE);
        await TeamSteps.expectMemberBox(member, owner);
        await TeamSteps.expectTeams(secondServerConfig, [[owner.playerId, TeamSteps.sortedIds([owner, member])]], 'Server-2 holds the team of its member');
        await TeamSteps.invite(owner, joiner);
        await TeamSteps.waitForInvite(gameConfig, owner, joiner);
        let override = await SecurityApi.request(gameConfig, 'POST', '/api/e2e/teams/sync-method-failure', {
            group: e2eGroup,
            methodKey: 'sendLeave',
            failuresCount: 0,
            holdsCount: 1,
            holdsAfterCall: true
        });
        expect(override.holdsAfterCall, 'The answer of the next team leave server-1 sends is held: '+override.error).toBe(true);
        let ownerBox = owner.page.locator('#box-'+TeamsConst.KEY+owner.playerId);
        await RoomMessagesRecorder.sendMessage(owner.page, {act: TeamsConst.ACTIONS.TEAM_LEAVE});
        await expect(ownerBox, 'The owner disbands its team on server-1').toHaveCount(0, {timeout: TimeConstants.SERVER_RESPONSE});
        await expect(page.locator('#box-'+TeamsConst.KEY+owner.playerId), 'The disband leave reaches the member on server-2')
            .toHaveCount(0, {timeout: TimeConstants.SERVER_RESPONSE});
        await TeamSteps.expectTeams(secondServerConfig, [], 'Server-2 drops its team copy on the disband');
        await expect.poll(
            async () => (await SecurityApi.request(gameConfig, 'GET', TestCrossServerTeamDisbandJoins.SEND_LEAVE_CALLS_PATH)).held,
            {message: 'Server-1 still waits on the answer of the disband leave', timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(1);
        await TeamSteps.answer(joiner, owner, TeamSteps.ACCEPT);
        await TeamSteps.expectMemberBox(joiner, owner);
        await expect(ownerBox, 'The owner gets the box of the team the joiner formed').toHaveCount(1, {timeout: TimeConstants.SERVER_RESPONSE});
        let released = await SecurityApi.request(gameConfig, 'POST', '/api/e2e/live-objects/held-calls-release', {});
        expect(released.released, 'Server-1 reads the answer of the disband leave after the join').toBe(1);
        await TeamSteps.expectTeams(
            gameConfig,
            [[owner.playerId, TeamSteps.sortedIds([owner, joiner])]],
            'Server-1 keeps the team of the owner and the joiner once the disband ends'
        );
        await RoomMessagesRecorder.sendMessage(joiner.page, {act: TeamsConst.ACTIONS.TEAM_LEAVE});
        await TeamOwnerRemovalSteps.expectDisbanded(
            [gameConfig],
            owner,
            [owner, joiner],
            'The joiner leaving works on the team server-1 still has, the team of two ends'
        );
    }

    static run()
    {
        test.describe('Cross Server Team Disband Joins', () => {
            test('a team join accepted while the owner disband waits on another server answer forms a working team', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamDisbandJoins.runJoinDuringHeldDisbandTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
        });
    }

}

TestCrossServerTeamDisbandJoins.run();
