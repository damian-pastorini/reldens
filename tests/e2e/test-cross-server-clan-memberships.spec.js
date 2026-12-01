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
 * clan_members row) is listed on server-1 with that new membership once it plays on server-2.
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { CrossServerHouseAssignment } = require('./helpers/cross-server-house-assignment');
const { TeamSteps } = require('./helpers/team-steps');
const { ClanSteps } = require('./helpers/clan-steps');
const { Login } = require('./helpers/login');
const { TimeConstants } = require('./helpers/time-constants');
const { E2eServerInstances } = require('./helpers/e2e-server-instances');
const { Selectors } = require('./selectors');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestCrossServerClanMemberships
{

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

    static run()
    {
        test.describe('Cross Server Clan Memberships', () => {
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
