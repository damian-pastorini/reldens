/**
 *
 * Reldens - Test Cross Server Clan Memberships
 *
 * Tests the clan memberships between servers (exclusive group, the second house on server-2 and the town on server-1),
 * each membership being the clan_members row id of the member, against the clan update server-2 sent before that
 * membership ended (the TeamsProbe fake server B sends it with the server-2 address and that row id): a member that
 * walked into the second house and is removed by the owner on server-1 (ISSUE #544), a member playing on server-1 that
 * leaves or that the owner removes (ISSUE #547), a member playing on server-1 removed by the owner playing on server-2
 * (the members change server-1 receives ends its online membership), and a member that left before the owner logged
 * out, so server-1 unloaded the clan and loads it again on the owner login (ISSUE #548): none of them is added back as
 * a member on server-1, nor listed in the owner clan panel; and a member that left on server-1 and joins again (a new
 * clan_members row) is listed on server-1 with that new membership once it plays on server-2. A members change the
 * fake server C sends while the server-1 clan members load is held (LiveObjectsOverrides holds the clanMembers
 * loadByWithRelations call until the test releases it, ISSUE #562): a player joining the clan on server-1 during that
 * load stays a member, online and with its clan panel, and a member the owner removes on server-1 during that load is
 * never listed again; a second members change of the same clan is queued (the lock queue counted) and never loads the
 * members while the first one waits, it applies after it; and a members load that fails (rejected once) refuses only its
 * own change, the change sent again right after it is applied; and the members change of an owner removal on server-1
 * that the fake server C refuses is sent again after TeamsConst.SYNC.MEMBERS_CHANGE_RETRY_MS, that resend throwing
 * (sendMembersChange rejected once after its first call) is caught and server-1 keeps running with the clan online.
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { CrossServerHouseAssignment } = require('./helpers/cross-server-house-assignment');
const { TeamSteps } = require('./helpers/team-steps');
const { ClanSteps } = require('./helpers/clan-steps');
const { Login } = require('./helpers/login');
const { TimeConstants } = require('./helpers/time-constants');
const { E2eServerInstances } = require('./helpers/e2e-server-instances');
const { SecurityApi } = require('./helpers/security-api');
const { Selectors } = require('./selectors');
const { TeamsConst } = require('../../lib/teams/constants');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestCrossServerClanMemberships
{

    static MEMBERS_LOAD_CALLS_PATH = '/api/e2e/live-objects/room-method-failures?callsKey=entity.clanMembers&methodKey=loadByWithRelations';
    static MEMBERS_QUEUE_CALLS_PATH = '/api/e2e/live-objects/room-method-failures?callsKey=clanCrossServerStateSync&methodKey=queue';
    static MEMBERS_SEND_CALLS_PATH = '/api/e2e/live-objects/room-method-failures?callsKey=clanCrossServerStateSync&methodKey=sendMembersChange';

    static async enterClan(context, isMemberMoving)
    {
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let {clanId, players} = await ClanSteps.enterWithClan(context, 2, 1);
        let [owner, member] = players;
        if(isMemberMoving){
            await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE, member);
            await expect(owner.page.locator('.clan-player-'+member.playerId), 'The owner lists the member playing on server-2')
                .toHaveCount(1, {timeout: TimeConstants.SERVER_RESPONSE});
        }
        let membershipId = [...await ClanSteps.fetchStoredMemberships(context.gameConfig, member.playerId)].shift().id;
        await TeamSteps.setupFakeServers(context, 'clans', clanId);
        return {clanId, senderUrl: secondServerConfig.serverBaseUrl, owner, member, membershipId};
    }

    static async expectStaleUpdateKeepsOut(gameConfig, ended, message)
    {
        let {clanId, senderUrl, owner, member, membershipId} = ended;
        await TeamSteps.sendStaleUpdate(gameConfig, clanId, senderUrl, member, membershipId);
        await owner.page.waitForTimeout(TeamSteps.SETTLE_MS);
        expect(
            (await TeamSteps.fetchFakeServersState(gameConfig, clanId, 'clans')).team.remotePlayersIds,
            message
        ).not.toContain(member.playerId);
        await expect(owner.page.locator('.clan-player-'+member.playerId), message+': not listed').toHaveCount(0);
    }

    static async runRemovedRemoteMemberTest(context)
    {
        let {gameConfig} = context;
        let ended = await TestCrossServerClanMemberships.enterClan(context, true);
        await ClanSteps.leave(ended.owner, ended.clanId, ended.member.playerId);
        await ClanSteps.expectMembers(gameConfig, ended.clanId, [ended.owner.playerId], 'The owner removes the member playing on server-2');
        await TestCrossServerClanMemberships.expectStaleUpdateKeepsOut(
            gameConfig,
            ended,
            'The stale update of server-2 never adds the removed member back to the clan'
        );
    }

    static async runEndedLocalMembershipTest(context, isRemovedByOwner)
    {
        let {gameConfig} = context;
        let ended = await TestCrossServerClanMemberships.enterClan(context, false);
        let {clanId, owner, member} = ended;
        await ClanSteps.leave(isRemovedByOwner ? owner : member, clanId, isRemovedByOwner ? member.playerId : false);
        await ClanSteps.expectMembers(gameConfig, clanId, [owner.playerId], 'The membership of the member playing on server-1 ends');
        await TestCrossServerClanMemberships.expectStaleUpdateKeepsOut(
            gameConfig,
            ended,
            'An older server-2 clan update never adds back the member whose membership ended on server-1'
        );
    }

    static async runMembersChangeRemovalTest(context)
    {
        let {gameConfig} = context;
        let ended = await TestCrossServerClanMemberships.enterClan(context, false);
        let {clanId, owner, member} = ended;
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE, owner);
        let secondServerConfig = E2eServerInstances.forServer(gameConfig, CrossServerHouseAssignment.SECOND_SERVER);
        await ClanSteps.expectMembers(secondServerConfig, clanId, TeamSteps.sortedIds([owner, member]), 'Server-2 loads the clan of the owner');
        await ClanSteps.leave(owner, clanId, member.playerId);
        await ClanSteps.expectMembers(gameConfig, clanId, [owner.playerId], 'Server-1 applies the removal the owner made on server-2');
        await expect(member.page.locator(Selectors.clans.container), 'The removed member closes its clan panel on server-1')
            .toHaveCount(0, {timeout: TimeConstants.SERVER_RESPONSE});
        await TestCrossServerClanMemberships.expectStaleUpdateKeepsOut(
            gameConfig,
            ended,
            'An older server-2 clan update never adds back the member playing on server-1 that a members change removed'
        );
    }

    static async runRejoinedMemberTest(context)
    {
        let {gameConfig} = context;
        let {clanId, owner, member, membershipId} = await TestCrossServerClanMemberships.enterClan(context, false);
        await ClanSteps.leave(member, clanId);
        await ClanSteps.expectMembers(gameConfig, clanId, [owner.playerId], 'The member leaves the clan on server-1');
        await ClanSteps.join(gameConfig, owner, member, clanId, [owner.playerId, member.playerId]);
        expect(
            [...await ClanSteps.fetchStoredMemberships(gameConfig, member.playerId)].shift().id,
            'The member joins the clan again with a new clan_members row'
        ).not.toBe(membershipId);
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE, member);
        await expect(owner.page.locator('.clan-player-'+member.playerId), 'The owner lists the new membership playing on server-2')
            .toHaveCount(1, {timeout: TimeConstants.SERVER_RESPONSE});
        expect(
            (await TeamSteps.fetchFakeServersState(gameConfig, clanId, 'clans')).team.remotePlayersIds,
            'Server-1 holds the member playing on server-2 with its new membership'
        ).toContain(member.playerId);
    }

    static async runReloadedClanTest(context)
    {
        let {gameConfig, longRun} = context;
        let ended = await TestCrossServerClanMemberships.enterClan(context, false);
        let {clanId, owner, member} = ended;
        await ClanSteps.leave(member, clanId);
        await ClanSteps.expectMembers(gameConfig, clanId, [owner.playerId], 'The member leaves the clan on server-1');
        await owner.page.reload();
        await expect.poll(async () => Object.keys(await ClanSteps.fetchClans(gameConfig)), {
            message: 'Server-1 unloads the clan with no member online',
            timeout: TimeConstants.SERVER_RESPONSE
        }).not.toContain(String(clanId));
        await Login.loginRootPlayer(owner.page, gameConfig, longRun);
        await ClanSteps.expectMembers(gameConfig, clanId, [owner.playerId], 'The owner login loads the clan again on server-1');
        await TestCrossServerClanMemberships.expectStaleUpdateKeepsOut(
            gameConfig,
            ended,
            'An older server-2 clan update never adds back a member that left before server-1 unloaded the clan'
        );
    }

    static async enterClanWithHeldMembersLoad(context, membersCount)
    {
        let {gameConfig, e2eGroup} = context;
        await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let {clanId, players} = await ClanSteps.enterWithClan(context, 3, membersCount);
        await TeamSteps.setupFakeServers(context, 'clans', clanId);
        let held = await SecurityApi.request(gameConfig, 'POST', '/api/e2e/live-objects/entity-method-override', {
            group: e2eGroup,
            entityKey: 'clanMembers',
            methodKey: 'loadByWithRelations',
            holdsCount: 1
        });
        expect(held.methodKey, 'The clan members load of server-1 is held: '+held.error).toBe('loadByWithRelations');
        let membersChange = TestCrossServerClanMemberships.sendMembersChange(gameConfig, clanId);
        await expect.poll(
            async () => (await SecurityApi.request(gameConfig, 'GET', TestCrossServerClanMemberships.MEMBERS_LOAD_CALLS_PATH)).held,
            {message: 'The members change received from the fake server C waits on its held members load', timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(1);
        return {clanId, players, membersChange};
    }

    static sendMembersChange(gameConfig, clanId)
    {
        return SecurityApi.request(gameConfig, 'POST', '/api/e2e/teams/fake-servers/send', {
            key: 'c',
            action: TeamsConst.SYNC.MEMBERS,
            groupId: String(clanId),
            rawPayload: {isDisbanded: false}
        });
    }

    static async runMembersChangesInOrderTest(context)
    {
        let {gameConfig, e2eGroup} = context;
        let {clanId, players, membersChange} = await TestCrossServerClanMemberships.enterClanWithHeldMembersLoad(context, 1);
        let counted = await SecurityApi.request(gameConfig, 'POST', '/api/e2e/teams/sync-method-failure', {
            group: e2eGroup,
            kind: 'clans',
            targetKeys: ['membersChangesLock'],
            methodKey: 'queue',
            failuresCount: 0
        });
        expect(counted.methodKey, 'The clan members changes queue is counted: '+counted.error).toBe('queue');
        let secondChange = TestCrossServerClanMemberships.sendMembersChange(gameConfig, clanId);
        await expect.poll(
            async () => (await SecurityApi.request(gameConfig, 'GET', TestCrossServerClanMemberships.MEMBERS_QUEUE_CALLS_PATH)).called,
            {message: 'The second members change of the clan is queued', timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(1);
        let fetchLoadsCount = async () => (await SecurityApi.request(gameConfig, 'GET', TestCrossServerClanMemberships.MEMBERS_LOAD_CALLS_PATH)).called;
        expect(await fetchLoadsCount(), 'The second change waits for the first, its members load never starts in parallel').toBe(1);
        await TestCrossServerClanMemberships.releaseMembersLoad(gameConfig, membersChange);
        expect((await secondChange).answer, 'The second change is applied after the first').toEqual({isSuccess: true});
        expect(await fetchLoadsCount(), 'The second change loads the members once the first ended').toBe(2);
        await ClanSteps.expectMembers(gameConfig, clanId, TeamSteps.sortedIds(players.slice(0, 2)), 'The clan keeps its members');
    }

    static async runFailedResendTest(context)
    {
        let {gameConfig, e2eGroup} = context;
        await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let {clanId, players} = await ClanSteps.enterWithClan(context, 3, 2);
        let [owner, member, removed] = players;
        await TeamSteps.setupFakeServers(context, 'clans', clanId);
        await TeamSteps.setFakeServerMode(gameConfig, 'c', 'fail');
        let failing = await SecurityApi.request(gameConfig, 'POST', '/api/e2e/teams/sync-method-failure', {
            group: e2eGroup,
            kind: 'clans',
            methodKey: 'sendMembersChange',
            passesCount: 1,
            failuresCount: 1,
            rejects: true
        });
        expect(failing.methodKey, 'The resend of the clan members change throws: '+failing.error).toBe('sendMembersChange');
        await ClanSteps.leave(owner, clanId, removed.playerId);
        await expect.poll(
            async () => (await SecurityApi.request(gameConfig, 'GET', TestCrossServerClanMemberships.MEMBERS_SEND_CALLS_PATH)).done,
            {message: 'The members change the fake server C refused is sent again and that resend throws', timeout: TeamsConst.SYNC.MEMBERS_CHANGE_RETRY_MS + TimeConstants.SERVER_RESPONSE}
        ).toBe(1);
        await TeamSteps.setFakeServerMode(gameConfig, 'c', 'answer');
        await ClanSteps.expectMembers(gameConfig, clanId, TeamSteps.sortedIds([owner, member]), 'Server-1 keeps running after the failed resend');
        await ClanSteps.expectConnected(gameConfig, clanId, [owner, member], 'The clan members stay online on server-1');
    }

    static async runFailedMembersLoadTest(context)
    {
        let {gameConfig, e2eGroup} = context;
        await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let {clanId, players} = await ClanSteps.enterWithClan(context, 2, 1);
        await TeamSteps.setupFakeServers(context, 'clans', clanId);
        let failing = await SecurityApi.request(gameConfig, 'POST', '/api/e2e/live-objects/entity-method-override', {
            group: e2eGroup,
            entityKey: 'clanMembers',
            methodKey: 'loadByWithRelations',
            failuresCount: 1,
            rejects: true
        });
        expect(failing.methodKey, 'The next clan members load of server-1 fails: '+failing.error).toBe('loadByWithRelations');
        let failedChange = TestCrossServerClanMemberships.sendMembersChange(gameConfig, clanId);
        let resentChange = TestCrossServerClanMemberships.sendMembersChange(gameConfig, clanId);
        expect(
            [(await failedChange).answer, (await resentChange).answer],
            'A failed members load refuses only its own change, the change sent again after it is applied'
        ).toEqual([false, {isSuccess: true}]);
        await ClanSteps.expectMembers(gameConfig, clanId, TeamSteps.sortedIds(players), 'The clan keeps its members');
    }

    static async releaseMembersLoad(gameConfig, membersChange)
    {
        let released = await SecurityApi.request(gameConfig, 'POST', '/api/e2e/live-objects/held-calls-release');
        expect(released.released, 'The held members load is released').toBe(1);
        expect((await membersChange).answer, 'The members change is applied after the local change').toEqual({isSuccess: true});
    }

    static async runMembersChangeDuringJoinTest(context)
    {
        let {gameConfig} = context;
        let {clanId, players, membersChange} = await TestCrossServerClanMemberships.enterClanWithHeldMembersLoad(context, 1);
        let [owner, member, joiner] = players;
        let joinedIds = TeamSteps.sortedIds([owner, member, joiner]);
        await ClanSteps.join(gameConfig, owner, joiner, clanId, joinedIds);
        await TestCrossServerClanMemberships.releaseMembersLoad(gameConfig, membersChange);
        await ClanSteps.expectMembers(gameConfig, clanId, joinedIds, 'The members change loaded before the join keeps the joined member');
        await ClanSteps.expectConnected(gameConfig, clanId, [owner, member, joiner], 'The joined member stays online in the clan');
        await expect(joiner.page.locator(Selectors.clans.container), 'The joined member keeps its clan panel, no clan removed message')
            .toHaveCount(1, {timeout: TimeConstants.SERVER_RESPONSE});
    }

    static async runMembersChangeDuringRemovalTest(context)
    {
        let {gameConfig} = context;
        let {clanId, players, membersChange} = await TestCrossServerClanMemberships.enterClanWithHeldMembersLoad(context, 2);
        let [owner, member, removed] = players;
        await ClanSteps.leave(owner, clanId, removed.playerId);
        await ClanSteps.expectMembers(gameConfig, clanId, TeamSteps.sortedIds([owner, member]), 'The owner removes the member on server-1');
        await TestCrossServerClanMemberships.releaseMembersLoad(gameConfig, membersChange);
        await ClanSteps.expectMembers(
            gameConfig,
            clanId,
            TeamSteps.sortedIds([owner, member]),
            'The members change loaded before the removal never lists the removed member again'
        );
        await expect(owner.page.locator('.clan-player-'+removed.playerId), 'The owner panel never lists the removed member again')
            .toHaveCount(0, {timeout: TimeConstants.SERVER_RESPONSE});
    }

    static run()
    {
        test.describe('Cross Server Clan Memberships', () => {
            test('a members change whose load started before a clan join on server-1 keeps the joined member online', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerClanMemberships.runMembersChangeDuringJoinTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a members change whose load started before a clan removal on server-1 never lists the removed member again', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerClanMemberships.runMembersChangeDuringRemovalTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('two members changes of the same clan are applied one after the other', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerClanMemberships.runMembersChangesInOrderTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a members change resend that throws on its retry is caught and server-1 keeps running', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerClanMemberships.runFailedResendTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a failed members load refuses only its own change and the change sent again is applied', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerClanMemberships.runFailedMembersLoadTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a clan update server-2 sent before the removal of its member never adds that member back', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerClanMemberships.runRemovedRemoteMemberTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a clan member playing on server-1 that leaves is never added back by an older server-2 clan update', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerClanMemberships.runEndedLocalMembershipTest({page, secondPage, gameConfig, e2eGroup, longRun}, false);
            });
            test('a clan member playing on server-1 that the owner removes is never added back by an older server-2 clan update', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerClanMemberships.runEndedLocalMembershipTest({page, secondPage, gameConfig, e2eGroup, longRun}, true);
            });
            test('a clan member that left before server-1 unloaded the clan is never added back once a login loads the clan again', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerClanMemberships.runReloadedClanTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a clan member playing on server-1 removed by a members change from server-2 is never added back by an older server-2 clan update', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerClanMemberships.runMembersChangeRemovalTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a clan member that left on server-1 and joins again is listed with its new membership once it plays on server-2', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerClanMemberships.runRejoinedMemberTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
        });
    }

}

TestCrossServerClanMemberships.run();
