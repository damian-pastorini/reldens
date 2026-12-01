/**
 *
 * Reldens - Test Cross Server Memberships
 *
 * Tests the team memberships between servers (exclusive group, the second house on server-2 and the town on server-1):
 * a member that walked into the second house, removed there by the owner on server-1, walks back to the town and joins
 * the team again through a new invite, and that new membership is listed on both servers once it walks into the second
 * house again (ISSUE #544, a removed membership never blocks a new one of the same player); and the owner removing the
 * member of the TeamsProbe fake server C, then C sending the arrival of that member with the removed membership: the
 * arrival is refused, no pending arrival is kept and the team stays without it (ISSUE #544); and a clan member that
 * walked into the second house, removed by the owner on server-1, then the clan update server-2 sent before that removal
 * (the member listed with its clan_members row id as membership) never adds it back as a member on server-2 (ISSUE #544).
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { CrossServerHouseAssignment } = require('./helpers/cross-server-house-assignment');
const { TeamSteps } = require('./helpers/team-steps');
const { ClanSteps } = require('./helpers/clan-steps');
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
        await Login.moveThroughChangePoint(page, secondServerConfig, CrossServerHouseAssignment.SECOND_HOUSE, Login.TOWN_ROOM_NAME, mover.playerName);
        await Navigation.waitForRoom(page, Login.TOWN_ROOM_NAME, TimeConstants.ROOM_TRANSITION);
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

    static async runRemovedClanMemberStaleUpdateTest(context)
    {
        let {gameConfig} = context;
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let {clanId, players} = await ClanSteps.enterWithClan(context, 2, 1);
        let [owner, mover] = players;
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE, mover);
        let moverLine = owner.page.locator('.clan-player-'+mover.playerId);
        await expect(moverLine, 'The owner lists the member playing on server-2').toHaveCount(1, {timeout: TimeConstants.SERVER_RESPONSE});
        let membershipId = [...await ClanSteps.fetchStoredMemberships(gameConfig, mover.playerId)].shift().id;
        await TeamSteps.setupFakeServers(context, 'clans', clanId);
        await ClanSteps.leave(owner, clanId, mover.playerId);
        await ClanSteps.expectMembers(gameConfig, clanId, [owner.playerId], 'The owner removes the member playing on server-2');
        let secondServerUrl = secondServerConfig.serverBaseUrl;
        let staleEntry = {serverUrl: secondServerUrl, membershipId, data: {player_id: mover.playerId, name: mover.playerName}};
        let sent = await SecurityApi.request(gameConfig, 'POST', '/api/e2e/teams/fake-servers/send', {
            key: 'b',
            action: TeamsConst.SYNC.UPDATE,
            groupId: String(clanId),
            rawPayload: {serverUrl: secondServerUrl, players: {[mover.playerId]: staleEntry}}
        });
        expect(sent.sent, 'The update server-2 sent before it got the removal arrives: '+sent.error).toBe(true);
        await owner.page.waitForTimeout(TeamSteps.SETTLE_MS);
        expect(
            (await TeamSteps.fetchFakeServersState(gameConfig, clanId)).team.remotePlayersIds,
            'The stale update of server-2 never adds the removed member back to the clan'
        ).not.toContain(mover.playerId);
        await expect(moverLine, 'The owner no longer lists the removed member').toHaveCount(0);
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
            test('a clan update server-2 sent before the removal of its member never adds that member back', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerMemberships.runRemovedClanMemberStaleUpdateTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
        });
    }

}

TestCrossServerMemberships.run();
