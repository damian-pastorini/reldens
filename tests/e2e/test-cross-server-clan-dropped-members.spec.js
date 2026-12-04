/**
 *
 * Reldens - Test Cross Server Clan Dropped Members
 *
 * Tests the clan members a server already dropped after an unanswered clan update (exclusive group, the second house
 * on server-2 and the town on server-1, the answer of the update read as failed once by the clans sync method override
 * TeamSyncMethodOverrides, or the fake server B in fail mode), so the removal of that member finds no remote entry to
 * end (Greptile on PR 385, removed clan members reappear): the owner on server-1 removing the member playing on
 * server-2 keeps its membership (the clan_members row id) ended, so a late server-2 update listing it never lists it
 * again, nor a late answer of server-2 read after the removal (the answer read held until the release); server-2,
 * where the member played on the fake server B and was dropped, applies the members change of that removal made on
 * server-1 and a late update of B listing it never lists it again; the member joining again (a new clan_members row)
 * is listed with that new membership; a member removed on server-1 and joined again (a new row) while the server-2
 * members load of that removal is held (LiveObjectsOverrides holdsCount), so server-2 reloads only after both, then
 * removed again, is never listed on server-2 by a delayed server-1 update with either of its rows (Greptile on PR 404);
 * a member removed and joined again on server-1 while server-2 refuses those members changes, then logged in on
 * server-2 (its join there replaces the old row server-2 kept), is never listed on server-2 by a delayed server-1
 * update with its old row after a later removal; and the owner on server-2 disbanding the clan while the member playing on
 * server-1 was dropped leaves nothing: the disband reaches server-1, which drops the clan and closes the member clan
 * panel, and a late server-1 update for that clan is answered with no members and loads no clan on server-2.
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { CrossServerHouseAssignment } = require('./helpers/cross-server-house-assignment');
const { E2eServerInstances } = require('./helpers/e2e-server-instances');
const { TeamSteps } = require('./helpers/team-steps');
const { ClanSteps } = require('./helpers/clan-steps');
const { RoomObjectsApi } = require('./helpers/room-objects-api');
const { GameplayE2eStateApi } = require('./helpers/gameplay-e2e-state-api');
const { SecurityApi } = require('./helpers/security-api');
const { Navigation } = require('./helpers/navigation');
const { Login } = require('./helpers/login');
const { TimeConstants } = require('./helpers/time-constants');
const { Selectors } = require('./selectors');
const { TeamsConst } = require('../../lib/teams/constants');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestCrossServerClanDroppedMembers
{

    static ANSWER_READS_PATH = '/api/e2e/live-objects/room-method-failures?callsKey=clanCrossServerStateSync&methodKey=readServerAnswer';
    static MEMBERS_LOAD_CALLS_PATH = '/api/e2e/live-objects/room-method-failures?callsKey=entity.clanMembers&methodKey=loadByWithRelations';
    static MEMBERS_CHANGES_PATH = '/api/e2e/live-objects/room-method-failures?callsKey=clanCrossServerStateSync&methodKey=receiveMembersChange';

    static async overrideClanSyncMethod(serverConfig, e2eGroup, methodKey, behavior)
    {
        let override = await SecurityApi.request(
            serverConfig,
            'POST',
            '/api/e2e/teams/sync-method-failure',
            Object.assign({group: e2eGroup, kind: 'clans', targetKeys: [], methodKey}, behavior)
        );
        expect(override.methodKey, 'The clans sync '+methodKey+' calls are overridden: '+override.error).toBe(methodKey);
    }

    static async lowerLife(serverConfig, roomName, player)
    {
        let life = (await GameplayE2eStateApi.fetchPlayer(serverConfig, roomName, player.playerName)).life;
        let lowered = await RoomObjectsApi.setPlayerAffectedProperty(serverConfig, roomName, player.playerName, life - 1);
        expect(lowered.value, 'The life of '+player.playerName+' is lowered, so its clan update is sent').toBe(life - 1);
    }

    static async expectRemoteMember(serverConfig, clanId, member, isListed, message)
    {
        await expect.poll(
            async () => (await TeamSteps.fetchFakeServersState(serverConfig, clanId, 'clans')).team.remotePlayersIds.includes(member.playerId),
            {message, timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(isListed);
    }

    static async enterDroppedRemoteMember(context)
    {
        let {gameConfig, e2eGroup} = context;
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let {clanId, players} = await ClanSteps.enterWithClan(context, 2, 1);
        let [owner, member] = players;
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE, member);
        let membershipId = [...await ClanSteps.fetchStoredMemberships(gameConfig, member.playerId)].shift().id;
        await TeamSteps.setupFakeServers(context, 'clans', clanId);
        await TestCrossServerClanDroppedMembers.expectRemoteMember(gameConfig, clanId, member, true, 'Server-1 lists the member playing on server-2');
        await TestCrossServerClanDroppedMembers.overrideClanSyncMethod(gameConfig, e2eGroup, 'readServerAnswer', {failuresCount: 1});
        await TestCrossServerClanDroppedMembers.lowerLife(gameConfig, Login.TOWN_ROOM_NAME, owner);
        await TestCrossServerClanDroppedMembers.expectRemoteMember(gameConfig, clanId, member, false, 'The unanswered update to server-2 drops the member playing there');
        return {secondServerConfig, clanId, owner, member, membershipId, senderUrl: secondServerConfig.serverBaseUrl};
    }

    static async removeDroppedMember(context, dropped)
    {
        let {clanId, owner, member} = dropped;
        await ClanSteps.leave(owner, clanId, member.playerId);
        await ClanSteps.expectMembers(context.gameConfig, clanId, [owner.playerId], 'The owner removes the member whose remote entry was dropped');
        await expect(member.page.locator(Selectors.clans.container), 'The removed member closes its clan panel on server-2')
            .toHaveCount(0, {timeout: TimeConstants.SERVER_RESPONSE});
    }

    static async runDroppedMemberRemovalTest(context)
    {
        let dropped = await TestCrossServerClanDroppedMembers.enterDroppedRemoteMember(context);
        await TestCrossServerClanDroppedMembers.removeDroppedMember(context, dropped);
        await ClanSteps.expectStaleUpdateKeepsOut(
            context.gameConfig,
            dropped,
            dropped.owner,
            'A late server-2 update never lists again the removed member whose remote entry was dropped'
        );
    }

    static async runDroppedMemberLateAnswerTest(context)
    {
        let {gameConfig, e2eGroup} = context;
        let dropped = await TestCrossServerClanDroppedMembers.enterDroppedRemoteMember(context);
        let {clanId, owner, member} = dropped;
        await TestCrossServerClanDroppedMembers.overrideClanSyncMethod(gameConfig, e2eGroup, 'readServerAnswer', {holdsCount: 1, failuresCount: 0});
        await TestCrossServerClanDroppedMembers.lowerLife(gameConfig, Login.TOWN_ROOM_NAME, owner);
        await expect.poll(
            async () => (await SecurityApi.request(gameConfig, 'GET', TestCrossServerClanDroppedMembers.ANSWER_READS_PATH)).held,
            {message: 'The server-2 answer listing the member waits to be read on server-1', timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(1);
        await TestCrossServerClanDroppedMembers.removeDroppedMember(context, dropped);
        let released = await SecurityApi.request(gameConfig, 'POST', '/api/e2e/live-objects/held-calls-release', {});
        expect(released.released, 'The answer server-2 gave before the removal is read now').toBe(1);
        await owner.page.waitForTimeout(TeamSteps.SETTLE_MS);
        await TestCrossServerClanDroppedMembers.expectRemoteMember(
            gameConfig,
            clanId,
            member,
            false,
            'The late server-2 answer read after the removal never lists the removed member again'
        );
        await expect(owner.page.locator('.clan-player-'+member.playerId), 'The owner clan panel never lists the removed member').toHaveCount(0);
    }

    static async enterClanWithViewerOnSecondServer(context)
    {
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let {clanId, players} = await ClanSteps.enterWithClan(context, 3, 2);
        let [owner, member, viewer] = players;
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE, viewer);
        let allIds = TeamSteps.sortedIds([owner, member, viewer]);
        await ClanSteps.expectMembers(secondServerConfig, clanId, allIds, 'Server-2 loads the clan of the member playing there');
        return {
            secondServerConfig,
            clanId,
            owner,
            member,
            viewer,
            allIds,
            keptIds: TeamSteps.sortedIds([owner, viewer]),
            membershipId: [...await ClanSteps.fetchStoredMemberships(context.gameConfig, member.playerId)].shift().id
        };
    }

    static async runMembersChangeOnThirdServerTest(context)
    {
        let {gameConfig, e2eGroup} = context;
        let entered = await TestCrossServerClanDroppedMembers.enterClanWithViewerOnSecondServer(context);
        let {secondServerConfig, clanId, owner, member, viewer, membershipId} = entered;
        await member.page.reload();
        await TestCrossServerClanDroppedMembers.expectRemoteMember(secondServerConfig, clanId, member, false, 'The member logged out on server-1 is not listed on server-2');
        let fakeServers = await SecurityApi.request(secondServerConfig, 'POST', '/api/e2e/teams/fake-servers', {
            group: e2eGroup,
            kind: 'clans',
            groupId: clanId,
            servers: [{key: 'b', playerId: member.playerId, playerName: member.playerName}, TeamSteps.FAKE_MEMBERS[1]]
        });
        expect(fakeServers.serversUrls, 'The member plays on the fake server B of server-2: '+fakeServers.error).toHaveLength(2);
        await TestCrossServerClanDroppedMembers.expectRemoteMember(secondServerConfig, clanId, member, true, 'Server-2 lists the member playing on B');
        await TeamSteps.setFakeServerMode(secondServerConfig, 'b', 'fail');
        await TestCrossServerClanDroppedMembers.lowerLife(secondServerConfig, CrossServerHouseAssignment.SECOND_HOUSE, viewer);
        await TestCrossServerClanDroppedMembers.expectRemoteMember(secondServerConfig, clanId, member, false, 'The unanswered update to B drops the member');
        await ClanSteps.leave(owner, clanId, member.playerId);
        await ClanSteps.expectMembers(gameConfig, clanId, entered.keptIds, 'The owner removes the member on server-1');
        await ClanSteps.expectMembers(secondServerConfig, clanId, entered.keptIds, 'Server-2 applies the members change of the removal');
        await ClanSteps.expectStaleUpdateKeepsOut(
            secondServerConfig,
            {clanId, senderUrl: fakeServers.serversUrls[0], member, membershipId, fakeKey: 'b'},
            viewer,
            'A late update of B never lists again on server-2 the member removed by the members change it applied'
        );
    }

    static async runRejoinedDroppedMemberTest(context)
    {
        let {gameConfig} = context;
        let dropped = await TestCrossServerClanDroppedMembers.enterDroppedRemoteMember(context);
        let {secondServerConfig, clanId, owner, member, membershipId} = dropped;
        await TestCrossServerClanDroppedMembers.removeDroppedMember(context, dropped);
        await Login.moveThroughChangePoint(member.page, secondServerConfig, CrossServerHouseAssignment.SECOND_HOUSE, Login.TOWN_ROOM_NAME, member.playerName);
        await Navigation.waitForRoom(member.page, Login.TOWN_ROOM_NAME, TimeConstants.ROOM_TRANSITION);
        await ClanSteps.joinAgain(gameConfig, owner, member, clanId, membershipId);
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE, member);
        await TestCrossServerClanDroppedMembers.expectRemoteMember(gameConfig, clanId, member, true, 'Server-1 lists the member playing on server-2 with its new membership');
        await expect(owner.page.locator('.clan-player-'+member.playerId), 'The owner clan panel lists the member again')
            .toHaveCount(1, {timeout: TimeConstants.SERVER_RESPONSE});
    }

    static async runRejoinedBeforeReloadTest(context)
    {
        let {gameConfig, e2eGroup} = context;
        let entered = await TestCrossServerClanDroppedMembers.enterClanWithViewerOnSecondServer(context);
        let {secondServerConfig, clanId, owner, member, viewer, allIds, keptIds} = entered;
        let firstMembershipId = entered.membershipId;
        await TeamSteps.setupFakeServers(Object.assign({}, context, {gameConfig: secondServerConfig}), 'clans', clanId);
        let held = await SecurityApi.request(secondServerConfig, 'POST', '/api/e2e/live-objects/entity-method-override', {
            group: e2eGroup,
            entityKey: 'clanMembers',
            methodKey: 'loadByWithRelations',
            holdsCount: 1
        });
        expect(held.methodKey, 'The clan members load of server-2 is held: '+held.error).toBe('loadByWithRelations');
        await ClanSteps.leave(owner, clanId, member.playerId);
        await ClanSteps.expectMembers(gameConfig, clanId, keptIds, 'The owner removes the member on server-1');
        await expect.poll(
            async () => (await SecurityApi.request(secondServerConfig, 'GET', TestCrossServerClanDroppedMembers.MEMBERS_LOAD_CALLS_PATH)).held,
            {message: 'The members change of the removal waits on the held members load of server-2', timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(1);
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
        let entered = await TestCrossServerClanDroppedMembers.enterClanWithViewerOnSecondServer(context);
        let {secondServerConfig, clanId, owner, member, viewer, allIds, keptIds} = entered;
        await TestCrossServerClanDroppedMembers.overrideClanSyncMethod(secondServerConfig, e2eGroup, 'receiveMembersChange', {failuresCount: 1000});
        await ClanSteps.leave(owner, clanId, member.playerId);
        await ClanSteps.expectMembers(gameConfig, clanId, keptIds, 'The owner removes the member on server-1');
        await ClanSteps.joinAgain(gameConfig, owner, member, clanId, entered.membershipId, allIds);
        await expect.poll(
            async () => (await SecurityApi.request(secondServerConfig, 'GET', TestCrossServerClanDroppedMembers.MEMBERS_CHANGES_PATH)).done,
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

    static async runDisbandWithDroppedMemberTest(context)
    {
        let {gameConfig, e2eGroup} = context;
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let {clanId, players} = await ClanSteps.enterWithClan(context, 2, 1);
        let [owner, member] = players;
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE, owner);
        await ClanSteps.expectMembers(secondServerConfig, clanId, TeamSteps.sortedIds([owner, member]), 'Server-2 loads the clan of the owner');
        let membershipId = [...await ClanSteps.fetchStoredMemberships(gameConfig, member.playerId)].shift().id;
        await TeamSteps.setupFakeServers(Object.assign({}, context, {gameConfig: secondServerConfig}), 'clans', clanId);
        await TestCrossServerClanDroppedMembers.expectRemoteMember(secondServerConfig, clanId, member, true, 'Server-2 lists the member playing on server-1');
        await TestCrossServerClanDroppedMembers.overrideClanSyncMethod(secondServerConfig, e2eGroup, 'readServerAnswer', {failuresCount: 1});
        await TestCrossServerClanDroppedMembers.lowerLife(secondServerConfig, CrossServerHouseAssignment.SECOND_HOUSE, owner);
        await TestCrossServerClanDroppedMembers.expectRemoteMember(secondServerConfig, clanId, member, false, 'The unanswered update to server-1 drops the member');
        await ClanSteps.leave(owner, clanId);
        let fetchSecondServerClansIds = async () => Object.keys(await ClanSteps.fetchClans(secondServerConfig));
        await expect.poll(fetchSecondServerClansIds, {message: 'The owner disbands the clan on server-2', timeout: TimeConstants.SERVER_RESPONSE})
            .not.toContain(String(clanId));
        await expect.poll(async () => Object.keys(await ClanSteps.fetchClans(gameConfig)), {
            message: 'The disband reaches server-1, where the member plays, and server-1 drops the clan',
            timeout: TimeConstants.SERVER_RESPONSE
        }).not.toContain(String(clanId));
        await expect(member.page.locator(Selectors.clans.container), 'The member on server-1 closes its clan panel')
            .toHaveCount(0, {timeout: TimeConstants.SERVER_RESPONSE});
        let serverOneUrl = E2eServerInstances.fetchAllServersUrls()[0];
        let sent = await SecurityApi.request(secondServerConfig, 'POST', '/api/e2e/teams/fake-servers/send', {
            key: 'b',
            action: TeamsConst.SYNC.UPDATE,
            groupId: String(clanId),
            rawPayload: {
                serverUrl: serverOneUrl,
                players: {[member.playerId]: {serverUrl: serverOneUrl, membershipId, data: {player_id: member.playerId, name: member.playerName}}}
            }
        });
        expect(sent.answer, 'A late server-1 update for the disbanded clan is answered with no members').toEqual({isSuccess: true, players: {}});
        await owner.page.waitForTimeout(TeamSteps.SETTLE_MS);
        expect(await fetchSecondServerClansIds(), 'The late update loads no clan on server-2').not.toContain(String(clanId));
    }

    static run()
    {
        test.describe('Cross Server Clan Dropped Members', () => {
            test('a removed member whose remote entry an unanswered update dropped is never listed again by a late update', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerClanDroppedMembers.runDroppedMemberRemovalTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a late answer read after the removal never lists the dropped removed member again', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerClanDroppedMembers.runDroppedMemberLateAnswerTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a server that applied the members change never lists again the dropped member a late update lists', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerClanDroppedMembers.runMembersChangeOnThirdServerTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a removed dropped member that joins the clan again is listed with its new membership', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerClanDroppedMembers.runRejoinedDroppedMemberTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a member removed, joined again and removed again before a reload is never listed by a delayed update of either row', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerClanDroppedMembers.runRejoinedBeforeReloadTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a member joined again on server-1 and logged in on server-2 while server-2 refused the removal is never listed by its old row', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerClanDroppedMembers.runRejoinedOnSecondServerTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a clan disbanded while a member was dropped is never loaded again by a late update', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerClanDroppedMembers.runDisbandWithDroppedMemberTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
        });
    }

}

TestCrossServerClanDroppedMembers.run();
