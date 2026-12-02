/**
 *
 * Reldens - Test Cross Server Team Copies
 *
 * Tests the team copy a server keeps for a team whose owner plays on another server, once its last local member goes
 * away (exclusive group, the second house on server-2 and the town on server-1, a team formed on server-1 and its mover
 * walked into the second house, ISSUE #558): a disconnection of the mover drops the server-2 copy and server-1 drops
 * the mover; the mover accepting the invite of another team on server-2 (the old copy also listing the TeamsProbe fake
 * servers B and C) drops the old copy, forms the new team, the fake server C gets the leave and server-1 ends the old
 * team left with its owner alone; a pending arrival of another member to that team keeps the copy after the mover leaves,
 * both servers keep the owner and that member, it walking in joins it, and the owner walking in later is accepted (its
 * membership never ended on server-2); a member leaving on server-1 while the only member on server-2 is a pending
 * arrival keeps the server-2 copy (the arrival counts as a member) and that member walking in joins it; a server-1
 * update (the owner life lowered) sent while a member changes the scene with its join held (TeamSceneJoinGate) still
 * lists that member on server-2, the member on server-2 leaving keeps the team on server-1 with that member, and that
 * member walking back to the town and into the second house later is accepted in its team there; the scene change
 * record of the last member playing on server-2 (its join from the second house to the gravity room on server-2 held,
 * then its client closed and its timer fired, ISSUE #561) keeps the copy another pending arrival waits for, server-1
 * gets its leave and the arriving member walking in joins the copy; a reldens.beforeTeamDisband listener stopping the leave update (continueLeave
 * false) on server-2 keeps the copy while server-1 still gets the leave; a mover that is not the last local member
 * leaving keeps the copy updated for the member that stays; and once the copy is dropped, a late update of the
 * TeamsProbe fake server C listing the mover and a late arrival of the mover with its ended membership never create the
 * copy again.
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { CrossServerHouseAssignment } = require('./helpers/cross-server-house-assignment');
const { E2eServerInstances } = require('./helpers/e2e-server-instances');
const { TeamSteps } = require('./helpers/team-steps');
const { RoomMessagesRecorder } = require('./helpers/room-messages-recorder');
const { TeamSceneJoinGate } = require('./helpers/team-scene-join-gate');
const { GameplayE2eStateApi } = require('./helpers/gameplay-e2e-state-api');
const { Login } = require('./helpers/login');
const { SecurityApi } = require('./helpers/security-api');
const { TimeConstants } = require('./helpers/time-constants');
const { TeamsConst } = require('../../lib/teams/constants');
const { sc } = require('@reldens/utils');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestCrossServerTeamCopies
{

    static LEAVE_MESSAGE = {act: TeamsConst.ACTIONS.TEAM_LEAVE};
    static FIRST_CLEAR_ROWS = 4;
    static SECOND_SERVER_NEXT_ROOM = 'reldens-gravity';

    static async enterMovedTeam(context, playersCount, membersCount)
    {
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let [mover, owner, ...others] = await TeamSteps.enterPlayers(context, playersCount);
        let members = [mover, ...others.slice(0, membersCount - 1)];
        await TeamSteps.formTeam(context.gameConfig, owner, members);
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE);
        await TeamSteps.expectTeams(secondServerConfig, [[owner.playerId, TeamSteps.sortedIds([owner, ...members])]], 'Server-2 holds the team copy of the mover');
        return {secondServerConfig, mover, owner, others};
    }

    static async expectCopies(serverConfig, teamsIds, message)
    {
        let fetchTeamsIds = async () => Object.keys(sc.get((await TeamSteps.fetchState(serverConfig)), 'teams', {}));
        await expect.poll(fetchTeamsIds, {message, timeout: TimeConstants.SERVER_RESPONSE}).toEqual(teamsIds);
    }

    static async runDisconnectionDropsCopyTest(context)
    {
        let {secondServerConfig, mover, owner, others} = await TestCrossServerTeamCopies.enterMovedTeam(context, 3, 2);
        await mover.page.reload();
        await TestCrossServerTeamCopies.expectCopies(secondServerConfig, [], 'The disconnection of the last local member drops the server-2 copy');
        await TeamSteps.expectTeams(context.gameConfig, [[owner.playerId, TeamSteps.sortedIds([owner, ...others])]], 'Server-1 drops the mover');
    }

    static async runJoinAnotherTeamDropsCopyTest(context)
    {
        let {gameConfig} = context;
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let [mover, owner, otherOwner] = await TeamSteps.enterPlayers(context, 3);
        await TeamSteps.formTeam(gameConfig, owner, [mover]);
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE, otherOwner);
        await CrossServerHouseAssignment.clearHouseEntry(secondServerConfig, otherOwner);
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE);
        await TeamSteps.setupFakeServers(Object.assign({}, context, {gameConfig: secondServerConfig}), 'teams', owner.playerId);
        let fetchLeavesCount = async () => (await TeamSteps.fetchFakeServersState(secondServerConfig, owner.playerId, 'teams')).servers.c.requests.filter(
            sentRequest => TeamsConst.SYNC.LEAVE === sentRequest.action
        ).length;
        let leavesCount = await fetchLeavesCount();
        await TeamSteps.invite(otherOwner, mover);
        await TeamSteps.waitForInvite(secondServerConfig, otherOwner, mover);
        await TeamSteps.answer(mover, otherOwner, TeamSteps.ACCEPT);
        await TeamSteps.expectTeams(
            secondServerConfig,
            [[otherOwner.playerId, TeamSteps.sortedIds([otherOwner, mover])]],
            'The mover joining another team on server-2 drops the old copy and forms the new team'
        );
        await expect.poll(fetchLeavesCount, {message: 'The fake server of the old team gets the leave', timeout: TimeConstants.SERVER_RESPONSE})
            .toBeGreaterThan(leavesCount);
        await TeamSteps.expectTeams(gameConfig, [], 'Server-1 gets the leave and its owner left alone ends the old team');
    }

    static async moveToSecondServer(gameConfig, secondServerConfig, owner, player, message)
    {
        let secondServerUrl = E2eServerInstances.forServer(gameConfig, CrossServerHouseAssignment.SECOND_SERVER).serverBaseUrl;
        await TeamSteps.moveToServer(gameConfig, {serverUrl: secondServerUrl}, owner.playerId, player);
        let captured = await SecurityApi.request(secondServerConfig, 'POST', '/api/e2e/teams/arrival-timer/capture', {playerId: player.playerId});
        expect(captured.captured, message+': '+captured.error).toBe(true);
    }

    static async runPendingArrivalKeepsCopyTest(context)
    {
        let {gameConfig} = context;
        let {secondServerConfig, mover, owner, others} = await TestCrossServerTeamCopies.enterMovedTeam(context, 3, 2);
        let arriving = others[0];
        await CrossServerHouseAssignment.clearHouseEntry(secondServerConfig, mover, TestCrossServerTeamCopies.FIRST_CLEAR_ROWS);
        await TestCrossServerTeamCopies.moveToSecondServer(gameConfig, secondServerConfig, owner, arriving, 'Server-2 holds the pending arrival of the other member');
        await RoomMessagesRecorder.sendMessage(mover.page, TestCrossServerTeamCopies.LEAVE_MESSAGE);
        await TeamSteps.expectTeams(gameConfig, [[owner.playerId, TeamSteps.sortedIds([owner, arriving])]], 'Server-1 drops the mover');
        await TestCrossServerTeamCopies.expectCopies(
            secondServerConfig,
            [String(owner.playerId)],
            'The pending arrival of the other member keeps the server-2 copy after its last local member left'
        );
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE, arriving);
        await TeamSteps.expectTeams(
            secondServerConfig,
            [[owner.playerId, TeamSteps.sortedIds([owner, arriving])]],
            'The arriving member joins the kept copy on server-2'
        );
        await TeamSteps.expectMemberBox(arriving, owner);
        await CrossServerHouseAssignment.clearHouseEntry(secondServerConfig, arriving);
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE, owner);
        await TeamSteps.expectTeams(
            secondServerConfig,
            [[owner.playerId, TeamSteps.sortedIds([owner, arriving])]],
            'The later arrival of the owner on server-2 is accepted, its membership never ended there'
        );
        await expect(owner.page.locator('#box-'+TeamsConst.KEY+owner.playerId+' .team-player-'+arriving.playerId), 'The owner box lists the member')
            .toHaveCount(1, {timeout: TimeConstants.SERVER_RESPONSE});
    }

    static async runLeaveOnOwnerServerKeepsArrivalCopyTest(context)
    {
        let {gameConfig} = context;
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let [arriving, owner, leaver] = await TeamSteps.enterPlayers(context, 3);
        await TeamSteps.formTeam(gameConfig, owner, [arriving, leaver]);
        await TestCrossServerTeamCopies.moveToSecondServer(gameConfig, secondServerConfig, owner, arriving, 'Server-2 holds the pending arrival, its only member there');
        await RoomMessagesRecorder.sendMessage(leaver.page, TestCrossServerTeamCopies.LEAVE_MESSAGE);
        let keptTeam = [[owner.playerId, TeamSteps.sortedIds([owner, arriving])]];
        await TeamSteps.expectTeams(gameConfig, keptTeam, 'Server-1 keeps the owner and the arriving member');
        await TestCrossServerTeamCopies.expectCopies(
            secondServerConfig,
            [String(owner.playerId)],
            'The leave received on server-2 keeps the copy its pending arrival waits for, the arrival counts as a member'
        );
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE, arriving);
        await TeamSteps.expectTeams(secondServerConfig, keptTeam, 'The arriving member joins the kept copy on server-2');
        await TeamSteps.expectMemberBox(arriving, owner);
    }

    static async runUpdateWhileMemberChangesSceneTest(context)
    {
        let {gameConfig} = context;
        let {secondServerConfig, mover: leaver, owner, others} = await TestCrossServerTeamCopies.enterMovedTeam(context, 3, 2);
        let held = others[0];
        await CrossServerHouseAssignment.clearHouseEntry(secondServerConfig, leaver);
        let joinGate = await TeamSceneJoinGate.holdForestJoin(gameConfig, owner, held, [leaver]);
        await RoomMessagesRecorder.start(leaver.page);
        let loweredLife = (await GameplayE2eStateApi.fetchPlayer(gameConfig, Login.TOWN_ROOM_NAME, owner.playerName)).life - 1;
        await TeamSteps.lowerTownLife(gameConfig, owner, loweredLife);
        await expect.poll(
            async () => (await RoomMessagesRecorder.fetchMessages(leaver.page, TeamsConst.ACTIONS.TEAM_UPDATE))
                .filter(update => loweredLife === update.players?.[String(owner.playerId)]?.sharedProperties?.hp?.value)
                .map(update => Object.keys(update.players).includes(String(held.playerId))),
            {message: 'The server-1 update sent while the member changes the scene still lists it on server-2', timeout: TimeConstants.SERVER_RESPONSE}
        ).toContain(true);
        await RoomMessagesRecorder.sendMessage(leaver.page, TestCrossServerTeamCopies.LEAVE_MESSAGE);
        await TeamSceneJoinGate.releaseForestJoin(
            joinGate,
            held,
            gameConfig,
            [[owner.playerId, TeamSteps.sortedIds([owner, held])]],
            'Server-1 keeps the owner and the member that changed the scene after the leave on server-2'
        );
        await TeamSteps.expectMemberBox(held, owner);
        await TeamSteps.changeScene(context, held, Login.FOREST_ROOM_NAME, Login.TOWN_ROOM_NAME);
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE, held);
        await TeamSteps.expectTeams(
            secondServerConfig,
            [[owner.playerId, TeamSteps.sortedIds([owner, held])]],
            'The member then walking to server-2 is accepted in its team there, the owner membership never ended'
        );
        await TeamSteps.expectMemberBox(held, owner);
    }

    static async runExpiredRecordKeepsArrivalCopyTest(context)
    {
        let {gameConfig} = context;
        let secondServerUrl = E2eServerInstances.forServer(gameConfig, CrossServerHouseAssignment.SECOND_SERVER).serverBaseUrl;
        let secondServerConfig = await CrossServerHouseAssignment.assignRoomsServersUrls(context, {
            [CrossServerHouseAssignment.SECOND_HOUSE]: secondServerUrl,
            [TestCrossServerTeamCopies.SECOND_SERVER_NEXT_ROOM]: secondServerUrl,
            [Login.TOWN_ROOM_NAME]: E2eServerInstances.fetchAllServersUrls()[0]
        });
        let [local, owner, arriving] = await TeamSteps.enterPlayers(context, 3);
        await TeamSteps.formTeam(gameConfig, owner, [local, arriving]);
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE);
        await TestCrossServerTeamCopies.moveToSecondServer(gameConfig, secondServerConfig, owner, arriving, 'Server-2 holds the pending arrival of the other member');
        let joinGate = await TeamSceneJoinGate.holdForestJoin(
            secondServerConfig,
            owner,
            local,
            [arriving],
            CrossServerHouseAssignment.SECOND_HOUSE,
            TestCrossServerTeamCopies.SECOND_SERVER_NEXT_ROOM
        );
        await TeamSceneJoinGate.expireHeldRecord(secondServerConfig, local, joinGate);
        let keptTeam = [[owner.playerId, TeamSteps.sortedIds([owner, arriving])]];
        await TestCrossServerTeamCopies.expectCopies(
            secondServerConfig,
            [String(owner.playerId)],
            'The expired scene change record of the last local member keeps the copy another pending arrival waits for'
        );
        await TeamSteps.expectTeams(gameConfig, keptTeam, 'Server-1 gets the leave of the expired member');
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE, arriving);
        await TeamSteps.expectTeams(secondServerConfig, keptTeam, 'The arriving member joins the kept copy on server-2');
        await TeamSteps.expectMemberBox(arriving, owner);
    }

    static async runStoppedLeaveKeepsCopyTest(context)
    {
        let {secondServerConfig, mover, owner, others} = await TestCrossServerTeamCopies.enterMovedTeam(context, 3, 2);
        await TeamSteps.cancelEvent(Object.assign({}, context, {gameConfig: secondServerConfig}), 'reldens.beforeTeamDisband', 'continueLeave');
        await RoomMessagesRecorder.sendMessage(mover.page, TestCrossServerTeamCopies.LEAVE_MESSAGE);
        let keptTeam = [[owner.playerId, TeamSteps.sortedIds([owner, ...others])]];
        await TeamSteps.expectTeams(context.gameConfig, keptTeam, 'The stopped leave update on server-2 still sends the leave to server-1');
        await TeamSteps.expectTeams(secondServerConfig, keptTeam, 'The stopped leave update keeps the server-2 copy, like a stopped disband keeps the team');
    }

    static async runNotLastLocalMemberTest(context)
    {
        let {secondServerConfig, mover, owner, others} = await TestCrossServerTeamCopies.enterMovedTeam(context, 3, 2);
        let stayer = others[0];
        await CrossServerHouseAssignment.clearHouseEntry(secondServerConfig, mover);
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE, stayer);
        await RoomMessagesRecorder.sendMessage(mover.page, TestCrossServerTeamCopies.LEAVE_MESSAGE);
        let keptTeam = [[owner.playerId, TeamSteps.sortedIds([owner, stayer])]];
        await TeamSteps.expectTeams(secondServerConfig, keptTeam, 'The copy with a local member left is kept on server-2');
        await TeamSteps.expectTeams(context.gameConfig, keptTeam, 'Server-1 drops the mover');
        await expect(stayer.page.locator('#box-'+TeamsConst.KEY+owner.playerId+' .team-player-'+mover.playerId), 'The member that stays drops the mover')
            .toHaveCount(0, {timeout: TimeConstants.SERVER_RESPONSE});
    }

    static async runLateMessagesAfterDropTest(context)
    {
        let {secondServerConfig, mover, owner} = await TestCrossServerTeamCopies.enterMovedTeam(context, 3, 2);
        await TeamSteps.setupFakeServers(Object.assign({}, context, {gameConfig: secondServerConfig}), 'teams', owner.playerId);
        let state = await TeamSteps.fetchFakeServersState(secondServerConfig, owner.playerId, 'teams');
        let moverMembershipId = state.membershipIds[mover.playerId];
        await RoomMessagesRecorder.sendMessage(mover.page, TestCrossServerTeamCopies.LEAVE_MESSAGE);
        await TestCrossServerTeamCopies.expectCopies(secondServerConfig, [], 'The last local member leaving drops the copy with the fake members listed');
        await TeamSteps.sendStaleUpdate(secondServerConfig, owner.playerId, state.servers.c.serverUrl, mover, moverMembershipId, 'c');
        await TestCrossServerTeamCopies.expectCopies(secondServerConfig, [], 'A late update listing the mover creates no copy');
        let isArrivalApplied = await TeamSteps.sendFakeArrival(secondServerConfig, owner, mover, {
            [owner.playerId]: {serverUrl: E2eServerInstances.fetchAllServersUrls()[0], membershipId: state.membershipIds[owner.playerId]},
            [mover.playerId]: {serverUrl: state.servers.c.serverUrl, membershipId: moverMembershipId}
        });
        expect(isArrivalApplied, 'A late arrival of the mover with its ended membership is refused').toBe(false);
        await TestCrossServerTeamCopies.expectCopies(secondServerConfig, [], 'The refused late arrival leaves no copy');
    }

    static run()
    {
        test.describe('Cross Server Team Copies', () => {
            test('the disconnection of the last local member drops the team copy and the owner server drops it', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamCopies.runDisconnectionDropsCopyTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('the last local member joining another team drops the old copy and the owner server gets the leave', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamCopies.runJoinAnotherTeamDropsCopyTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a pending arrival keeps the team copy after its last local member leaves, joins it and the owner arrives there later', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamCopies.runPendingArrivalKeepsCopyTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a member leaving on the owner server keeps the copy a pending arrival waits for and the arrival joins it', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamCopies.runLeaveOnOwnerServerKeepsArrivalCopyTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a server-1 update sent while a member changes the scene keeps it listed, a leave on server-2 keeps the team and that member moves there', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamCopies.runUpdateWhileMemberChangesSceneTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('an expired scene change record of the last local member keeps the copy a pending arrival waits for', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamCopies.runExpiredRecordKeepsArrivalCopyTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a leave update stopped by a listener keeps the team copy and still sends the leave', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamCopies.runStoppedLeaveKeepsCopyTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a member leaving while another local member stays keeps the team copy updated', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamCopies.runNotLastLocalMemberTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a late update or arrival of the member that left never creates the dropped team copy again', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamCopies.runLateMessagesAfterDropTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
        });
    }

}

TestCrossServerTeamCopies.run();
