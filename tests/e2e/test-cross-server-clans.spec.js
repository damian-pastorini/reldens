/**
 *
 * Reldens - Test Cross Server Clans
 *
 * Tests the clans of players moving to a room of another server (exclusive group, the second house on server-2 and the
 * town on server-1 set by CrossServerHouseAssignment, the clan created in the town on server-1 with ClanSteps): a member
 * that crosses into the second house is dropped from the server-1 connected list and its panel on server-2 shows the
 * owner online; the life of that member lowered on server-2 is shown in the clan panel of the owner on server-1; a
 * member that leaves the clan on server-2 loses its stored membership and the owner on server-1 stops
 * listing it; a member logging in again on server-1 after that leave gets the stored members (the owner, not the member
 * that left); an owner that disbands the clan on server-2 sends the member on server-1 back to the create form with the
 * clan modifier reverted; a clan update to several other servers (TeamsProbe fake servers B and C on the clans sync
 * route, each with one remote member put in the clan of two players in the town) whose first server fails still
 * reaches the next one, drops only the member of the failed server and its next answer adds it again; a clan disbanded
 * while its update waits for the held answer of C sends its members change to B, that failed, and to C, and the late
 * answer of C does not bring the clan back; a clan invite sent on server-1 with the player id of a player that moved to
 * server-2 is rejected (no pending invite); two clan updates in flight at once keep the newer member data of C when the
 * first answer arrives after the second one; and a player dropped by the members change C sends while the clan update
 * waits for C stays out once the late answer of C arrives.
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { CrossServerHouseAssignment } = require('./helpers/cross-server-house-assignment');
const { ClanSteps } = require('./helpers/clan-steps');
const { TeamSteps } = require('./helpers/team-steps');
const { Login } = require('./helpers/login');
const { TimeConstants } = require('./helpers/time-constants');
const { GameplayE2eStateApi } = require('./helpers/gameplay-e2e-state-api');
const { RoomObjectsApi } = require('./helpers/room-objects-api');
const { Selectors } = require('./selectors');
const { TeamsConst } = require('../../lib/teams/constants');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestCrossServerClans
{

    static CONNECTED_LINE = 'clan-player-';
    static MEMBER_LINE = 'clan-member-';
    static LIFE_PROPERTY_KEY = 'hp';

    static async enterAndMove(context, membersCount, moverIndex, playersCount = 2)
    {
        context.secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let entered = await ClanSteps.enterWithClan(context, playersCount, membersCount);
        let mover = entered.players[moverIndex];
        await CrossServerHouseAssignment.walkFromTown(
            Object.assign({}, context, {
                page: mover.page,
                gameConfig: Object.assign({}, context.gameConfig, {e2ePlayerName: mover.playerName})
            }),
            CrossServerHouseAssignment.SECOND_HOUSE
        );
        return {clanId: entered.clanId, players: entered.players, mover, stayer: entered.players[1 - moverIndex]};
    }

    static async leaveOnSecondServer(context, mover, clanId)
    {
        await ClanSteps.leave(mover, clanId);
        await expect.poll(
            async () => (await ClanSteps.fetchStoredMemberships(context.gameConfig, mover.playerId)).length,
            {message: 'The membership of the member that left on server-2 is deleted', timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(0);
    }

    static async expectPanelLines(panelPage, lineClass, player, linesCount, message)
    {
        await expect(panelPage.locator('.'+lineClass+player.playerId), message).toHaveCount(
            linesCount,
            {timeout: TimeConstants.SERVER_RESPONSE}
        );
    }

    static async runMemberMovesTest(context)
    {
        let {clanId, mover, stayer} = await TestCrossServerClans.enterAndMove(context, 1, 1);
        await ClanSteps.expectConnected(context.gameConfig, clanId, [stayer], 'Server-1 drops the member that moved');
        await TestCrossServerClans.expectPanelLines(
            mover.page,
            TestCrossServerClans.CONNECTED_LINE,
            stayer,
            1,
            'The panel of the member on server-2 shows the owner online'
        );
    }

    static async runLifeChangeTest(context)
    {
        let {mover, stayer} = await TestCrossServerClans.enterAndMove(context, 1, 1);
        let moved = await GameplayE2eStateApi.fetchPlayer(
            context.secondServerConfig,
            CrossServerHouseAssignment.SECOND_HOUSE,
            mover.playerName
        );
        let lowered = await RoomObjectsApi.setPlayerAffectedProperty(
            context.secondServerConfig,
            CrossServerHouseAssignment.SECOND_HOUSE,
            mover.playerName,
            moved.life - 1
        );
        expect(lowered.value, 'The life of the member on server-2 is lowered').toBe(moved.life - 1);
        await expect(
            stayer.page.locator(Selectors.clans.playerProperty(mover.playerId, TestCrossServerClans.LIFE_PROPERTY_KEY)),
            'The clan panel of the owner on server-1 shows the life changed on server-2'
        ).toHaveText(String(moved.life - 1), {timeout: TimeConstants.SERVER_RESPONSE});
    }

    static async runMemberLeavesTest(context)
    {
        let {clanId, mover, stayer} = await TestCrossServerClans.enterAndMove(context, 1, 1);
        await TestCrossServerClans.leaveOnSecondServer(context, mover, clanId);
        await TestCrossServerClans.expectPanelLines(
            stayer.page,
            TestCrossServerClans.MEMBER_LINE,
            mover,
            0,
            'The owner on server-1 stops listing the member that left on server-2'
        );
    }

    static async runLoginAfterChangeTest(context)
    {
        let {clanId, players, mover} = await TestCrossServerClans.enterAndMove(context, 2, 1, 3);
        let [owner, , member] = players;
        await TestCrossServerClans.leaveOnSecondServer(context, mover, clanId);
        await member.page.reload();
        await Login.loginRootPlayer(member.page, context.gameConfig, context.longRun, '3');
        await TestCrossServerClans.expectPanelLines(
            member.page,
            TestCrossServerClans.MEMBER_LINE,
            owner,
            1,
            'The member logged in again on server-1 lists the owner'
        );
        await TestCrossServerClans.expectPanelLines(
            member.page,
            TestCrossServerClans.MEMBER_LINE,
            mover,
            0,
            'The member logged in again on server-1 does not list the member that left on server-2'
        );
    }

    static async runRejectedMoveKeepsClanTest(context)
    {
        let {gameConfig} = context;
        await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let {clanId, players} = await ClanSteps.enterWithClan(context, 2, 1);
        await CrossServerHouseAssignment.rejectMoveAsUnreachable(gameConfig, players[1].page);
        await ClanSteps.expectConnected(gameConfig, clanId, players, 'The rejected move keeps the member connected to its clan');
        await ClanSteps.expectStat(gameConfig, players[1], Login.TOWN_ROOM_NAME, true, 'The rejected move keeps the clan modifier');
    }

    static async runOwnerRemovesRemoteMemberTest(context)
    {
        let {clanId, mover, stayer} = await TestCrossServerClans.enterAndMove(context, 1, 1);
        await TestCrossServerClans.expectPanelLines(stayer.page, TestCrossServerClans.CONNECTED_LINE, mover, 1, 'The owner lists the member on server-2 online');
        await ClanSteps.leave(stayer, clanId, mover.playerId);
        await TestCrossServerClans.expectPanelLines(
            stayer.page,
            TestCrossServerClans.CONNECTED_LINE,
            mover,
            0,
            'The owner on server-1 stops listing online the member it removed while it plays on server-2'
        );
    }

    static async runOwnerDisbandsTest(context)
    {
        let {clanId, mover, stayer} = await TestCrossServerClans.enterAndMove(context, 1, 0);
        await ClanSteps.leave(mover, clanId);
        await ClanSteps.expectOutOfClan(
            context.gameConfig,
            stayer,
            Login.TOWN_ROOM_NAME,
            TeamsConst.CHAT.MESSAGE.DISBANDED,
            mover.playerName
        );
    }

    static async enterClanWithFakeServers(context)
    {
        let {players, clanId} = await ClanSteps.enterWithClan(context, 2, 1);
        await TeamSteps.setupFakeServers(context, 'clans', clanId);
        let owner = players[0];
        owner.life = (await GameplayE2eStateApi.fetchPlayer(context.gameConfig, Login.TOWN_ROOM_NAME, owner.playerName)).life;
        return {owner, clanId};
    }

    static async runFailedServerClanUpdateTest(context)
    {
        let gameConfig = context.gameConfig;
        let {owner, clanId} = await TestCrossServerClans.enterClanWithFakeServers(context);
        let [bMember, cMember] = TeamSteps.FAKE_MEMBERS;
        await TeamSteps.setFakeServerMode(gameConfig, 'b', 'fail');
        await TeamSteps.lowerTownLife(gameConfig, owner, owner.life - 1);
        await expect.poll(async () => {
            let {servers, team: fakeClan} = await TeamSteps.fetchFakeServersState(gameConfig, clanId);
            return [servers.c.requests.map(request => request.action), fakeClan.remotePlayersIds];
        }, {
            message: 'The clan update the first server fails reaches the next one, only the member of the failed one is dropped',
            timeout: TimeConstants.SERVER_RESPONSE
        }).toEqual([[TeamsConst.SYNC.UPDATE], [cMember.playerId]]);
        await TeamSteps.setFakeServerMode(gameConfig, 'b', 'answer');
        await TeamSteps.lowerTownLife(gameConfig, owner, owner.life - 2);
        await expect.poll(
            async () => [...(await TeamSteps.fetchFakeServersState(gameConfig, clanId)).team.remotePlayersIds].sort(
                (idA, idB) => idA - idB
            ),
            {message: 'The next clan update answered by B adds its member again', timeout: TimeConstants.SERVER_RESPONSE}
        ).toEqual([bMember.playerId, cMember.playerId]);
    }

    static async runDisbandWhileClanUpdateWaitsTest(context)
    {
        let gameConfig = context.gameConfig;
        let {owner, clanId} = await TestCrossServerClans.enterClanWithFakeServers(context);
        await TeamSteps.setFakeServerMode(gameConfig, 'b', 'fail');
        await TeamSteps.setFakeServerMode(gameConfig, 'c', 'hold');
        await TeamSteps.lowerTownLife(gameConfig, owner, owner.life - 1);
        await TeamSteps.expectHeldAnswers(gameConfig, clanId, 'c', 1, 'The clan update waits for the held answer of C after B failed it');
        await ClanSteps.leave(owner, clanId);
        await expect.poll(async () => {
            let {servers, team: fakeClan} = await TeamSteps.fetchFakeServersState(gameConfig, clanId);
            return [fakeClan, servers.b.requests.map(request => request.action), servers.c.requests.map(request => request.action)];
        }, {
            message: 'The owner disband removes the clan and its members change reaches B, that failed, and C, that holds the update',
            timeout: TimeConstants.SERVER_RESPONSE
        }).toEqual([false, [TeamsConst.SYNC.UPDATE, TeamsConst.SYNC.MEMBERS], [TeamsConst.SYNC.UPDATE, TeamsConst.SYNC.MEMBERS]]);
        await TeamSteps.releaseFakeServer(gameConfig, 'c');
        await owner.page.waitForTimeout(CrossServerHouseAssignment.QUIET_MS);
        expect(
            [
                (await TeamSteps.fetchFakeServersState(gameConfig, clanId)).team,
                Object.keys(await ClanSteps.fetchClans(gameConfig)).includes(String(clanId))
            ],
            'The late update answer of C does not bring the removed clan back'
        ).toEqual([false, false]);
    }

    static async runOverlappingClanUpdatesTest(context)
    {
        let {owner, clanId} = await TestCrossServerClans.enterClanWithFakeServers(context);
        await TeamSteps.expectNewerAnswerKept(context.gameConfig, owner, owner.life, clanId);
    }

    static async runMembersChangeWhileClanUpdateWaitsTest(context)
    {
        let gameConfig = context.gameConfig;
        let {owner, clanId} = await TestCrossServerClans.enterClanWithFakeServers(context);
        await TeamSteps.setFakeServerMode(gameConfig, 'c', 'hold');
        await TeamSteps.lowerTownLife(gameConfig, owner, owner.life - 1);
        await TeamSteps.expectHeldAnswers(gameConfig, clanId, 'c', 1, 'The clan update waits for the held answer of C');
        await TeamSteps.sendAsFakeServer(gameConfig, 'c', TeamsConst.SYNC.MEMBERS, clanId);
        await expect.poll(
            async () => (await TeamSteps.fetchFakeServersState(gameConfig, clanId)).team.remotePlayersIds,
            {message: 'The members change C sends drops the remote players that are not stored clan members', timeout: TimeConstants.SERVER_RESPONSE}
        ).toEqual([]);
        await TeamSteps.releaseFakeServer(gameConfig, 'c');
        await TeamSteps.setFakeServerMode(gameConfig, 'c', 'answer');
        await owner.page.waitForTimeout(TeamSteps.SETTLE_MS);
        expect(
            (await TeamSteps.fetchFakeServersState(gameConfig, clanId)).team.remotePlayersIds,
            'The late clan update answer of C does not bring back a player the members change removed'
        ).toEqual([]);
    }

    static async runForgedInviteTest(context)
    {
        let {clanId, mover, stayer} = await TestCrossServerClans.enterAndMove(context, 0, 1);
        await ClanSteps.invite(stayer, mover);
        await stayer.page.waitForTimeout(CrossServerHouseAssignment.QUIET_MS);
        expect(
            (await ClanSteps.fetchClans(context.gameConfig))[clanId]?.pendingInvites || [],
            'Server-1 records no clan invite for a player that moved to server-2'
        ).not.toContain(mover.playerId);
    }

    static run()
    {
        test.describe('Cross Server Clans', () => {
            test('a clan member crossing into a server-2 room leaves the server-1 connected list and sees the owner online', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerClans.runMemberMovesTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a life change of a clan member on server-2 is shown in the clan panel of the owner on server-1', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerClans.runLifeChangeTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a clan member leaving the clan on server-2 loses the membership and the owner on server-1 stops listing it', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerClans.runMemberLeavesTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a clan member logging in on server-1 after a leave on server-2 gets the stored members', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerClans.runLoginAfterChangeTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a clan member move rejected by an unreachable server-2 keeps it connected with its clan modifier', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerClans.runRejectedMoveKeepsClanTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a clan owner on server-1 removing a member that plays on server-2 stops listing it online', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerClans.runOwnerRemovesRemoteMemberTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a clan disbanded by its owner on server-2 sends the member on server-1 back to the create form', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerClans.runOwnerDisbandsTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a clan update whose first other server fails still reaches the next one and the failed server members come back on its next answer', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerClans.runFailedServerClanUpdateTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a clan disbanded while its update waits for one server reaches every server and the late answer changes nothing', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerClans.runDisbandWhileClanUpdateWaitsTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a clan invite on server-1 for a player that moved to server-2 is rejected', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerClans.runForgedInviteTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('the late answer of an older clan update never replaces the newer member data of a later update', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerClans.runOverlappingClanUpdatesTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a player removed by a members change while the clan update waits stays out after that server answers', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerClans.runMembersChangeWhileClanUpdateWaitsTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
        });
    }

}

TestCrossServerClans.run();
