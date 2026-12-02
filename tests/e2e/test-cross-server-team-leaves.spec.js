/**
 *
 * Reldens - Test Cross Server Team Leaves
 *
 * Tests a team leave sent from the server a member plays on after that member changed scene there while the other team
 * server could not be reached (exclusive group, the second house and the gravity room on server-2 and the town on
 * server-1): the owner plays the town on server-1, the member walks into the second house on server-2, server-1 refuses
 * every signed request (another signed tokens secret) while the member walks into the gravity room on server-2 (a new
 * session there whose team update never reaches server-1), then server-1 is back and the member leaves the team on
 * server-2: server-1 applies that real leave and the team of two ends there (code audit A13), and the same with the
 * owner as the player that moves and disbands: server-1 applies the disband (its login count, never the new session of
 * the scene change server-1 never got) and its member there gets the team left message (ISSUE #539); and a clan of three with
 * one member moved to the second house on server-2, the reldens.clanDisconnectAfterSendUpdate event cancelled on
 * server-1 and a member on server-1 disconnecting: server-2 still stops listing that member online (code audit A14); and
 * the clan owner moved to the second house on server-2 removing a member playing the town on server-1: that member gets
 * the clan removed line and the create form with its clan modifier reverted, and server-1 keeps the other member
 * connected (code audit untested path, the clan members change received with a local online player removed); and a
 * team disband of the owner on server-1 cancelled by a reldens.beforeTeamDisband listener keeps the team record with
 * no players there while its member on server-2 is still told it left, like a member on the same server (code audit
 * untested path, team-leave.js cancelled disband), and the owner removing its member on server-2 from a team of three
 * with the leave update stopped by a reldens.beforeTeamDisband listener (continueLeave false) still drops that member
 * on server-2 (asked by real-issues for the ISSUE #532 fix), and server-2 drops its team copy left without local
 * players (ISSUE #556); and a third player joining on server-1 the team whose member plays
 * on server-2 is listed in the team box of that member (code audit untested path, team-join.js update to the servers);
 * and a team member teleported by the town NPC to the second house on server-2 keeps its team box there and server-2
 * holds the team with the owner on server-1 (code audit untested path, teams plugin playerRelocateToRoom); a team
 * arrival refused by server-2 in a team of three keeps the other two on server-1 and drops the mover from their boxes; * a team of two whose members both walk into the second house is dropped on server-1 and held by server-2; and a player
 * joining on server-1 a clan whose member plays on server-2 is listed online by that member (code audit untested
 * paths, team-cross-server-state-sync.js moveMemberToServer and clan-join.js updates to the servers); and a clan
 * disband of the owner on server-1 cancelled by a reldens.beforeClanDisband listener (the memberships deleted, the clan
 * row kept) still sends the member on server-2 to the create form (code audit untested path, clan-leave.js); and a
 * team update signed by a fake server but sent from an address that is not one of the other servers adds none of its
 * members (code audit untested path, group-cross-server-state-sync.js unknown sender); and a member of a team with
 * remote members on the fake servers joining another team sends the leave of its previous team to those servers (code
 * audit untested path, team-join.js previous team left).
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { Login } = require('./helpers/login');
const { LoginServerApi } = require('./helpers/login-server-api');
const { CrossServerHouseAssignment } = require('./helpers/cross-server-house-assignment');
const { E2eServerInstances } = require('./helpers/e2e-server-instances');
const { RoomMessagesRecorder } = require('./helpers/room-messages-recorder');
const { TeamSteps } = require('./helpers/team-steps');
const { ClanSteps } = require('./helpers/clan-steps');
const { TeleportNpcSteps } = require('./helpers/teleport-npc-steps');
const { Navigation } = require('./helpers/navigation');
const { TimeConstants } = require('./helpers/time-constants');
const { Selectors } = require('./selectors');
const { TeamsConst } = require('../../lib/teams/constants');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestCrossServerTeamLeaves
{

    static SECOND_SERVER_NEXT_ROOM = 'reldens-gravity';

    static async runLeaveAfterOutageSceneChangeTest(context, isOwnerMoving)
    {
        let {page, gameConfig} = context;
        let secondServerUrl = E2eServerInstances.forServer(gameConfig, CrossServerHouseAssignment.SECOND_SERVER).serverBaseUrl;
        let secondServerConfig = await CrossServerHouseAssignment.assignRoomsServersUrls(context, {
            [CrossServerHouseAssignment.SECOND_HOUSE]: secondServerUrl,
            [TestCrossServerTeamLeaves.SECOND_SERVER_NEXT_ROOM]: secondServerUrl,
            [Login.TOWN_ROOM_NAME]: E2eServerInstances.fetchAllServersUrls()[0]
        });
        let [mover, stayer] = await TeamSteps.enterPlayers(context, 2);
        let owner = isOwnerMoving ? mover : stayer;
        await TeamSteps.formTeam(gameConfig, owner, [isOwnerMoving ? stayer : mover]);
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE);
        await TeamSteps.expectTeams(
            secondServerConfig,
            [[owner.playerId, TeamSteps.sortedIds([mover, stayer])]],
            'Server-2 holds the team of the player that moved there'
        );
        await LoginServerApi.setSignedTokensSecret(gameConfig, true);
        await Login.moveThroughChangePoint(
            page,
            secondServerConfig,
            CrossServerHouseAssignment.SECOND_HOUSE,
            TestCrossServerTeamLeaves.SECOND_SERVER_NEXT_ROOM,
            mover.playerName
        );
        await Navigation.waitForRoom(page, TestCrossServerTeamLeaves.SECOND_SERVER_NEXT_ROOM, TimeConstants.ROOM_TRANSITION);
        await page.waitForTimeout(CrossServerHouseAssignment.QUIET_MS);
        await LoginServerApi.setSignedTokensSecret(gameConfig, false);
        await RoomMessagesRecorder.sendMessage(page, {act: TeamsConst.ACTIONS.TEAM_LEAVE});
        await TeamSteps.expectTeams(
            gameConfig,
            [],
            'Server-1 applies the '+(isOwnerMoving ? 'owner disband' : 'member leave')+' sent after its scene change on server-2'
        );
        await expect(stayer.page.locator('#box-'+TeamsConst.KEY+owner.playerId), 'The player on server-1 is told the team ended')
            .toHaveCount(0, {timeout: TimeConstants.SERVER_RESPONSE});
        expect(
            (await TeamSteps.fetchMessages(stayer, TeamsConst.ACTIONS.TEAM_LEFT)).map(teamLeft => String(teamLeft.id)),
            'The player on server-1 gets the team left message of that team'
        ).toContain(String(owner.playerId));
    }

    static async runCancelledClanDisconnectTest(context)
    {
        let {gameConfig} = context;
        await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let {clanId, players} = await ClanSteps.enterWithClan(context, 3, 2);
        let [owner, member, mover] = players;
        await CrossServerHouseAssignment.walkFromTown(
            Object.assign({}, context, {page: mover.page, gameConfig: Object.assign({}, gameConfig, {e2ePlayerName: mover.playerName})}),
            CrossServerHouseAssignment.SECOND_HOUSE
        );
        let memberLine = mover.page.locator('.clan-player-'+member.playerId);
        await expect(memberLine, 'The mover on server-2 lists the member on server-1 online').toHaveCount(1, {
            timeout: TimeConstants.SERVER_RESPONSE
        });
        let cancelledCount = await TeamSteps.cancelEvent(context, 'reldens.clanDisconnectAfterSendUpdate', 'continueLeave');
        await member.page.reload();
        await TeamSteps.waitForCancelled(context, 'reldens.clanDisconnectAfterSendUpdate', cancelledCount);
        await ClanSteps.expectConnected(gameConfig, clanId, [owner], 'Server-1 disconnects the member from the clan');
        await expect(memberLine, 'Server-2 is told the member disconnected although the local clan update was cancelled')
            .toHaveCount(0, {timeout: TimeConstants.SERVER_RESPONSE});
    }

    static async runRemoteOwnerRemovesMemberTest(context)
    {
        let {gameConfig} = context;
        await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let {clanId, players} = await ClanSteps.enterWithClan(context, 3, 2);
        let [owner, removed, stayer] = players;
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE);
        await ClanSteps.leave(owner, clanId, String(removed.playerId));
        await ClanSteps.expectOutOfClan(gameConfig, removed, Login.TOWN_ROOM_NAME, TeamsConst.CHAT.MESSAGE.REMOVED, removed.playerName);
        await ClanSteps.expectConnected(gameConfig, clanId, [stayer], 'Server-1 keeps only the member that was not removed');
    }

    static async runCancelledDisbandTest(context)
    {
        let {page, gameConfig} = context;
        await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let [member, owner] = await TeamSteps.enterPlayers(context, 2);
        await TeamSteps.formTeam(gameConfig, owner, [member]);
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE);
        await TeamSteps.expectMemberBox(member, owner);
        await TeamSteps.cancelEvent(context, 'reldens.beforeTeamDisband', 'continueDisband');
        await RoomMessagesRecorder.sendMessage(owner.page, {act: TeamsConst.ACTIONS.TEAM_LEAVE});
        await TeamSteps.expectTeams(gameConfig, [[owner.playerId, []]], 'Server-1 keeps the team record with no players');
        await expect(page.locator('#box-'+TeamsConst.KEY+owner.playerId), 'The member on server-2 is told it left like a local member')
            .toHaveCount(0, {timeout: TimeConstants.SERVER_RESPONSE});
    }

    static async runStoppedLeaveUpdateTest(context)
    {
        let {page, gameConfig} = context;
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let [member, owner, stayer] = await TeamSteps.enterPlayers(context, 3);
        await TeamSteps.formTeam(gameConfig, owner, [member, stayer]);
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE);
        await TeamSteps.expectMemberBox(member, owner);
        await TeamSteps.cancelEvent(context, 'reldens.beforeTeamDisband', 'continueLeave');
        await RoomMessagesRecorder.sendMessage(owner.page, {act: TeamsConst.ACTIONS.TEAM_REMOVE, remove: String(member.playerId)});
        await TeamSteps.expectTeams(gameConfig, [[owner.playerId, TeamSteps.sortedIds([owner, stayer])]], 'Server-1 removes the member');
        await TeamSteps.expectTeams(
            secondServerConfig,
            [],
            'Server-2 drops the removed member like on a normal removal, and its team copy left without local players (ISSUE #556)'
        );
        await expect(page.locator('#box-'+TeamsConst.KEY+owner.playerId), 'The removed member on server-2 is told it left')
            .toHaveCount(0, {timeout: TimeConstants.SERVER_RESPONSE});
    }

    static async runJoinLeavesPreviousTeamTest(context)
    {
        let {gameConfig} = context;
        let [owner, member, otherOwner] = await TeamSteps.enterPlayers(context, 3);
        await TeamSteps.formTeam(gameConfig, owner, [member]);
        await TeamSteps.setupFakeServers(context, 'teams', owner.playerId);
        await TeamSteps.invite(otherOwner, member);
        await TeamSteps.waitForInvite(gameConfig, otherOwner, member);
        await TeamSteps.answer(member, otherOwner, TeamSteps.ACCEPT);
        await expect.poll(
            async () => (await TeamSteps.fetchFakeServersState(gameConfig, owner.playerId)).servers.c.requests.filter(
                sentRequest => TeamsConst.SYNC.LEAVE === sentRequest.action
            ).length,
            {message: 'The member joining another team sends its leave of the previous team to its servers', timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(1);
    }

    static async runJoinWithRemoteMemberTest(context)
    {
        let {page, gameConfig} = context;
        await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let [member, owner, joiner] = await TeamSteps.enterPlayers(context, 3);
        await TeamSteps.formTeam(gameConfig, owner, [member]);
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE);
        await TeamSteps.expectMemberBox(member, owner);
        await TeamSteps.invite(owner, joiner);
        await TeamSteps.waitForInvite(gameConfig, owner, joiner);
        await TeamSteps.answer(joiner, owner, TeamSteps.ACCEPT);
        await TeamSteps.expectTeams(
            gameConfig,
            [[owner.playerId, TeamSteps.sortedIds([owner, member, joiner])]],
            'The player joins on server-1 the team with its member on server-2'
        );
        await expect(
            page.locator('#box-'+TeamsConst.KEY+owner.playerId+' .team-player-'+joiner.playerId+' .player-name'),
            'The member on server-2 lists the player that joined the team on server-1'
        ).toHaveText(joiner.playerName, {timeout: TimeConstants.SERVER_RESPONSE});
    }

    static async runTeleportedMemberTest(context)
    {
        let {page, gameConfig} = context;
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let [member, owner] = await TeamSteps.enterPlayers(context, 2);
        await TeamSteps.formTeam(gameConfig, owner, [member]);
        let npc = await TeleportNpcSteps.openDialog(context, page);
        await TeleportNpcSteps.chooseOption(npc, await TeleportNpcSteps.addDestination(context, npc, {
            room: CrossServerHouseAssignment.SECOND_HOUSE
        }));
        await Navigation.waitForRoom(page, CrossServerHouseAssignment.SECOND_HOUSE, TimeConstants.ROOM_TRANSITION);
        await TeamSteps.expectMemberBox(member, owner);
        await TeamSteps.expectTeams(
            secondServerConfig,
            [[owner.playerId, TeamSteps.sortedIds([owner, member])]],
            'Server-2 keeps the team of the member teleported there with its owner on server-1'
        );
    }

    static async runRefusedArrivalTeamOfThreeTest(context)
    {
        let {gameConfig, e2eGroup} = context;
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let [mover, owner, stayer] = await TeamSteps.enterPlayers(context, 3);
        await TeamSteps.formTeam(gameConfig, owner, [mover, stayer]);
        await TeamSteps.refuseNextArrival(secondServerConfig, e2eGroup);
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE);
        await TeamSteps.expectTeams(gameConfig, [[owner.playerId, TeamSteps.sortedIds([owner, stayer])]], 'Server-1 keeps the other two');
        await expect(stayer.page.locator('#box-'+TeamsConst.KEY+owner.playerId+' .team-player-'+mover.playerId), 'The stayer box drops the mover')
            .toHaveCount(0, {timeout: TimeConstants.SERVER_RESPONSE});
    }

    static async runWholeTeamMovesTest(context)
    {
        let {gameConfig} = context;
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let [member, owner] = await TeamSteps.enterPlayers(context, 2);
        await TeamSteps.formTeam(gameConfig, owner, [member]);
        for(let player of [member, owner]){
            await CrossServerHouseAssignment.walkFromTown(
                Object.assign({}, context, {page: player.page, gameConfig: Object.assign({}, gameConfig, {e2ePlayerName: player.playerName})}),
                CrossServerHouseAssignment.SECOND_HOUSE
            );
        }
        await TeamSteps.expectTeams(gameConfig, [], 'Server-1 drops its team copy once its last local member moved away');
        await TeamSteps.expectTeams(secondServerConfig, [[owner.playerId, TeamSteps.sortedIds([owner, member])]], 'Server-2 holds the team');
    }

    static async runClanJoinWithRemoteMemberTest(context)
    {
        let {gameConfig} = context;
        await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let {clanId, players} = await ClanSteps.enterWithClan(context, 3, 1);
        let [owner, mover, joiner] = players;
        await CrossServerHouseAssignment.walkFromTown(
            Object.assign({}, context, {page: mover.page, gameConfig: Object.assign({}, gameConfig, {e2ePlayerName: mover.playerName})}),
            CrossServerHouseAssignment.SECOND_HOUSE
        );
        await ClanSteps.join(gameConfig, owner, joiner, clanId, [owner.playerId, mover.playerId, joiner.playerId]);
        await expect(mover.page.locator('.clan-player-'+joiner.playerId), 'The member on server-2 lists the joined player online')
            .toHaveCount(1, {timeout: TimeConstants.SERVER_RESPONSE});
    }

    static async runCancelledClanDisbandTest(context)
    {
        let {gameConfig} = context;
        await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let {clanId, players} = await ClanSteps.enterWithClan(context, 2, 1);
        let [owner, mover] = players;
        await CrossServerHouseAssignment.walkFromTown(
            Object.assign({}, context, {page: mover.page, gameConfig: Object.assign({}, gameConfig, {e2ePlayerName: mover.playerName})}),
            CrossServerHouseAssignment.SECOND_HOUSE
        );
        await TeamSteps.cancelEvent(context, 'reldens.beforeClanDisband', 'continueDisband');
        await ClanSteps.leave(owner, clanId);
        await expect(mover.page.locator(Selectors.clans.nameInput), 'The member on server-2 is out of the clan and gets the create form')
            .toHaveCount(1, {timeout: TimeConstants.SERVER_RESPONSE});
        expect(await ClanSteps.fetchStoredMemberships(gameConfig, mover.playerId), 'The membership of the member is deleted').toEqual([]);
    }

    static async runUnknownSenderUpdateTest(context)
    {
        let {gameConfig} = context;
        let [owner, member] = await TeamSteps.enterPlayers(context, 2);
        await TeamSteps.formTeam(gameConfig, owner, [member]);
        await TeamSteps.setupFakeServers(context, 'teams', owner.playerId);
        await TeamSteps.sendAsFakeServer(gameConfig, 'b', TeamsConst.SYNC.UPDATE, owner.playerId, {}, true);
        await owner.page.waitForTimeout(TeamSteps.SETTLE_MS);
        expect(
            (await TeamSteps.fetchFakeServersState(gameConfig, owner.playerId)).team.remotePlayersIds,
            'An update from an address that is not one of the other servers adds none of its members'
        ).toEqual(TeamSteps.FAKE_MEMBERS.map(fakeMember => fakeMember.playerId));
    }

    static run()
    {
        test.describe('Cross Server Team Leaves', () => {
            test('a member leave sent after its scene change on server-2 while server-1 was unreachable is applied on server-1', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamLeaves.runLeaveAfterOutageSceneChangeTest({page, secondPage, gameConfig, e2eGroup, longRun}, false);
            });
            test('an owner disband sent after its scene change on server-2 while server-1 was unreachable is applied on server-1', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamLeaves.runLeaveAfterOutageSceneChangeTest({page, secondPage, gameConfig, e2eGroup, longRun}, true);
            });
            test('a refused team arrival in a team of three keeps the other two and drops the mover from their boxes', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamLeaves.runRefusedArrivalTeamOfThreeTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a team whose two members both move to server-2 is dropped on server-1 and kept on server-2', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamLeaves.runWholeTeamMovesTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a player joining on server-1 a clan with a member on server-2 is listed online by that member', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamLeaves.runClanJoinWithRemoteMemberTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a team member teleported by the town NPC to a server-2 room keeps its team there', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamLeaves.runTeleportedMemberTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a member joining another team sends the leave of its previous team to that team servers', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamLeaves.runJoinLeavesPreviousTeamTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a player joining on server-1 a team with a member on server-2 is listed in that member team box', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamLeaves.runJoinWithRemoteMemberTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a team update from an address that is not one of the other servers adds none of its members', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamLeaves.runUnknownSenderUpdateTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a clan disband cancelled on server-1 still sends its member on server-2 to the create form', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamLeaves.runCancelledClanDisbandTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a member on server-2 removed by its owner with the leave update stopped on server-1 is still dropped there', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamLeaves.runStoppedLeaveUpdateTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a team disband cancelled on server-1 still tells its member on server-2 it left the team', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamLeaves.runCancelledDisbandTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a clan member on server-1 removed by its owner on server-2 gets the create form with its modifier reverted', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamLeaves.runRemoteOwnerRemovesMemberTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a clan member disconnecting on server-1 with its local clan update cancelled is still dropped on server-2', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamLeaves.runCancelledClanDisconnectTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
        });
    }

}

TestCrossServerTeamLeaves.run();
