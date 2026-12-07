/**
 *
 * Reldens - Test Cross Server Clan Rejoined Members
 *
 * Tests a clan member removed on server-1 that joins the clan again (a new clan_members row) while server-2, where the
 * viewer plays in the second house, has not applied the members change of that removal yet (exclusive group): with
 * the server-2 members load of that removal held before it runs (LiveObjectsOverrides holdsCount) until the new row is
 * stored, so server-2 reloads only after both, a second removal leaves the member never listed on server-2 by a delayed
 * server-1 update with either of its rows (Greptile on PR 404); with server-2 refusing those members changes, the member
 * logged in on server-2 (its join there replaces the old row server-2 kept) and removed again is never listed by a
 * delayed server-1 update with its old row; and with server-1 sending only the members change of the removal and the
 * server-2 members load holding only its result after it ran without the member (holdsAfterCall), the member joined
 * again that logs in on server-2 before that load is applied waits for it (its login clan join is queued after the held
 * members change, ISSUE #577) and joins the clan on server-2 with its new row once it is applied (a clan player with
 * its panel, listed by the viewer, no clan removed message, its old row ended and its new row never ended), and a
 * later server-1 update listing it with that new row is applied (Greptile on PR 385, valid clan members disappear).
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { CrossServerHouseAssignment } = require('./helpers/cross-server-house-assignment');
const { E2eServerInstances } = require('./helpers/e2e-server-instances');
const { TeamSteps } = require('./helpers/team-steps');
const { ClanSteps } = require('./helpers/clan-steps');
const { RoomMessagesRecorder } = require('./helpers/room-messages-recorder');
const { RoomObjectsApi } = require('./helpers/room-objects-api');
const { SecurityApi } = require('./helpers/security-api');
const { Navigation } = require('./helpers/navigation');
const { Login } = require('./helpers/login');
const { TimeConstants } = require('./helpers/time-constants');
const { Selectors } = require('./selectors');
const { TeamsConst } = require('../../lib/teams/constants');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestCrossServerClanRejoinedMembers
{

    static MEMBERS_CHANGES_PATH = '/api/e2e/live-objects/room-method-failures?callsKey=clanCrossServerStateSync&methodKey=receiveMembersChange';
    static MEMBERS_QUEUE_CALLS_PATH = '/api/e2e/live-objects/room-method-failures?callsKey=clanCrossServerStateSync&methodKey=queue';

    static async runRejoinedBeforeReloadTest(context)
    {
        let {gameConfig, e2eGroup} = context;
        let entered = await ClanSteps.enterWithViewerOnSecondServer(context);
        let {secondServerConfig, clanId, owner, member, viewer, allIds, keptIds} = entered;
        let firstMembershipId = entered.membershipId;
        await TeamSteps.setupFakeServers(Object.assign({}, context, {gameConfig: secondServerConfig}), 'clans', clanId);
        await ClanSteps.holdMembersLoad(secondServerConfig, e2eGroup, false);
        await ClanSteps.leave(owner, clanId, member.playerId);
        await ClanSteps.expectMembers(gameConfig, clanId, keptIds, 'The owner removes the member on server-1');
        await ClanSteps.expectMembersLoadHeld(secondServerConfig, 'The members change of the removal waits on the held members load of server-2');
        await ClanSteps.inviteAndAccept(gameConfig, owner, member, clanId);
        await expect.poll(async () => (await ClanSteps.fetchStoredMemberships(gameConfig, member.playerId)).length, {
            message: 'The member joins again: its new clan_members row is stored while server-2 still holds its members load',
            timeout: TimeConstants.SERVER_RESPONSE
        }).toBe(1);
        let secondMembershipId = [...await ClanSteps.fetchStoredMemberships(gameConfig, member.playerId)].shift().id;
        expect(secondMembershipId, 'The member joins again with a new clan_members row').not.toBe(firstMembershipId);
        let released = await SecurityApi.request(secondServerConfig, 'POST', '/api/e2e/live-objects/held-calls-release', {});
        expect(released.released, 'The held members load of server-2 runs after the removal and the new join').toBe(1);
        await ClanSteps.expectMembers(secondServerConfig, clanId, allIds, 'Server-2 reloads the members only after both changes');
        await ClanSteps.expectMembers(gameConfig, clanId, allIds, 'Server-1 ends the new join once server-2 answered its members change');
        await ClanSteps.leave(owner, clanId, member.playerId);
        await ClanSteps.expectMembers(secondServerConfig, clanId, keptIds, 'Server-2 applies the second removal');
        for(let membershipId of [firstMembershipId, secondMembershipId]){
            await ClanSteps.expectStaleUpdateKeepsOut(
                secondServerConfig,
                {clanId, senderUrl: E2eServerInstances.fetchAllServersUrls()[0], member, membershipId},
                viewer,
                'A delayed server-1 update listing the member with its row '+membershipId+' never lists it again on server-2'
            );
        }
    }

    static async runRejoinedOnSecondServerTest(context)
    {
        let {gameConfig, e2eGroup} = context;
        let entered = await ClanSteps.enterWithViewerOnSecondServer(context);
        let {secondServerConfig, clanId, owner, member, viewer, allIds, keptIds} = entered;
        await ClanSteps.overrideSyncMethod(secondServerConfig, e2eGroup, 'receiveMembersChange', {failuresCount: 1000});
        await ClanSteps.leave(owner, clanId, member.playerId);
        await ClanSteps.expectMembers(gameConfig, clanId, keptIds, 'The owner removes the member on server-1');
        await ClanSteps.joinAgain(gameConfig, owner, member, clanId, entered.membershipId, allIds);
        await expect.poll(
            async () => (await SecurityApi.request(secondServerConfig, 'GET', TestCrossServerClanRejoinedMembers.MEMBERS_CHANGES_PATH)).done,
            {message: 'Server-2 refused the members changes of the removal and of the new join', timeout: TimeConstants.SERVER_RESPONSE}
        ).toBeGreaterThanOrEqual(2);
        await ClanSteps.expectMembers(secondServerConfig, clanId, allIds, 'Server-2 still keeps the member under its old row');
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE, member);
        await ClanSteps.expectConnected(secondServerConfig, clanId, [member, viewer], 'The member logs in on server-2 under its new row');
        let restored = await SecurityApi.request(secondServerConfig, 'POST', '/api/e2e/live-objects/restore', {group: e2eGroup});
        expect(restored.restored, 'Server-2 answers the members changes again').toBeGreaterThan(0);
        await ClanSteps.leave(owner, clanId, member.playerId);
        await ClanSteps.expectMembers(secondServerConfig, clanId, keptIds, 'Server-2 applies the later removal');
        await TeamSteps.setupFakeServers(Object.assign({}, context, {gameConfig: secondServerConfig}), 'clans', clanId);
        await ClanSteps.expectStaleUpdateKeepsOut(
            secondServerConfig,
            {clanId, senderUrl: E2eServerInstances.fetchAllServersUrls()[0], member, membershipId: entered.membershipId},
            viewer,
            'A delayed server-1 update listing the old row of the member never lists it again on server-2'
        );
    }

    static async runLoginDuringStaleLoadTest(context)
    {
        let {gameConfig, e2eGroup} = context;
        let entered = await ClanSteps.enterWithViewerOnSecondServer(context);
        let {secondServerConfig, clanId, owner, member, viewer, allIds, keptIds} = entered;
        await ClanSteps.overrideSyncMethod(gameConfig, e2eGroup, 'sendMembersChange', {passesCount: 1, failuresCount: 1000});
        await ClanSteps.holdMembersLoad(secondServerConfig, e2eGroup, true);
        await ClanSteps.leave(owner, clanId, member.playerId);
        await ClanSteps.expectMembers(gameConfig, clanId, keptIds, 'The owner removes the member on server-1');
        await ClanSteps.expectMembersLoadHeld(secondServerConfig, 'Server-2 loaded the members of the removal without the member and holds that load');
        await ClanSteps.joinAgain(gameConfig, owner, member, clanId, entered.membershipId, allIds);
        let newMembershipId = String([...await ClanSteps.fetchStoredMemberships(gameConfig, member.playerId)].shift().id);
        let houseName = CrossServerHouseAssignment.SECOND_HOUSE;
        let queueCounter = {targetKeys: ['membersChangesLock'], failuresCount: 0};
        await ClanSteps.overrideSyncMethod(secondServerConfig, e2eGroup, 'queue', queueCounter);
        let placed = await RoomObjectsApi.placePlayerOnChangePoint(member.page, gameConfig, Login.TOWN_ROOM_NAME, houseName);
        expect(placed.position, 'The member is placed on the change point to the server-2 house: '+placed.error)
            .toBeTruthy();
        await expect.poll(
            async () => (await SecurityApi.request(
                secondServerConfig,
                'GET',
                TestCrossServerClanRejoinedMembers.MEMBERS_QUEUE_CALLS_PATH
            )).called,
            {
                message: 'The login clan join of the member on server-2 is queued after the held members change'
                    +' (ISSUE #577)',
                timeout: TimeConstants.SERVER_RESPONSE
            }
        ).toBe(1);
        await ClanSteps.expectConnected(
            secondServerConfig,
            clanId,
            [viewer],
            'The member joins no clan on server-2 while the held members change runs'
        );
        expect(await Navigation.getCurrentRoomName(member.page), 'The member scene join waits for its clan join')
            .not.toBe(houseName);
        let released = await SecurityApi.request(secondServerConfig, 'POST', '/api/e2e/live-objects/held-calls-release', {});
        expect(released.released, 'The held load without the member is applied before its login clan join').toBe(1);
        await Navigation.waitForRoom(member.page, houseName, TimeConstants.ROOM_TRANSITION);
        await RoomMessagesRecorder.start(member.page);
        await expect.poll(async () => (await ClanSteps.fetchClans(secondServerConfig))[clanId]?.isMembersChangePending, {
            message: 'Server-2 ends applying the members change of the held load and the login clan join',
            timeout: TimeConstants.SERVER_RESPONSE
        }).toBe(false);
        await ClanSteps.expectConnected(
            secondServerConfig,
            clanId,
            [member, viewer],
            'The member joins the clan on server-2 with its new row'
        );
        await ClanSteps.expectMembers(secondServerConfig, clanId, allIds, 'Server-2 keeps the member with its new row');
        await expect(member.page.locator(Selectors.clans.container), 'The member keeps its clan panel').toHaveCount(1);
        await expect(member.page.locator(Selectors.clans.nameInput), 'The member never gets the create form').toHaveCount(0);
        await expect(viewer.page.locator('.clan-player-'+member.playerId), 'The viewer clan panel lists the member').toHaveCount(1);
        expect(
            await RoomMessagesRecorder.fetchReceived(member.page, TeamsConst.ACTIONS.CLAN_REMOVED),
            'The member never gets the clan removed message'
        ).toEqual([]);
        let endedMembershipIds = (await TeamSteps.fetchFakeServersState(secondServerConfig, clanId, 'clans')).endedMembershipIds;
        expect(endedMembershipIds, 'Server-2 ends the replaced row of the member').toContain(String(entered.membershipId));
        expect(endedMembershipIds, 'Server-2 never ends the new row of the member').not.toContain(newMembershipId);
        await Login.moveThroughChangePoint(member.page, secondServerConfig, CrossServerHouseAssignment.SECOND_HOUSE, Login.TOWN_ROOM_NAME, member.playerName);
        await Navigation.waitForRoom(member.page, Login.TOWN_ROOM_NAME, TimeConstants.ROOM_TRANSITION);
        await ClanSteps.expectRemoteMember(
            secondServerConfig,
            clanId,
            member,
            true,
            'A later server-1 update listing the member with its new row is applied on server-2'
        );
        await expect(viewer.page.locator('.clan-player-'+member.playerId), 'The viewer clan panel lists the member playing on server-1')
            .toHaveCount(1, {timeout: TimeConstants.SERVER_RESPONSE});
    }

    static run()
    {
        test.describe('Cross Server Clan Rejoined Members', () => {
            test('a member removed, joined again and removed again before a reload is never listed by a delayed update of either row', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerClanRejoinedMembers.runRejoinedBeforeReloadTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a member joined again on server-1 and logged in on server-2 while server-2 refused the removal is never listed by its old row', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerClanRejoinedMembers.runRejoinedOnSecondServerTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a member joined again on server-1 that logs in on server-2 while a stale members load is held joins the clan with its new row once the load is applied', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerClanRejoinedMembers.runLoginDuringStaleLoadTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
        });
    }

}

TestCrossServerClanRejoinedMembers.run();
