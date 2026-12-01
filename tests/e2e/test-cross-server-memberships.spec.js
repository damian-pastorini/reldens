/**
 *
 * Reldens - Test Cross Server Memberships
 *
 * Tests the team memberships between servers (exclusive group, the second house on server-2 and the town on server-1):
 * a member that walked into the second house, removed there by the owner on server-1, walks back to the town and joins
 * the team again through a new invite, and that new membership is listed on both servers once it walks into the second
 * house again (ISSUE #544, a removed membership never blocks a new one of the same player); the owner removing the
 * member of the TeamsProbe fake server C, then C sending the arrival of that member with the removed membership: the
 * arrival is refused, no pending arrival is kept and the team stays without it (ISSUE #544); a member that walked into
 * the second house and back to the town, then leaves the team on server-1, is removed there by the owner or by a leave
 * the fake server C sends: the update server-2 sent before the move (that member with the same membership) never adds
 * it back (ISSUE #547); a scene change on server-1 and the moves to server-2 and back keep the same membership, never
 * ended, listed on both servers (ISSUE #547); and the member of C removed on server-1 before server-1 dropped the team
 * (its members all walked into the second house), then the team created again on server-1 by the arrival of a member
 * walking back: an older update of C listing the removed member never adds it back; and a member that leaves the team on server-2 while server-1
 * handles the received leaves late (LiveObjectsOverrides delay), walks back to the town and joins again through a new
 * invite: the late leave of the ended membership never removes the new one.
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { CrossServerHouseAssignment } = require('./helpers/cross-server-house-assignment');
const { TeamSteps } = require('./helpers/team-steps');
const { RoomMessagesRecorder } = require('./helpers/room-messages-recorder');
const { Navigation } = require('./helpers/navigation');
const { Login } = require('./helpers/login');
const { TimeConstants } = require('./helpers/time-constants');
const { SecurityApi } = require('./helpers/security-api');
const { TeamsConst } = require('../../lib/teams/constants');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestCrossServerMemberships
{

    static FIRST_HOUSE = 'reldens-house-1';
    static LATE_LEAVE_MS = 15000;

    static async walkBackToTown(page, secondServerConfig, player)
    {
        await Login.moveThroughChangePoint(page, secondServerConfig, CrossServerHouseAssignment.SECOND_HOUSE, Login.TOWN_ROOM_NAME, player.playerName);
        await Navigation.waitForRoom(page, Login.TOWN_ROOM_NAME, TimeConstants.ROOM_TRANSITION);
    }

    static async runRejoinedMemberTest(context)
    {
        let {page, gameConfig} = context;
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let [mover, owner] = await TeamSteps.enterPlayers(context, 2);
        let teamIds = TeamSteps.sortedIds([owner, mover]);
        await TeamSteps.formTeam(gameConfig, owner, [mover]);
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE);
        await TeamSteps.expectTeams(secondServerConfig, [[owner.playerId, teamIds]], 'Server-2 holds the team of the member that moved there');
        await RoomMessagesRecorder.sendMessage(owner.page, {act: TeamsConst.ACTIONS.TEAM_REMOVE, remove: String(mover.playerId)});
        await TeamSteps.expectTeams(gameConfig, [], 'The owner removes its member on server-2 and the team of one ends on server-1');
        await TeamSteps.expectTeams(secondServerConfig, [], 'Server-2 drops the team of the removed member');
        await TestCrossServerMemberships.walkBackToTown(page, secondServerConfig, mover);
        await TeamSteps.formTeam(gameConfig, owner, [mover]);
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE);
        await TeamSteps.expectTeams(secondServerConfig, [[owner.playerId, teamIds]], 'Server-2 lists the new membership of the member');
        await TeamSteps.expectTeams(gameConfig, [[owner.playerId, teamIds]], 'Server-1 keeps the member that joined again');
        await TeamSteps.expectMemberBox(mover, owner);
    }

    static async runRefusedArrivalAfterLeaveTest(context)
    {
        let {gameConfig} = context;
        let [owner, member] = await TeamSteps.enterPlayers(context, 2);
        await TeamSteps.formTeam(gameConfig, owner, [member]);
        await TeamSteps.setupFakeServers(context, 'teams', owner.playerId);
        let [keptFakeMember, removedFakeMember] = TeamSteps.FAKE_MEMBERS;
        let keptIds = [[owner.playerId, TeamSteps.sortedIds([owner, member, keptFakeMember])]];
        await RoomMessagesRecorder.sendMessage(owner.page, {act: TeamsConst.ACTIONS.TEAM_REMOVE, remove: String(removedFakeMember.playerId)});
        await TeamSteps.expectTeams(gameConfig, keptIds, 'The owner removes the member of C');
        let sent = await SecurityApi.request(gameConfig, 'POST', '/api/e2e/teams/fake-servers/send', {
            key: 'c',
            action: TeamsConst.SYNC.ARRIVE,
            groupId: String(owner.playerId)
        });
        expect(sent.answer, 'The arrival of the removed membership is refused: '+sent.error).toBe(false);
        expect(
            (await SecurityApi.request(gameConfig, 'POST', '/api/e2e/teams/arrival-timer/capture', {playerId: removedFakeMember.playerId}))
                .captured,
            'No pending arrival is kept for the removed membership'
        ).toBeUndefined();
        await TeamSteps.expectTeams(gameConfig, keptIds, 'The refused arrival adds nothing to the team');
    }

    static async enterTeam(context, playersCount)
    {
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let players = await TeamSteps.enterPlayers(context, playersCount);
        let [mover, owner, third] = players;
        await TeamSteps.formTeam(context.gameConfig, owner, players.filter(player => owner !== player));
        return {secondServerConfig, mover, owner, third, teamIds: [[owner.playerId, TeamSteps.sortedIds(players)]]};
    }

    static async moveBackWithFakeServers(context)
    {
        let {page, gameConfig} = context;
        let {secondServerConfig, mover, owner, third, teamIds} = await TestCrossServerMemberships.enterTeam(context, 3);
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE);
        await TeamSteps.expectTeams(secondServerConfig, teamIds, 'Server-2 holds the team of the member that moved there');
        await TestCrossServerMemberships.walkBackToTown(page, secondServerConfig, mover);
        await TeamSteps.expectTeams(gameConfig, teamIds, 'The member moved back from server-2 plays on server-1 in its team');
        await TeamSteps.setupFakeServers(context, 'teams', owner.playerId);
        let membershipId = (await TeamSteps.fetchFakeServersState(gameConfig, owner.playerId, 'teams')).membershipIds[mover.playerId];
        expect(membershipId, 'The member keeps its membership through its moves').toBeTruthy();
        return {secondServerConfig, mover, owner, third, membershipId};
    }

    static async expectStaleUpdateKeepsOut(context, moved, message)
    {
        let {gameConfig} = context;
        let keptIds = [[moved.owner.playerId, TeamSteps.sortedIds([moved.owner, moved.third, ...TeamSteps.FAKE_MEMBERS])]];
        await TeamSteps.expectTeams(gameConfig, keptIds, 'The membership of the member that moved back from server-2 ends on server-1');
        await TeamSteps.sendStaleUpdate(gameConfig, moved.owner.playerId, moved.secondServerConfig.serverBaseUrl, moved.mover, moved.membershipId);
        await moved.owner.page.waitForTimeout(TeamSteps.SETTLE_MS);
        await TeamSteps.expectTeams(gameConfig, keptIds, message);
    }

    static async runLeftAfterMoveBackTest(context)
    {
        let moved = await TestCrossServerMemberships.moveBackWithFakeServers(context);
        await RoomMessagesRecorder.sendMessage(moved.mover.page, {act: TeamsConst.ACTIONS.TEAM_LEAVE});
        await TestCrossServerMemberships.expectStaleUpdateKeepsOut(
            context,
            moved,
            'The update server-2 sent before the move never adds back the member that left on server-1'
        );
    }

    static async runRemovedAfterMoveBackTest(context)
    {
        let moved = await TestCrossServerMemberships.moveBackWithFakeServers(context);
        await RoomMessagesRecorder.sendMessage(moved.owner.page, {act: TeamsConst.ACTIONS.TEAM_REMOVE, remove: String(moved.mover.playerId)});
        await TestCrossServerMemberships.expectStaleUpdateKeepsOut(
            context,
            moved,
            'The update server-2 sent before the move never adds back the member the owner removed on server-1'
        );
    }

    static async runReceivedLeaveAfterMoveBackTest(context)
    {
        let moved = await TestCrossServerMemberships.moveBackWithFakeServers(context);
        await TeamSteps.sendAsFakeServer(context.gameConfig, 'c', TeamsConst.SYNC.LEAVE, moved.owner.playerId, {
            playerId: String(moved.mover.playerId)
        });
        await TestCrossServerMemberships.expectStaleUpdateKeepsOut(
            context,
            moved,
            'The update server-2 sent before the move never adds back the member a received leave removed on server-1'
        );
    }

    static async expectMembershipKept(serversConfigs, owner, mover, membershipId, message)
    {
        for(let serverConfig of serversConfigs){
            let state = await TeamSteps.fetchFakeServersState(serverConfig, owner.playerId, 'teams');
            expect(state.membershipIds[mover.playerId], message+': same membership').toBe(membershipId);
            expect(state.endedMembershipIds, message+': membership not ended').not.toContain(membershipId);
        }
    }

    static async runKeptMembershipTest(context)
    {
        let {page, gameConfig} = context;
        let {secondServerConfig, mover, owner, third, teamIds} = await TestCrossServerMemberships.enterTeam(context, 3);
        let membershipId = (await TeamSteps.fetchFakeServersState(gameConfig, owner.playerId, 'teams')).membershipIds[mover.playerId];
        expect(membershipId, 'The member gets a membership when it joins').toBeTruthy();
        await Login.moveThroughChangePoint(page, gameConfig, Login.TOWN_ROOM_NAME, TestCrossServerMemberships.FIRST_HOUSE, mover.playerName);
        await Login.moveThroughChangePoint(page, gameConfig, TestCrossServerMemberships.FIRST_HOUSE, Login.TOWN_ROOM_NAME, mover.playerName);
        await TeamSteps.expectTeams(gameConfig, teamIds, 'A scene change on server-1 keeps the member in its team');
        await TestCrossServerMemberships.expectMembershipKept([gameConfig], owner, mover, membershipId, 'After a scene change');
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE);
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE, third);
        await TeamSteps.expectTeams(gameConfig, teamIds, 'Server-1 lists the members that moved to server-2');
        await TeamSteps.expectTeams(secondServerConfig, teamIds, 'Server-2 lists the owner playing on server-1');
        await TestCrossServerMemberships.walkBackToTown(page, secondServerConfig, mover);
        await page.waitForTimeout(TeamSteps.SETTLE_MS);
        await TeamSteps.expectTeams(gameConfig, teamIds, 'Server-1 lists the member that moved back');
        await TeamSteps.expectTeams(secondServerConfig, teamIds, 'Server-2 keeps listing the member that moved back to server-1');
        await TestCrossServerMemberships.expectMembershipKept(
            [gameConfig, secondServerConfig],
            owner,
            mover,
            membershipId,
            'After the moves between the servers'
        );
    }

    static async runRecreatedTeamRemovedMemberTest(context)
    {
        let {page, gameConfig} = context;
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let [mover, owner] = await TeamSteps.enterPlayers(context, 2);
        let recreatedIds = [[owner.playerId, TeamSteps.sortedIds([owner, mover])]];
        await TeamSteps.formTeam(gameConfig, owner, [mover]);
        await TeamSteps.setupFakeServers(context, 'teams', owner.playerId);
        let [keptFakeMember, removedFakeMember] = TeamSteps.FAKE_MEMBERS;
        let fakeState = await TeamSteps.fetchFakeServersState(gameConfig, owner.playerId, 'teams');
        await RoomMessagesRecorder.sendMessage(owner.page, {act: TeamsConst.ACTIONS.TEAM_REMOVE, remove: String(removedFakeMember.playerId)});
        await TeamSteps.expectTeams(
            gameConfig,
            [[owner.playerId, TeamSteps.sortedIds([owner, mover, keptFakeMember])]],
            'The owner removes the member of the fake server C on server-1'
        );
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE);
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE, owner);
        await TeamSteps.expectTeams(gameConfig, [], 'Server-1 drops the team once none of its members plays there');
        await TestCrossServerMemberships.walkBackToTown(page, secondServerConfig, mover);
        await TeamSteps.expectTeams(gameConfig, recreatedIds, 'The arrival of the member that moved back creates the team on server-1 again');
        await TeamSteps.sendStaleUpdate(
            gameConfig,
            owner.playerId,
            fakeState.servers[removedFakeMember.key].serverUrl,
            removedFakeMember,
            fakeState.membershipIds[removedFakeMember.playerId],
            removedFakeMember.key
        );
        await page.waitForTimeout(TeamSteps.SETTLE_MS);
        await TeamSteps.expectTeams(
            gameConfig,
            recreatedIds,
            'An older update of the fake server C never adds back the member removed before server-1 dropped the team'
        );
    }

    static async runLateLeaveOfEndedMembershipTest(context, playersCount)
    {
        let {page, gameConfig, e2eGroup, longRun} = context;
        test.setTimeout(TimeConstants.forLongRun(TimeConstants.GAME_START * 3, longRun));
        let {secondServerConfig, mover, owner, teamIds} = await TestCrossServerMemberships.enterTeam(context, playersCount);
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE);
        await TeamSteps.expectTeams(gameConfig, teamIds, 'Server-1 lists the member that moved to server-2');
        let endedMembershipId = (await TeamSteps.fetchFakeServersState(gameConfig, owner.playerId, 'teams')).membershipIds[mover.playerId];
        let delayed = await SecurityApi.request(gameConfig, 'POST', '/api/e2e/teams/sync-method-failure', {
            group: e2eGroup,
            methodKey: 'receiveLeave',
            failuresCount: 0,
            delayMs: TestCrossServerMemberships.LATE_LEAVE_MS
        });
        expect(delayed.error, 'Server-1 handles the received leaves late').toBeUndefined();
        await RoomMessagesRecorder.sendMessage(page, {act: TeamsConst.ACTIONS.TEAM_LEAVE});
        await TestCrossServerMemberships.walkBackToTown(page, secondServerConfig, mover);
        await TeamSteps.invite(owner, mover);
        await TeamSteps.waitForInvite(gameConfig, owner, mover);
        await TeamSteps.answer(mover, owner, TeamSteps.ACCEPT);
        await expect.poll(
            async () => (await TeamSteps.fetchFakeServersState(gameConfig, owner.playerId, 'teams')).membershipIds[mover.playerId],
            {message: 'The member joins the team again on server-1 with a new membership', timeout: TimeConstants.SERVER_RESPONSE}
        ).not.toBe(endedMembershipId);
        await page.waitForTimeout(TestCrossServerMemberships.LATE_LEAVE_MS);
        let teams = (await TeamSteps.fetchState(gameConfig)).teams || {};
        expect(
            Object.keys(teams).map(ownerId => [Number(ownerId), teams[ownerId].playersIds]),
            'The late leave of the membership that ended on server-2 never removes the new membership on server-1'
        ).toEqual(teamIds);
    }

    static run()
    {
        test.describe('Cross Server Memberships', () => {
            test('a member removed on server-2 that joins the team again through a new invite is listed on both servers', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerMemberships.runRejoinedMemberTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('an arrival of a membership this server already removed is refused and keeps no pending arrival', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerMemberships.runRefusedArrivalAfterLeaveTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a member moved back from server-2 that leaves the team on server-1 is never added back by an older server-2 update', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerMemberships.runLeftAfterMoveBackTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a member moved back from server-2 that the owner removes on server-1 is never added back by an older server-2 update', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerMemberships.runRemovedAfterMoveBackTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a member playing on server-1 removed by a received leave is never added back by an older server-2 update', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerMemberships.runReceivedLeaveAfterMoveBackTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a scene change and the moves between the servers keep the same membership listed on both servers', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerMemberships.runKeptMembershipTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a member removed before server-1 dropped its team is never added back once an arrival creates that team again', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerMemberships.runRecreatedTeamRemovedMemberTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a leave of a membership that ended on server-2, handled late on server-1, never removes the new membership of that member', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerMemberships.runLateLeaveOfEndedMembershipTest({page, secondPage, gameConfig, e2eGroup, longRun}, 3);
            });
            test('a disband of a team of two that ended on server-2, handled late on server-1, never removes the new membership of that member', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerMemberships.runLateLeaveOfEndedMembershipTest({page, secondPage, gameConfig, e2eGroup, longRun}, 2);
            });
        });
    }

}

TestCrossServerMemberships.run();
