/**
 *
 * Reldens - Test Cross Server Membership Arrivals
 *
 * Tests the team arrivals of a membership that already ended on server-1 (exclusive group, a team of two on server-1
 * with the TeamsProbe fake servers B and C, one remote member each): the arrival of the member of C that C sent before
 * the owner disbanded the team on server-1, and before the disband the owner sent from the second house on server-2
 * (both list the owner with its membership), is refused and never creates the team again on server-1 (ISSUE #548); and
 * the arrival of the member of C dropped by its timer (TeamArrivalTimerProbe) ends that membership, so the same
 * arrival sent again is refused, keeps no pending arrival and adds nothing to the team; a leave C sends for a team
 * server-1 does not hold ends the membership it names, so the arrival of C carrying that membership is refused and
 * changes nothing in the team (ISSUE #551); the member of C removed by the owner and listed again by C without a
 * membership ID is added back, an entry without membership is never taken as ended (ISSUE #544); and the ended
 * memberships kept
 * for TeamsConst.SYNC.ENDED_MEMBERSHIP_LIFETIME_MS (ISSUE #552): the membership of the member of B removed by the owner
 * is kept as ended, once its expiry is moved to the past (TeamArrivalTimerProbe) the removal of the member of C drops
 * it and keeps the newer one, and once dropped an older list of B carrying it adds that member again; and a team
 * arrival refused by server-2 for the last member playing on server-1 (the owner walked off the second house entry on
 * server-2, the fake servers listed on server-1) tells the mover it left, server-1 drops its team copy, sends its update
 * without local members and server-2 stops listing the mover (ISSUE #556, moveMemberToServer).
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { CrossServerHouseAssignment } = require('./helpers/cross-server-house-assignment');
const { TeamSteps } = require('./helpers/team-steps');
const { RoomMessagesRecorder } = require('./helpers/room-messages-recorder');
const { SecurityApi } = require('./helpers/security-api');
const { E2eServerInstances } = require('./helpers/e2e-server-instances');
const { TimeConstants } = require('./helpers/time-constants');
const { TeamsConst } = require('../../lib/teams/constants');
const { sc } = require('@reldens/utils');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestCrossServerMembershipArrivals
{

    static UNKNOWN_TEAM_ID = '999999';
    static UNKNOWN_TEAM_MEMBERSHIP_ID = 'e2eMembershipOfAnUnknownTeam';

    static async enterTeamWithFakeServers(context)
    {
        let [member, owner] = await TeamSteps.enterPlayers(context, 2);
        await TeamSteps.formTeam(context.gameConfig, owner, [member]);
        await TeamSteps.setupFakeServers(context, 'teams', owner.playerId);
        return {member, owner, fakeState: await TeamSteps.fetchFakeServersState(context.gameConfig, owner.playerId, 'teams')};
    }

    static async sendOlderArrival(gameConfig, entered, ownerServerUrl, arriving)
    {
        let {owner, fakeState} = entered;
        let players = {[owner.playerId]: {serverUrl: ownerServerUrl, membershipId: fakeState.membershipIds[owner.playerId]}};
        players[arriving.playerId] = {
            serverUrl: fakeState.servers[arriving.key].serverUrl,
            membershipId: fakeState.membershipIds[arriving.playerId]
        };
        for(let player of [owner, arriving]){
            players[player.playerId].data = {player_id: player.playerId, name: player.playerName};
        }
        return await SecurityApi.request(gameConfig, 'POST', '/api/e2e/teams/fake-servers/send', {
            key: arriving.key,
            action: TeamsConst.SYNC.ARRIVE,
            groupId: String(owner.playerId),
            rawPayload: {arrivingPlayerId: String(arriving.playerId), players}
        });
    }

    static async expectArrivalRefused(gameConfig, sent, message)
    {
        expect(Object.keys((await TeamSteps.fetchState(gameConfig)).teams || {}), message).toEqual([]);
        expect(sent.answer, message+': the arrival is refused: '+sent.error).toBe(false);
    }

    static async runDisbandedTeamArrivalTest(context)
    {
        let {gameConfig} = context;
        let entered = await TestCrossServerMembershipArrivals.enterTeamWithFakeServers(context);
        await RoomMessagesRecorder.sendMessage(entered.owner.page, {act: TeamsConst.ACTIONS.TEAM_LEAVE});
        await TeamSteps.expectTeams(gameConfig, [], 'The owner disbands the team on server-1');
        await TestCrossServerMembershipArrivals.expectArrivalRefused(
            gameConfig,
            await TestCrossServerMembershipArrivals.sendOlderArrival(
                gameConfig,
                entered,
                E2eServerInstances.fetchAllServersUrls()[0],
                TeamSteps.FAKE_MEMBERS[1]
            ),
            'The arrival sent before the disband never creates the team again on server-1'
        );
    }

    static async runReceivedDisbandArrivalTest(context)
    {
        let {gameConfig} = context;
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let entered = await TestCrossServerMembershipArrivals.enterTeamWithFakeServers(context);
        let {owner, member} = entered;
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE, owner);
        await TeamSteps.expectTeams(
            secondServerConfig,
            [[owner.playerId, TeamSteps.sortedIds([owner, member])]],
            'Server-2 holds the team of the owner that moved there'
        );
        await RoomMessagesRecorder.sendMessage(owner.page, {act: TeamsConst.ACTIONS.TEAM_LEAVE});
        await TeamSteps.expectTeams(gameConfig, [], 'Server-1 applies the disband the owner sent from server-2');
        await TestCrossServerMembershipArrivals.expectArrivalRefused(
            gameConfig,
            await TestCrossServerMembershipArrivals.sendOlderArrival(gameConfig, entered, secondServerConfig.serverBaseUrl, TeamSteps.FAKE_MEMBERS[1]),
            'The arrival sent before the received disband never creates the team again on server-1'
        );
    }

    static async fetchPendingArrival(gameConfig, fakeMember)
    {
        return (await SecurityApi.request(gameConfig, 'POST', '/api/e2e/teams/arrival-timer/capture', {playerId: fakeMember.playerId}))
            .captured;
    }

    static async runDroppedArrivalTest(context)
    {
        let {gameConfig} = context;
        let {owner, member} = await TestCrossServerMembershipArrivals.enterTeamWithFakeServers(context);
        let [keptFakeMember, arrivingFakeMember] = TeamSteps.FAKE_MEMBERS;
        await TeamSteps.sendAsFakeServer(gameConfig, arrivingFakeMember.key, TeamsConst.SYNC.ARRIVE, owner.playerId);
        expect(
            await TestCrossServerMembershipArrivals.fetchPendingArrival(gameConfig, arrivingFakeMember),
            'Server-1 holds the pending arrival of the member of C'
        ).toBe(true);
        expect(
            await SecurityApi.request(gameConfig, 'POST', '/api/e2e/teams/arrival-timer/fire', {playerId: arrivingFakeMember.playerId}),
            'The arrival timer drops the unclaimed arrival'
        ).toEqual({fired: true, dropped: true});
        let keptIds = [[owner.playerId, TeamSteps.sortedIds([owner, member, keptFakeMember])]];
        await TeamSteps.expectTeams(gameConfig, keptIds, 'The dropped arrival leaves the team');
        let sent = await SecurityApi.request(gameConfig, 'POST', '/api/e2e/teams/fake-servers/send', {
            key: arrivingFakeMember.key,
            action: TeamsConst.SYNC.ARRIVE,
            groupId: String(owner.playerId)
        });
        expect(sent.answer, 'The same arrival sent again is refused: '+sent.error).toBe(false);
        expect(
            await TestCrossServerMembershipArrivals.fetchPendingArrival(gameConfig, arrivingFakeMember),
            'No pending arrival is kept for the dropped membership'
        ).toBeUndefined();
        await TeamSteps.expectTeams(gameConfig, keptIds, 'The arrival of the dropped membership adds nothing to the team');
    }

    static async expectEndedMemberships(gameConfig, owner, endedId, notEndedId, message)
    {
        let fetchEndedIds = async () => (await TeamSteps.fetchFakeServersState(gameConfig, owner.playerId, 'teams')).endedMembershipIds;
        await expect.poll(fetchEndedIds, {message: message+': kept as ended', timeout: TimeConstants.SERVER_RESPONSE}).toContain(endedId);
        await expect.poll(fetchEndedIds, {message: message+': not kept', timeout: TimeConstants.SERVER_RESPONSE}).not.toContain(notEndedId);
    }

    static async runUnknownTeamLeaveTest(context)
    {
        let {gameConfig} = context;
        let entered = await TestCrossServerMembershipArrivals.enterTeamWithFakeServers(context);
        let {owner, member, fakeState} = entered;
        let arrivingFakeMember = TeamSteps.FAKE_MEMBERS[1];
        let endedMembershipId = TestCrossServerMembershipArrivals.UNKNOWN_TEAM_MEMBERSHIP_ID;
        await TeamSteps.sendAsFakeServer(gameConfig, arrivingFakeMember.key, TeamsConst.SYNC.LEAVE, TestCrossServerMembershipArrivals.UNKNOWN_TEAM_ID, {
            playerId: String(arrivingFakeMember.playerId),
            membershipId: endedMembershipId
        });
        await TestCrossServerMembershipArrivals.expectEndedMemberships(
            gameConfig,
            owner,
            endedMembershipId,
            fakeState.membershipIds[arrivingFakeMember.playerId],
            'A leave for a team server-1 does not hold ends the membership it names'
        );
        let sent = await TestCrossServerMembershipArrivals.sendOlderArrival(
            gameConfig,
            {owner, fakeState: {...fakeState, membershipIds: {...fakeState.membershipIds, [arrivingFakeMember.playerId]: endedMembershipId}}},
            E2eServerInstances.fetchAllServersUrls()[0],
            arrivingFakeMember
        );
        expect(sent.answer, 'The arrival of the membership that leave ended is refused: '+sent.error).toBe(false);
        await TeamSteps.expectTeams(
            gameConfig,
            [[owner.playerId, TeamSteps.sortedIds([owner, member, ...TeamSteps.FAKE_MEMBERS])]],
            'The refused arrival changes nothing in the team'
        );
    }

    static async runListedWithoutMembershipTest(context)
    {
        let {gameConfig} = context;
        let {owner, member, fakeState} = await TestCrossServerMembershipArrivals.enterTeamWithFakeServers(context);
        let [keptFakeMember, removedFakeMember] = TeamSteps.FAKE_MEMBERS;
        await RoomMessagesRecorder.sendMessage(owner.page, {act: TeamsConst.ACTIONS.TEAM_REMOVE, remove: String(removedFakeMember.playerId)});
        await TeamSteps.expectTeams(
            gameConfig,
            [[owner.playerId, TeamSteps.sortedIds([owner, member, keptFakeMember])]],
            'The owner removes the member of C'
        );
        let removedServerUrl = fakeState.servers[removedFakeMember.key].serverUrl;
        await TeamSteps.sendStaleUpdate(gameConfig, owner.playerId, removedServerUrl, removedFakeMember, '', removedFakeMember.key);
        await TeamSteps.expectTeams(
            gameConfig,
            [[owner.playerId, TeamSteps.sortedIds([owner, member, ...TeamSteps.FAKE_MEMBERS])]],
            'A list of C naming its removed member without a membership ID adds it again, no membership to compare'
        );
    }

    static async runExpiredMembershipDroppedTest(context)
    {
        let {gameConfig} = context;
        let {owner, member, fakeState} = await TestCrossServerMembershipArrivals.enterTeamWithFakeServers(context);
        let [expiringFakeMember, newerFakeMember] = TeamSteps.FAKE_MEMBERS;
        let membershipIds = [expiringFakeMember, newerFakeMember].map(fakeMember => fakeState.membershipIds[fakeMember.playerId]);
        await RoomMessagesRecorder.sendMessage(owner.page, {act: TeamsConst.ACTIONS.TEAM_REMOVE, remove: String(expiringFakeMember.playerId)});
        await TestCrossServerMembershipArrivals.expectEndedMemberships(
            gameConfig,
            owner,
            membershipIds[0],
            membershipIds[1],
            'The removed membership of the member of B is kept as ended, the one of C is still live'
        );
        expect(
            await SecurityApi.request(gameConfig, 'POST', '/api/e2e/teams/ended-membership/expire', {kind: 'teams', membershipId: membershipIds[0]}),
            'The ended membership of the member of B expires'
        ).toEqual({expired: true});
        await RoomMessagesRecorder.sendMessage(owner.page, {act: TeamsConst.ACTIONS.TEAM_REMOVE, remove: String(newerFakeMember.playerId)});
        await TestCrossServerMembershipArrivals.expectEndedMemberships(
            gameConfig,
            owner,
            membershipIds[1],
            membershipIds[0],
            'The next ended membership keeps itself and drops the expired one'
        );
        return {owner, member, fakeState, expiringFakeMember, expiredMembershipId: membershipIds[0]};
    }

    static async runRefusedArrivalLastLocalMemberTest(context)
    {
        let {page, gameConfig, e2eGroup} = context;
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let [mover, owner] = await TeamSteps.enterPlayers(context, 2);
        await TeamSteps.formTeam(gameConfig, owner, [mover]);
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE, owner);
        await CrossServerHouseAssignment.clearHouseEntry(secondServerConfig, owner);
        await TeamSteps.setupFakeServers(context, 'teams', owner.playerId);
        let fetchUpdatesCount = async () => (await TeamSteps.fetchFakeServersState(gameConfig, owner.playerId, 'teams')).servers.c.requests.filter(
            sentRequest => TeamsConst.SYNC.UPDATE === sentRequest.action
        ).length;
        let updatesCount = await fetchUpdatesCount();
        await TeamSteps.refuseNextArrival(secondServerConfig, e2eGroup);
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE);
        await expect(page.locator('#box-'+TeamsConst.KEY+owner.playerId), 'The last local member whose arrival was refused is told it left')
            .toHaveCount(0, {timeout: TimeConstants.SERVER_RESPONSE});
        await TeamSteps.expectTeams(gameConfig, [], 'Server-1 drops the team copy its last local member left (ISSUE #556)');
        await expect.poll(fetchUpdatesCount, {message: 'Server-1 sends its update without local members', timeout: TimeConstants.SERVER_RESPONSE})
            .toBeGreaterThan(updatesCount);
        await expect.poll(
            async () => sc.get(sc.get((await TeamSteps.fetchState(secondServerConfig)).teams, owner.playerId, {}), 'playersIds', []),
            {message: 'Server-2 stops listing the member server-1 dropped', timeout: TimeConstants.SERVER_RESPONSE}
        ).not.toContain(mover.playerId);
    }

    static async runDroppedMembershipListedAgainTest(context)
    {
        let {gameConfig} = context;
        let dropped = await TestCrossServerMembershipArrivals.runExpiredMembershipDroppedTest(context);
        let {owner, member, expiringFakeMember} = dropped;
        await TeamSteps.sendStaleUpdate(
            gameConfig,
            owner.playerId,
            dropped.fakeState.servers[expiringFakeMember.key].serverUrl,
            expiringFakeMember,
            dropped.expiredMembershipId,
            expiringFakeMember.key
        );
        await TeamSteps.expectTeams(
            gameConfig,
            [[owner.playerId, TeamSteps.sortedIds([owner, member, expiringFakeMember])]],
            'An older list of B carrying the dropped membership adds its member again'
        );
    }

    static run()
    {
        test.describe('Cross Server Membership Arrivals', () => {
            test('an arrival sent before the owner disbanded the team on server-1 never creates that team again', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerMembershipArrivals.runDisbandedTeamArrivalTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('an arrival sent before the disband server-1 received from server-2 never creates that team again', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerMembershipArrivals.runReceivedDisbandArrivalTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('an arrival dropped by its timer is refused when the same membership arrives again', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerMembershipArrivals.runDroppedArrivalTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a leave for a team this server does not hold ends the membership it names and its arrival is refused', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerMembershipArrivals.runUnknownTeamLeaveTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a removed member listed again without a membership ID is added back, no membership to compare', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerMembershipArrivals.runListedWithoutMembershipTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('an expired ended membership is dropped by the next ended membership, which is kept', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerMembershipArrivals.runExpiredMembershipDroppedTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a refused team arrival of the last local member drops the server-1 team copy and server-2 stops listing it', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerMembershipArrivals.runRefusedArrivalLastLocalMemberTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('an older list carrying a dropped ended membership adds that member again', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerMembershipArrivals.runDroppedMembershipListedAgainTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
        });
    }

}

TestCrossServerMembershipArrivals.run();
