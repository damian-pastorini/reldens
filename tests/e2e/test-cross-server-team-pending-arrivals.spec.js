/**
 *
 * Reldens - Test Cross Server Team Pending Arrivals
 *
 * Tests the pending team arrivals of server-2 (exclusive group, the second house on server-2 and the town on server-1,
 * a team of three formed on server-1: its owner stays in the town, the first and the second members go to server-2).
 * The second member arrival is sent to server-2 by the real team move of server-1 (TeamsProbe move-member) while its
 * client still plays the town, so server-2 holds it pending until that member walks into the second house. The
 * first member arrival pending on server-2 too ends without dropping the team copy the second one waits for:
 * - its scene join rejected as busy (server-2 overloaded): server-2 keeps the copy, server-1 drops the first member,
 *   and the second member walking in joins the team there with no team left message (ISSUE #540);
 * - never joined (its arrival sent the same way, the ARRIVAL_TIMEOUT_MS timer fired by TeamArrivalTimerProbe): the same
 *   (ISSUE #540);
 * - joined and then walking back to the town, the last local member of the server-2 copy moving away: server-2 keeps
 *   the copy and the second member walking in joins it (ISSUE #540).
 * A team of two whose member arrival to server-2 (sent the same way, its record captured by TeamArrivalTimerProbe) is
 * claimed by its scene join there: the timer of that arrival fired afterwards drops nothing, and fired after the member
 * walked back to server-1 and a newer arrival of it to the same team was sent, it keeps that newer record, server-1 gets
 * no leave and the member walking in joins its team (ISSUE #541).
 * And a member server-2 listed as playing on server-1 (the first member moved there first) whose own arrival server-2
 * rejects as busy, or that never joins there (its timer fired), is dropped from the server-2 team copy and from the
 * team box of the member playing there, like on server-1 that applies its leave (ISSUE #542, found while covering
 * ISSUE #540).
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { CrossServerHouseAssignment } = require('./helpers/cross-server-house-assignment');
const { E2eServerInstances } = require('./helpers/e2e-server-instances');
const { TeamSteps } = require('./helpers/team-steps');
const { LoginServerApi } = require('./helpers/login-server-api');
const { RoomObjectsApi } = require('./helpers/room-objects-api');
const { SecurityApi } = require('./helpers/security-api');
const { Navigation } = require('./helpers/navigation');
const { Login } = require('./helpers/login');
const { TimeConstants } = require('./helpers/time-constants');
const { Selectors } = require('./selectors');
const { TeamsConst } = require('../../lib/teams/constants');
const GameTranslations = require('../../lib/game/client/snippets/en_US');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestCrossServerTeamPendingArrivals
{

    static async enterTeam(context, playersCount = 3)
    {
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let players = await TeamSteps.enterPlayers(context, playersCount);
        let owner = players.pop();
        await TeamSteps.formTeam(context.gameConfig, owner, players);
        return {
            secondServerConfig,
            secondServerUrl: E2eServerInstances.forServer(context.gameConfig, CrossServerHouseAssignment.SECOND_SERVER).serverBaseUrl,
            first: players[0],
            second: players[1],
            owner
        };
    }

    static async captureArrival(team, player)
    {
        let captured = await SecurityApi.request(
            team.secondServerConfig,
            'POST',
            '/api/e2e/teams/arrival-timer/capture',
            {playerId: player.playerId}
        );
        expect(captured.captured, 'Server-2 holds the pending arrival of '+player.playerName+': '+captured.error).toBe(true);
    }

    static async walkBackToTown(context, team)
    {
        await Login.moveThroughChangePoint(
            context.page,
            team.secondServerConfig,
            CrossServerHouseAssignment.SECOND_HOUSE,
            Login.TOWN_ROOM_NAME,
            team.first.playerName
        );
        await Navigation.waitForRoom(context.page, Login.TOWN_ROOM_NAME, TimeConstants.ROOM_TRANSITION);
    }

    static async expectFirstDroppedAndSecondJoins(context, team, droppedReason)
    {
        await TeamSteps.expectTeams(
            context.gameConfig,
            [[team.owner.playerId, TeamSteps.sortedIds([team.owner, team.second])]],
            'Server-1 drops the first member '+droppedReason
        );
        expect(
            Boolean((await TeamSteps.fetchState(team.secondServerConfig)).teams?.[team.owner.playerId]),
            'Server-2 keeps the team copy the second member arrival still waits for'
        ).toBe(true);
        await TestCrossServerTeamPendingArrivals.expectSecondJoins(
            context,
            team,
            [team.owner, team.second],
            'The second member joins the team on server-2 after server-2 dropped the first member '+droppedReason
        );
    }

    static async expectSecondJoins(context, team, expectedPlayers, message)
    {
        let {second, owner} = team;
        await CrossServerHouseAssignment.walkFromTown(
            Object.assign({}, context, {
                page: second.page,
                gameConfig: Object.assign({}, context.gameConfig, {e2ePlayerName: second.playerName})
            }),
            CrossServerHouseAssignment.SECOND_HOUSE
        );
        await TeamSteps.expectTeams(team.secondServerConfig, [[owner.playerId, TeamSteps.sortedIds(expectedPlayers)]], message);
        await TeamSteps.expectMemberBox(second, owner);
        await second.page.waitForTimeout(CrossServerHouseAssignment.QUIET_MS);
        expect(
            await second.page.locator('#box-'+TeamsConst.KEY+owner.playerId).count(),
            'The second member is never sent the team left message, its team box stays'
        ).toBe(1);
    }

    static async runRejectedFirstArrivalTest(context)
    {
        let {page, gameConfig} = context;
        let team = await TestCrossServerTeamPendingArrivals.enterTeam(context);
        await TeamSteps.moveToServer(gameConfig, {serverUrl: team.secondServerUrl}, team.owner.playerId, team.second);
        await LoginServerApi.setServerOverloaded(team.secondServerConfig, true);
        await RoomObjectsApi.placePlayerOnChangePoint(page, gameConfig, Login.TOWN_ROOM_NAME, CrossServerHouseAssignment.SECOND_HOUSE);
        await expect(page.locator(Selectors.reloadModal.message), 'Server-2 rejects the first member arrival as busy').toHaveText(
            GameTranslations.game.errors.roomServerBusy,
            {timeout: TimeConstants.ROOM_TRANSITION}
        );
        await LoginServerApi.setServerOverloaded(team.secondServerConfig, false);
        await TestCrossServerTeamPendingArrivals.expectFirstDroppedAndSecondJoins(context, team, 'rejected as busy');
    }

    static async runUnclaimedFirstArrivalTest(context)
    {
        let {gameConfig} = context;
        let team = await TestCrossServerTeamPendingArrivals.enterTeam(context);
        for(let player of [team.first, team.second]){
            await TeamSteps.moveToServer(gameConfig, {serverUrl: team.secondServerUrl}, team.owner.playerId, player);
        }
        await TestCrossServerTeamPendingArrivals.captureArrival(team, team.first);
        expect(
            await SecurityApi.request(team.secondServerConfig, 'POST', '/api/e2e/teams/arrival-timer/fire', {playerId: team.first.playerId}),
            'The arrival timer of the first member, never joined, drops its record'
        ).toEqual({fired: true, dropped: true});
        await TestCrossServerTeamPendingArrivals.expectFirstDroppedAndSecondJoins(context, team, 'that never joined server-2');
    }

    static async runLastLocalMemberLeavesTest(context)
    {
        let {gameConfig} = context;
        let team = await TestCrossServerTeamPendingArrivals.enterTeam(context);
        let teamIds = TeamSteps.sortedIds([team.owner, team.first, team.second]);
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE);
        await TeamSteps.expectTeams(
            team.secondServerConfig,
            [[team.owner.playerId, teamIds]],
            'Server-2 holds the team copy with the first member playing there and the others on server-1'
        );
        await TeamSteps.moveToServer(gameConfig, {serverUrl: team.secondServerUrl}, team.owner.playerId, team.second);
        await TestCrossServerTeamPendingArrivals.walkBackToTown(context, team);
        await TeamSteps.expectTeams(gameConfig, [[team.owner.playerId, teamIds]], 'The first member back on server-1 is in the team again');
        await TeamSteps.expectTeams(
            team.secondServerConfig,
            [[team.owner.playerId, TeamSteps.sortedIds([team.owner, team.first])]],
            'Server-2 keeps the copy its last local member left while the second member arrival is pending (the server-1'
                +' update drops its server-1 entry, a pending arrival is never listed)'
        );
        await TestCrossServerTeamPendingArrivals.expectSecondJoins(
            context,
            team,
            [team.owner, team.first, team.second],
            'The second member joins the team copy server-2 kept'
        );
    }

    static async runDroppedArrivalLeftMemberTest(context, isRejectedAsBusy)
    {
        let {gameConfig} = context;
        let team = await TestCrossServerTeamPendingArrivals.enterTeam(context);
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE);
        await TeamSteps.expectTeams(
            team.secondServerConfig,
            [[team.owner.playerId, TeamSteps.sortedIds([team.owner, team.first, team.second])]],
            'Server-2 lists the second member playing on server-1 in the team copy of the first member'
        );
        if(isRejectedAsBusy){
            await LoginServerApi.setServerOverloaded(team.secondServerConfig, true);
            await RoomObjectsApi.placePlayerOnChangePoint(team.second.page, gameConfig, Login.TOWN_ROOM_NAME, CrossServerHouseAssignment.SECOND_HOUSE);
            await expect(team.second.page.locator(Selectors.reloadModal.message), 'Server-2 rejects the second member arrival as busy')
                .toHaveText(GameTranslations.game.errors.roomServerBusy, {timeout: TimeConstants.ROOM_TRANSITION});
            await LoginServerApi.setServerOverloaded(team.secondServerConfig, false);
        }
        if(!isRejectedAsBusy){
            await TeamSteps.moveToServer(gameConfig, {serverUrl: team.secondServerUrl}, team.owner.playerId, team.second);
            await TestCrossServerTeamPendingArrivals.captureArrival(team, team.second);
            expect(
                await SecurityApi.request(team.secondServerConfig, 'POST', '/api/e2e/teams/arrival-timer/fire', {playerId: team.second.playerId}),
                'The arrival timer of the second member, never joined, drops its record'
            ).toEqual({fired: true, dropped: true});
        }
        let keptIds = TeamSteps.sortedIds([team.owner, team.first]);
        await TeamSteps.expectTeams(gameConfig, [[team.owner.playerId, keptIds]], 'Server-1 applies the leave of the dropped member');
        await TeamSteps.expectTeams(
            team.secondServerConfig,
            [[team.owner.playerId, keptIds]],
            'Server-2 that sent the leave of the dropped member no longer lists it in the team copy'
        );
        await expect(
            team.first.page.locator('#box-'+TeamsConst.KEY+team.owner.playerId+' .team-player-'+team.second.playerId),
            'The member playing on server-2 no longer sees the dropped member in its team box'
        ).toHaveCount(0, {timeout: TimeConstants.SERVER_RESPONSE});
    }

    static async arriveAndJoin(context)
    {
        let team = await TestCrossServerTeamPendingArrivals.enterTeam(context, 2);
        await TeamSteps.moveToServer(context.gameConfig, {serverUrl: team.secondServerUrl}, team.owner.playerId, team.first);
        await TestCrossServerTeamPendingArrivals.captureArrival(team, team.first);
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE);
        await TeamSteps.expectTeams(
            team.secondServerConfig,
            [[team.owner.playerId, TeamSteps.sortedIds([team.owner, team.first])]],
            'The scene join of the member on server-2 claims its first arrival'
        );
        return team;
    }

    static async fireFirstArrivalTimer(context, team, message)
    {
        expect(
            await SecurityApi.request(team.secondServerConfig, 'POST', '/api/e2e/teams/arrival-timer/fire', {playerId: team.first.playerId}),
            message
        ).toEqual({fired: true, dropped: false});
        await team.first.page.waitForTimeout(CrossServerHouseAssignment.QUIET_MS);
        await TeamSteps.expectTeams(
            context.gameConfig,
            [[team.owner.playerId, TeamSteps.sortedIds([team.owner, team.first])]],
            'Server-1 gets no leave of the member from that timer'
        );
    }

    static async expectMemberInSecondHouseTeam(team, message)
    {
        await TeamSteps.expectTeams(team.secondServerConfig, [[team.owner.playerId, TeamSteps.sortedIds([team.owner, team.first])]], message);
        await TeamSteps.expectMemberBox(team.first, team.owner);
    }

    static async runClaimedArrivalTimerTest(context)
    {
        let team = await TestCrossServerTeamPendingArrivals.arriveAndJoin(context);
        await TestCrossServerTeamPendingArrivals.fireFirstArrivalTimer(
            context,
            team,
            'The arrival timer of an arrival the scene join already claimed drops nothing'
        );
        await TestCrossServerTeamPendingArrivals.expectMemberInSecondHouseTeam(team, 'The member stays in its team on server-2');
    }

    static async runOlderArrivalTimerTest(context)
    {
        let team = await TestCrossServerTeamPendingArrivals.arriveAndJoin(context);
        await TestCrossServerTeamPendingArrivals.walkBackToTown(context, team);
        await TeamSteps.expectTeams(
            context.gameConfig,
            [[team.owner.playerId, TeamSteps.sortedIds([team.owner, team.first])]],
            'The member back on server-1 is in the team there'
        );
        await TeamSteps.moveToServer(context.gameConfig, {serverUrl: team.secondServerUrl}, team.owner.playerId, team.first);
        await TestCrossServerTeamPendingArrivals.fireFirstArrivalTimer(
            context,
            team,
            'The timer of the first arrival never drops the newer arrival of the same player to the same team'
        );
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE);
        await TestCrossServerTeamPendingArrivals.expectMemberInSecondHouseTeam(team, 'The member joins its team with the newer arrival');
    }

    static run()
    {
        test.describe('Cross Server Team Pending Arrivals', () => {
            test('a team arrival rejected as busy on server-2 keeps the team copy another pending arrival waits for', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamPendingArrivals.runRejectedFirstArrivalTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a team arrival never joined on server-2 keeps the team copy another pending arrival waits for', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamPendingArrivals.runUnclaimedFirstArrivalTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('the last local member of a server-2 team copy moving away keeps the copy another pending arrival waits for', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamPendingArrivals.runLastLocalMemberLeavesTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('the arrival timer of an arrival the scene join already claimed drops nothing', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamPendingArrivals.runClaimedArrivalTimerTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('the timer of an older arrival never drops a newer arrival of the same player to the same team', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamPendingArrivals.runOlderArrivalTimerTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a member whose arrival server-2 rejected as busy is no longer listed in the server-2 team copy', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamPendingArrivals.runDroppedArrivalLeftMemberTest({page, secondPage, gameConfig, e2eGroup, longRun}, true);
            });
            test('a member whose arrival never joined server-2 is no longer listed in the server-2 team copy once its timer fires', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamPendingArrivals.runDroppedArrivalLeftMemberTest({page, secondPage, gameConfig, e2eGroup, longRun}, false);
            });
        });
    }

}

TestCrossServerTeamPendingArrivals.run();
