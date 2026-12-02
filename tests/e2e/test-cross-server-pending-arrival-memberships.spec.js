/**
 *
 * Reldens - Test Cross Server Pending Arrival Memberships
 *
 * Tests the membership of a pending team arrival against the leaves server-2 receives (exclusive group, the second
 * house on server-2 and the town on server-1, ISSUE #553): the member arrival is sent to server-2 by the real server-1
 * team move (TeamsProbe move-member) while its client still plays the town, and the TeamsProbe fake servers set up on
 * the server-2 team copy send server-2 a late leave of an older membership of that member: the pending arrival is kept,
 * the member walks into the second house, joins the team there and both servers list it; and the owner playing on
 * server-2 removing a member whose arrival is pending there drops that arrival, the leave the fake server C gets carries
 * the membership of the removed member and that member walking in never rejoins the team; and a leave of the current
 * membership of the pending arrival drops it, the member walking in is not in the team.
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { CrossServerHouseAssignment } = require('./helpers/cross-server-house-assignment');
const { E2eServerInstances } = require('./helpers/e2e-server-instances');
const { TeamSteps } = require('./helpers/team-steps');
const { SecurityApi } = require('./helpers/security-api');
const { RoomMessagesRecorder } = require('./helpers/room-messages-recorder');
const { TimeConstants } = require('./helpers/time-constants');
const { TeamsConst } = require('../../lib/teams/constants');
const { sc } = require('@reldens/utils');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestCrossServerPendingArrivalMemberships
{

    static OLDER_MEMBERSHIP_ID = 'e2eOlderMembershipOfTheMember';

    static async enterPendingArrival(context)
    {
        let {gameConfig} = context;
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let [member, owner] = await TeamSteps.enterPlayers(context, 2);
        await TeamSteps.formTeam(gameConfig, owner, [member]);
        let secondServerUrl = E2eServerInstances.forServer(gameConfig, CrossServerHouseAssignment.SECOND_SERVER).serverBaseUrl;
        await TeamSteps.moveToServer(gameConfig, {serverUrl: secondServerUrl}, owner.playerId, member);
        await TeamSteps.setupFakeServers(Object.assign({}, context, {gameConfig: secondServerConfig}), 'teams', owner.playerId);
        expect(
            await TestCrossServerPendingArrivalMemberships.fetchPendingArrival(secondServerConfig, member),
            'Server-2 holds the pending arrival of the member'
        ).toBe(true);
        return {secondServerConfig, member, owner};
    }

    static async fetchPendingArrival(serverConfig, player)
    {
        return (await SecurityApi.request(serverConfig, 'POST', '/api/e2e/teams/arrival-timer/capture', {playerId: player.playerId}))
            .captured;
    }

    static async runLateOlderLeaveTest(context)
    {
        let {gameConfig} = context;
        let {secondServerConfig, member, owner} = await TestCrossServerPendingArrivalMemberships.enterPendingArrival(context);
        await TeamSteps.sendAsFakeServer(secondServerConfig, 'c', TeamsConst.SYNC.LEAVE, owner.playerId, {
            playerId: String(member.playerId),
            membershipId: TestCrossServerPendingArrivalMemberships.OLDER_MEMBERSHIP_ID
        });
        expect(
            await TestCrossServerPendingArrivalMemberships.fetchPendingArrival(secondServerConfig, member),
            'The late leave of an older membership keeps the pending arrival of the newer one'
        ).toBe(true);
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE);
        await TeamSteps.expectTeams(
            secondServerConfig,
            [[owner.playerId, TeamSteps.sortedIds([owner, member, ...TeamSteps.FAKE_MEMBERS])]],
            'The member joins the team on server-2'
        );
        await TeamSteps.expectTeams(gameConfig, [[owner.playerId, TeamSteps.sortedIds([owner, member])]], 'Server-1 lists the member');
        await TeamSteps.expectMemberBox(member, owner);
    }

    static async runCurrentMembershipLeaveTest(context)
    {
        let {secondServerConfig, member, owner} = await TestCrossServerPendingArrivalMemberships.enterPendingArrival(context);
        let currentMembershipId = (await TeamSteps.fetchFakeServersState(secondServerConfig, owner.playerId, 'teams'))
            .membershipIds[member.playerId];
        await TeamSteps.sendAsFakeServer(secondServerConfig, 'c', TeamsConst.SYNC.LEAVE, owner.playerId, {
            playerId: String(member.playerId),
            membershipId: currentMembershipId
        });
        await TestCrossServerPendingArrivalMemberships.expectMemberOutOfTeam(
            context,
            {secondServerConfig, owner, member},
            'A leave of the current membership drops the pending arrival from the team'
        );
    }

    static async expectMemberOutOfTeam(context, team, message)
    {
        let {secondServerConfig, owner, member} = team;
        let fetchTeamMembers = async () => sc.get(sc.get((await TeamSteps.fetchState(secondServerConfig)).teams, owner.playerId, {}), 'playersIds', []);
        await expect.poll(fetchTeamMembers, {message: message+': not listed', timeout: TimeConstants.SERVER_RESPONSE}).not.toContain(member.playerId);
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE, member);
        expect(await fetchTeamMembers(), message+': the member walking into the second house is not in the team').not.toContain(member.playerId);
        await expect(member.page.locator('#box-'+TeamsConst.KEY+owner.playerId), message+': its client closes the team box')
            .toHaveCount(0, {timeout: TimeConstants.SERVER_RESPONSE});
    }

    static async runOwnerRemovesPendingArrivalTest(context)
    {
        let {gameConfig} = context;
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let [member, owner, third] = await TeamSteps.enterPlayers(context, 3);
        await TeamSteps.formTeam(gameConfig, owner, [member, third]);
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE, owner);
        await TeamSteps.expectTeams(
            secondServerConfig,
            [[owner.playerId, TeamSteps.sortedIds([owner, member, third])]],
            'Server-2 holds the team of the owner that moved there'
        );
        let secondServerUrl = E2eServerInstances.forServer(gameConfig, CrossServerHouseAssignment.SECOND_SERVER).serverBaseUrl;
        await TeamSteps.moveToServer(gameConfig, {serverUrl: secondServerUrl}, owner.playerId, member);
        await TeamSteps.setupFakeServers(Object.assign({}, context, {gameConfig: secondServerConfig}), 'teams', owner.playerId);
        let membershipId = (await TeamSteps.fetchFakeServersState(secondServerConfig, owner.playerId, 'teams')).membershipIds[member.playerId];
        expect(
            await TestCrossServerPendingArrivalMemberships.fetchPendingArrival(secondServerConfig, member),
            'Server-2 holds the pending arrival of the member'
        ).toBe(true);
        await RoomMessagesRecorder.sendMessage(owner.page, {act: TeamsConst.ACTIONS.TEAM_REMOVE, remove: String(member.playerId)});
        await expect.poll(
            async () => (await TeamSteps.fetchFakeServersState(secondServerConfig, owner.playerId, 'teams')).servers.c.requests.filter(
                sentRequest => TeamsConst.SYNC.LEAVE === sentRequest.action
            ).map(sentRequest => sentRequest.membershipId),
            {message: 'The leave of the removed member carries its membership ID', timeout: TimeConstants.SERVER_RESPONSE}
        ).toEqual([membershipId]);
        await TestCrossServerPendingArrivalMemberships.expectMemberOutOfTeam(
            context,
            {secondServerConfig, owner, member},
            'The owner removal drops the pending arrival of the member, it never rejoins'
        );
        await TeamSteps.expectTeams(
            secondServerConfig,
            [[owner.playerId, TeamSteps.sortedIds([owner, third, ...TeamSteps.FAKE_MEMBERS])]],
            'The team keeps the owner, the third member and the fake members'
        );
    }

    static run()
    {
        test.describe('Cross Server Pending Arrival Memberships', () => {
            test('a late leave of an older membership never drops the pending arrival of the newer one, which joins on server-2', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerPendingArrivalMemberships.runLateOlderLeaveTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('the owner removing a member whose arrival is pending drops it, the leave carries its membership and it never rejoins', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerPendingArrivalMemberships.runOwnerRemovesPendingArrivalTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a leave of the current membership of a pending arrival drops that arrival', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerPendingArrivalMemberships.runCurrentMembershipLeaveTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
        });
    }

}

TestCrossServerPendingArrivalMemberships.run();
