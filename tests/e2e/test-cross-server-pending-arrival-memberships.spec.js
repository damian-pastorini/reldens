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
 * membership of the pending arrival drops it, the member walking in is not in the team; and the timer of a pending
 * arrival removed by a leave of its membership, fired (TeamArrivalTimerProbe) after the fake server C listed that member
 * with a new membership, keeps that new membership listed on server-2 and never ends it (ISSUE #555), the same for the
 * busy rejection of the member join on server-2 and for a late leave of the ended membership, with C holding its update
 * answers once it listed that membership (its answers list only its own member) and no leave sent by server-2; the
 * ended record never keeps the server-2 team copy, so a refused arrival drops the copy with no local players; and a new arrival of the
 * member with a new membership replaces the ended record and the member walking in joins the team.
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { CrossServerHouseAssignment } = require('./helpers/cross-server-house-assignment');
const { E2eServerInstances } = require('./helpers/e2e-server-instances');
const { TeamSteps } = require('./helpers/team-steps');
const { SecurityApi } = require('./helpers/security-api');
const { RoomMessagesRecorder } = require('./helpers/room-messages-recorder');
const { TimeConstants } = require('./helpers/time-constants');
const { LoginServerApi } = require('./helpers/login-server-api');
const { RoomObjectsApi } = require('./helpers/room-objects-api');
const { Login } = require('./helpers/login');
const { Selectors } = require('./selectors');
const { TeamsConst } = require('../../lib/teams/constants');
const GameTranslations = require('../../lib/game/client/snippets/en_US');
const { sc } = require('@reldens/utils');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestCrossServerPendingArrivalMemberships
{

    static OLDER_MEMBERSHIP_ID = 'e2eOlderMembershipOfTheMember';
    static NEW_MEMBERSHIP_ID = 'e2eNewMembershipOfTheMemberOnC';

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
        await TestCrossServerPendingArrivalMemberships.expectPendingMemberJoins(
            context,
            {secondServerConfig, member, owner},
            'The late leave of an older membership keeps the pending arrival of the newer one, the member joins on server-2'
        );
        await TeamSteps.expectTeams(gameConfig, [[owner.playerId, TeamSteps.sortedIds([owner, member])]], 'Server-1 lists the member');
    }

    static async expectPendingMemberJoins(context, team, message)
    {
        let {secondServerConfig, member, owner} = team;
        expect(await TestCrossServerPendingArrivalMemberships.fetchPendingArrival(secondServerConfig, member), message+': pending').toBe(true);
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE);
        await TeamSteps.expectTeams(
            secondServerConfig,
            [[owner.playerId, TeamSteps.sortedIds([owner, member, ...TeamSteps.FAKE_MEMBERS])]],
            message+': joined'
        );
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

    static async enterEndedArrival(context, isNewMembershipListed)
    {
        let entered = await TestCrossServerPendingArrivalMemberships.enterPendingArrival(context);
        let {secondServerConfig, member, owner} = entered;
        let state = await TeamSteps.fetchFakeServersState(secondServerConfig, owner.playerId, 'teams');
        let captured = await SecurityApi.request(secondServerConfig, 'POST', '/api/e2e/teams/arrival-timer/capture', {playerId: member.playerId});
        expect(captured.captured, 'The timer of the pending arrival is captured: '+captured.error).toBe(true);
        let endedMembershipId = state.membershipIds[member.playerId];
        await TeamSteps.sendAsFakeServer(secondServerConfig, 'c', TeamsConst.SYNC.LEAVE, owner.playerId, {
            playerId: String(member.playerId),
            membershipId: endedMembershipId
        });
        let newMembershipId = TestCrossServerPendingArrivalMemberships.NEW_MEMBERSHIP_ID+sc.randomChars(8);
        if(isNewMembershipListed){
            await TeamSteps.sendStaleUpdate(secondServerConfig, owner.playerId, state.servers.c.serverUrl, member, newMembershipId, 'c');
            await TeamSteps.setFakeServerMode(secondServerConfig, 'c', 'hold');
        }
        return Object.assign(entered, {
            state,
            endedMembershipId,
            newMembershipId,
            leavesCount: TestCrossServerPendingArrivalMemberships.countLeaves(
                await TeamSteps.fetchFakeServersState(secondServerConfig, owner.playerId, 'teams')
            )
        });
    }

    static countLeaves(state)
    {
        let leavesCount = 0;
        for(let sentRequest of state.servers.c.requests){
            if(TeamsConst.SYNC.LEAVE === sentRequest.action){
                leavesCount++;
            }
        }
        return leavesCount;
    }

    static async expectNewMembershipKept(ended, message)
    {
        let {secondServerConfig, member, owner, newMembershipId} = ended;
        let state = await TeamSteps.fetchFakeServersState(secondServerConfig, owner.playerId, 'teams');
        expect([state.team.remotePlayersIds.includes(member.playerId), state.membershipIds[member.playerId]], message).toEqual(
            [true, newMembershipId]
        );
        expect(state.endedMembershipIds, message+': the new membership is not ended on server-2').not.toContain(newMembershipId);
        expect(TestCrossServerPendingArrivalMemberships.countLeaves(state), message+': server-2 sends no leave').toBe(ended.leavesCount);
    }

    static async runEndedArrivalTimerTest(context)
    {
        let ended = await TestCrossServerPendingArrivalMemberships.enterEndedArrival(context, true);
        let fired = await SecurityApi.request(ended.secondServerConfig, 'POST', '/api/e2e/teams/arrival-timer/fire', {
            playerId: ended.member.playerId
        });
        expect(fired.fired, 'The old arrival timer fires: '+fired.error).toBe(true);
        await TestCrossServerPendingArrivalMemberships.expectNewMembershipKept(
            ended,
            'The old arrival timer keeps the new membership of the member listed on server-2'
        );
    }

    static async runEndedArrivalRejectedJoinTest(context)
    {
        let {gameConfig} = context;
        let ended = await TestCrossServerPendingArrivalMemberships.enterEndedArrival(context, true);
        await TestCrossServerPendingArrivalMemberships.expectNewMembershipKept(ended, 'Server-2 lists the new membership before the join');
        await LoginServerApi.setServerOverloaded(ended.secondServerConfig, true);
        await RoomObjectsApi.placePlayerOnChangePoint(ended.member.page, gameConfig, Login.TOWN_ROOM_NAME, CrossServerHouseAssignment.SECOND_HOUSE);
        await expect(ended.member.page.locator(Selectors.reloadModal.message), 'Server-2 rejects the member join as busy').toHaveText(
            GameTranslations.game.errors.roomServerBusy,
            {timeout: TimeConstants.ROOM_TRANSITION}
        );
        await LoginServerApi.setServerOverloaded(ended.secondServerConfig, false);
        await TestCrossServerPendingArrivalMemberships.expectNewMembershipKept(
            ended,
            'The rejected join of the removed arrival keeps the new membership of the member listed on server-2'
        );
    }

    static async runEndedArrivalLateLeaveTest(context)
    {
        let ended = await TestCrossServerPendingArrivalMemberships.enterEndedArrival(context, true);
        await TeamSteps.sendAsFakeServer(ended.secondServerConfig, 'c', TeamsConst.SYNC.LEAVE, ended.owner.playerId, {
            playerId: String(ended.member.playerId),
            membershipId: ended.endedMembershipId
        });
        await TestCrossServerPendingArrivalMemberships.expectNewMembershipKept(
            ended,
            'A late leave of the ended membership keeps the new membership of the member listed on server-2'
        );
    }

    static async runEndedRecordDropsCopyTest(context)
    {
        let ended = await TestCrossServerPendingArrivalMemberships.enterEndedArrival(context, false);
        let {secondServerConfig, member, owner} = ended;
        let sent = await SecurityApi.request(secondServerConfig, 'POST', '/api/e2e/teams/fake-servers/send', {
            key: 'c',
            action: TeamsConst.SYNC.ARRIVE,
            groupId: String(owner.playerId),
            rawPayload: {
                arrivingPlayerId: String(member.playerId),
                players: {[member.playerId]: {serverUrl: ended.state.servers.c.serverUrl, membershipId: ended.endedMembershipId}}
            }
        });
        expect(sent.answer, 'The arrival of the ended membership is refused: '+sent.error).toBe(false);
        expect(
            Object.keys(sc.get((await TeamSteps.fetchState(secondServerConfig)), 'teams', {})),
            'The ended record of the removed arrival never keeps the server-2 team copy without local players'
        ).toEqual([]);
    }

    static async runNewArrivalOverEndedRecordTest(context)
    {
        let ended = await TestCrossServerPendingArrivalMemberships.enterEndedArrival(context, false);
        let {secondServerConfig, member, owner, state} = ended;
        let players = {[owner.playerId]: {serverUrl: E2eServerInstances.fetchAllServersUrls()[0], membershipId: state.membershipIds[owner.playerId]}};
        players[member.playerId] = {serverUrl: state.servers.c.serverUrl, membershipId: ended.newMembershipId};
        for(let player of [owner, member]){
            players[player.playerId].data = {player_id: player.playerId, name: player.playerName};
        }
        let sent = await SecurityApi.request(secondServerConfig, 'POST', '/api/e2e/teams/fake-servers/send', {
            key: 'c',
            action: TeamsConst.SYNC.ARRIVE,
            groupId: String(owner.playerId),
            rawPayload: {arrivingPlayerId: String(member.playerId), players}
        });
        expect(sent.sent, 'The new arrival of the member is sent to server-2: '+sent.error).toBe(true);
        await TestCrossServerPendingArrivalMemberships.expectPendingMemberJoins(
            context,
            ended,
            'The new arrival replaces the ended record and the member joins on server-2 with its new membership'
        );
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
            test('the timer of a removed pending arrival never drops the newer membership of that member listed by another server', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerPendingArrivalMemberships.runEndedArrivalTimerTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('the rejected join of a removed pending arrival never drops the newer membership of that member listed by another server', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerPendingArrivalMemberships.runEndedArrivalRejectedJoinTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a late leave of the ended membership of a removed pending arrival keeps the newer membership listed by another server', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerPendingArrivalMemberships.runEndedArrivalLateLeaveTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('the ended record of a removed pending arrival never keeps the team copy without local players', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerPendingArrivalMemberships.runEndedRecordDropsCopyTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a new arrival with a new membership replaces the ended record of a removed pending arrival and joins', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerPendingArrivalMemberships.runNewArrivalOverEndedRecordTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a leave of the current membership of a pending arrival drops that arrival', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerPendingArrivalMemberships.runCurrentMembershipLeaveTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
        });
    }

}

TestCrossServerPendingArrivalMemberships.run();
