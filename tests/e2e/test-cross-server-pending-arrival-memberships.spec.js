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
 * membership of the only pending arrival of the server-2 copy (no local players) drops it and that copy, server-2
 * answers the applied leave as done (ISSUE #556) and the member walking in is not in the team; and the timer of a pending
 * arrival removed by a leave of its membership, fired (TeamArrivalTimerProbe) after the fake server C listed that member
 * with a new membership, keeps that new membership listed on server-2 and never ends it (ISSUE #555; the owner plays on
 * server-2, so the team stays there), the same for the
 * busy rejection of the member join on server-2 and for a late leave of the ended membership, with C holding its update
 * answers once it listed that membership (its answers list only its own member) and no leave sent by server-2; a late
 * arrival of the ended membership is refused and drops the team copy it created on server-2; and a new arrival of the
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

    static async enterPendingArrival(context, isOwnerOnSecondServer = false, playersCount = 2)
    {
        let {gameConfig} = context;
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let [member, owner, ...others] = await TeamSteps.enterPlayers(context, playersCount);
        await TeamSteps.formTeam(gameConfig, owner, [member, ...others]);
        if(isOwnerOnSecondServer){
            await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE, owner);
            await CrossServerHouseAssignment.clearHouseEntry(secondServerConfig, owner);
            await TeamSteps.expectTeams(
                secondServerConfig,
                [[owner.playerId, TeamSteps.sortedIds([owner, member, ...others])]],
                'Server-2 holds the team of the owner that moved there'
            );
        }
        let secondServerUrl = E2eServerInstances.forServer(gameConfig, CrossServerHouseAssignment.SECOND_SERVER).serverBaseUrl;
        await TeamSteps.moveToServer(gameConfig, {serverUrl: secondServerUrl}, owner.playerId, member);
        await TeamSteps.setupFakeServers(Object.assign({}, context, {gameConfig: secondServerConfig}), 'teams', owner.playerId);
        expect(
            await TestCrossServerPendingArrivalMemberships.fetchPendingArrival(secondServerConfig, member),
            'Server-2 holds the pending arrival of the member'
        ).toBe(true);
        return {secondServerConfig, member, owner, others};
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

    static async expectPendingMemberJoins(context, team, message, otherMembers = TeamSteps.FAKE_MEMBERS)
    {
        let {secondServerConfig, member, owner} = team;
        expect(await TestCrossServerPendingArrivalMemberships.fetchPendingArrival(secondServerConfig, member), message+': pending').toBe(true);
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE);
        await TeamSteps.expectTeams(
            secondServerConfig,
            [[owner.playerId, TeamSteps.sortedIds([owner, member, ...otherMembers])]],
            message+': joined'
        );
        await TeamSteps.expectMemberBox(member, owner);
    }

    static async runCurrentMembershipLeaveTest(context)
    {
        let {secondServerConfig, member, owner} = await TestCrossServerPendingArrivalMemberships.enterPendingArrival(context);
        let currentMembershipId = (await TeamSteps.fetchFakeServersState(secondServerConfig, owner.playerId, 'teams'))
            .membershipIds[member.playerId];
        expect(
            await TeamSteps.sendAsFakeServer(secondServerConfig, 'c', TeamsConst.SYNC.LEAVE, owner.playerId, {
                playerId: String(member.playerId),
                membershipId: currentMembershipId
            }),
            'Server-2 answers the applied leave of the only pending arrival of its team copy as done'
        ).toEqual({isSuccess: true});
        expect(
            Object.keys(sc.get((await TeamSteps.fetchState(secondServerConfig)), 'teams', {})),
            'The leave of the only pending arrival drops the server-2 team copy without local players'
        ).toEqual([]);
        await TestCrossServerPendingArrivalMemberships.expectMemberOutOfTeam(
            context,
            {secondServerConfig, owner, member},
            'A leave of the current membership drops the pending arrival from the team'
        );
    }

    static async runRemovalEndsBothMembershipsTest(context)
    {
        let {secondServerConfig, member, owner} = await TestCrossServerPendingArrivalMemberships.enterPendingArrival(context, true);
        let state = await TeamSteps.fetchFakeServersState(secondServerConfig, owner.playerId, 'teams');
        let newerMembershipId = state.membershipIds[member.playerId];
        let olderMembershipId = TestCrossServerPendingArrivalMemberships.OLDER_MEMBERSHIP_ID;
        let senderUrl = state.servers.c.serverUrl;
        await TeamSteps.sendStaleUpdate(secondServerConfig, owner.playerId, senderUrl, member, olderMembershipId, 'c');
        await TeamSteps.sendAsFakeServer(secondServerConfig, 'c', TeamsConst.SYNC.LEAVE, owner.playerId, {
            playerId: String(member.playerId),
            membershipId: newerMembershipId
        });
        let fetchMemberState = async () => [await TeamSteps.fetchFakeServersState(secondServerConfig, owner.playerId, 'teams')].map(
            removedState => ({
                isListed: removedState.team.remotePlayersIds.includes(member.playerId),
                isEnded: [olderMembershipId, newerMembershipId].map(membershipId => removedState.endedMembershipIds.includes(membershipId))
            })
        ).shift();
        let removed = {isListed: false, isEnded: [true, true]};
        await expect.poll(fetchMemberState, {message: 'The removal ends the older remote and the newer pending memberships', timeout: TimeConstants.SERVER_RESPONSE})
            .toEqual(removed);
        for(let membershipId of [newerMembershipId, olderMembershipId]){
            await TeamSteps.sendStaleUpdate(secondServerConfig, owner.playerId, senderUrl, member, membershipId, 'c');
        }
        expect(await fetchMemberState(), 'A late update listing either membership never adds the removed member back').toEqual(removed);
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
        let entered = await TestCrossServerPendingArrivalMemberships.enterPendingArrival(context, isNewMembershipListed);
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

    static async sendArrival(ended, membershipId)
    {
        let {secondServerConfig, member, owner, state} = ended;
        return await TeamSteps.sendFakeArrival(secondServerConfig, owner, member, {
            [owner.playerId]: {serverUrl: E2eServerInstances.fetchAllServersUrls()[0], membershipId: state.membershipIds[owner.playerId]},
            [member.playerId]: {serverUrl: state.servers.c.serverUrl, membershipId}
        });
    }

    static async runEndedArrivalLeavesNoCopyTest(context)
    {
        let ended = await TestCrossServerPendingArrivalMemberships.enterEndedArrival(context, false);
        let isArrivalApplied = await TestCrossServerPendingArrivalMemberships.sendArrival(ended, ended.endedMembershipId);
        expect(isArrivalApplied, 'The late arrival of the ended membership is refused').toBe(false);
        expect(
            Object.keys(sc.get((await TeamSteps.fetchState(ended.secondServerConfig)), 'teams', {})),
            'The refused arrival of the ended membership never leaves on server-2 the team copy it created'
        ).toEqual([]);
    }

    static async runNewArrivalOverEndedRecordTest(context)
    {
        let ended = await TestCrossServerPendingArrivalMemberships.enterEndedArrival(context, false);
        expect(
            Object.keys(sc.get((await TeamSteps.fetchState(ended.secondServerConfig)), 'teams', {})),
            'The leave of the only pending arrival dropped the server-2 team copy'
        ).toEqual([]);
        await TestCrossServerPendingArrivalMemberships.sendArrival(ended, ended.newMembershipId);
        await TestCrossServerPendingArrivalMemberships.expectPendingMemberJoins(
            context,
            ended,
            'The new arrival replaces the ended record, creates the team copy with the players it lists and the member joins with its new membership',
            []
        );
    }

    static async runOwnerRemovesPendingArrivalTest(context)
    {
        let {secondServerConfig, member, owner, others} = await TestCrossServerPendingArrivalMemberships.enterPendingArrival(context, true, 3);
        let third = others[0];
        let membershipId = (await TeamSteps.fetchFakeServersState(secondServerConfig, owner.playerId, 'teams')).membershipIds[member.playerId];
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
            test('a late arrival of the ended membership of a removed pending arrival is refused and leaves no team copy', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerPendingArrivalMemberships.runEndedArrivalLeavesNoCopyTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a new arrival with a new membership replaces the ended record of a removed pending arrival and joins', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerPendingArrivalMemberships.runNewArrivalOverEndedRecordTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a leave of the current membership of the only pending arrival drops it and the team copy, answered as done', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerPendingArrivalMemberships.runCurrentMembershipLeaveTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a removal ends the older remote membership and the newer pending one, a late update never adds them back', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerPendingArrivalMemberships.runRemovalEndsBothMembershipsTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
        });
    }

}

TestCrossServerPendingArrivalMemberships.run();
