/**
 *
 * Reldens - Test Teams Members
 *
 * Tests the team membership changes between the group players in their scene (TeamSteps, the team messages sent like
 * a client does, the live teams of the server and the team chat lines and stored rows): an accept while in another
 * team leaves it first and an inviter in another team leaves it when its invite is accepted; a third member is
 * announced to the others and the owner gets the accepted line; an unrelated player gets no team update; two invites
 * accepted at once make one team of three and two crossed invites one consistent team; the owner disband closes every
 * box with the disbanded line; a member leaving a team of two disbands it with the not enough players line and leaving
 * a team of three keeps the others, who read who left while the leaving member reads it left; a member of a team of
 * three disconnecting leaves it and keeps the others; a member of a team of three accepting the invite of another
 * member makes both leave it and form the new team; the owner removing the only member disbands the team; a leave from
 * a player with no team changes nothing; a reload of the member of a team of two ends it and closes the owner box; a
 * team is not restored after both players log in again; and the team chat lines are stored with the teams type, each
 * rejected, accepted, entered, left and disbanded line stored once for the player that received it. A message that
 * must change nothing or send nothing is read once the scene room finished the team messages of the senders
 * (MessageActionsSteps) and the rooms of the players that would get the messages answered a ping (ChatSteps.pingRooms).
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { TeamSteps } = require('./helpers/team-steps');
const { ChatSteps } = require('./helpers/chat-steps');
const { RoomMessagesRecorder } = require('./helpers/room-messages-recorder');
const { MessageActionsSteps } = require('./helpers/message-actions-steps');
const { E2eSeedAndRestoreApi } = require('./helpers/e2e-seed-and-restore-api');
const { Login } = require('./helpers/login');
const { TimeConstants } = require('./helpers/time-constants');
const { ChatConst } = require('../../lib/chat/constants');
const { TeamsConst } = require('../../lib/teams/constants');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestTeamsMembers
{

    static TEAM_GROUP = 'team';

    static async enter(context, playersCount = 3)
    {
        test.setTimeout(TimeConstants.forLongRun(TimeConstants.GAME_START * (playersCount + 2), context.longRun));
        return await TeamSteps.enterPlayers(context, playersCount);
    }

    static teamLine(chatLine, playerName)
    {
        return chatLine.replace('%playerName', playerName).replace('%groupName', TestTeamsMembers.TEAM_GROUP);
    }

    static async expectTeamLines(player, expectedLines, message)
    {
        await expect.poll(async () => await ChatSteps.fetchTexts(player.page, ChatConst.TYPES.TEAMS), {
            message,
            timeout: TimeConstants.SERVER_RESPONSE
        }).toEqual(expectedLines);
    }

    static async leave(player, removeId = false)
    {
        let message = {act: false === removeId ? TeamsConst.ACTIONS.TEAM_LEAVE : TeamsConst.ACTIONS.TEAM_REMOVE};
        if(false !== removeId){
            message.remove = String(removeId);
        }
        await RoomMessagesRecorder.sendMessage(player.page, message);
    }

    static async sendHandled(context, senders, acts, sentCount, sendMessages, pingedPlayers)
    {
        await MessageActionsSteps.sendRoomHandled(
            context,
            [...senders].shift().page,
            senders.map(sender => sender.sessionId),
            acts,
            sentCount,
            sendMessages
        );
        await ChatSteps.pingRooms(pingedPlayers.map(player => player.page));
    }

    static async runSwitchTeamsTest(context)
    {
        let players = await TestTeamsMembers.enter(context);
        await TeamSteps.formTeam(context.gameConfig, players[0], [players[1]]);
        await TeamSteps.formTeam(context.gameConfig, players[2], [players[1]]);
        await TeamSteps.expectTeams(context.gameConfig, [[players[2].playerId, TeamSteps.sortedIds([players[1], players[2]])]], 'The member left its old team first');
        expect((await TeamSteps.fetchMessages(players[0], TeamsConst.ACTIONS.TEAM_LEFT)).length, 'The old owner box is closed').toBeGreaterThan(0);
        await TeamSteps.formTeam(context.gameConfig, players[0], [players[1]]);
        await TeamSteps.expectTeams(context.gameConfig, [[players[0].playerId, TeamSteps.sortedIds([players[0], players[1]])]], 'The new owner team');
    }

    static async runThirdMemberTest(context)
    {
        let players = await TestTeamsMembers.enter(context);
        await TeamSteps.formTeam(context.gameConfig, players[0], [players[1], players[2]]);
        await TestTeamsMembers.expectTeamLines(players[0], [
            TestTeamsMembers.teamLine(TeamsConst.CHAT.MESSAGE.INVITE_ACCEPTED, players[1].playerName),
            TestTeamsMembers.teamLine(TeamsConst.CHAT.MESSAGE.INVITE_ACCEPTED, players[2].playerName)
        ], 'The owner gets each accepted line');
        await TestTeamsMembers.expectTeamLines(players[1], [
            TestTeamsMembers.teamLine(TeamsConst.CHAT.MESSAGE.ENTER, players[2].playerName)
        ], 'The other member gets the enter line');
        let stored = await E2eSeedAndRestoreApi.loadRows(context.gameConfig, 'chat', {
            player_id: players[2].playerId,
            message_type: ChatConst.TYPES.TEAMS
        });
        expect(stored.length, 'The team lines are stored with the teams type').toBeGreaterThan(0);
    }

    static async runUnrelatedPlayerTest(context)
    {
        let players = await TestTeamsMembers.enter(context);
        await TeamSteps.invite(players[0], players[1]);
        await TeamSteps.waitForInvite(context.gameConfig, players[0], players[1]);
        await TestTeamsMembers.sendHandled(context, [players[1]], [TeamsConst.ACTIONS.TEAM_ACCEPTED], 1, async () => {
            await TeamSteps.answer(players[1], players[0], TeamSteps.ACCEPT);
        }, players.slice(1));
        expect((await TeamSteps.fetchMessages(players[1], TeamsConst.ACTIONS.TEAM_UPDATE)).length, 'Member updated')
            .toBeGreaterThan(0);
        expect(await TeamSteps.fetchMessages(players[2], TeamsConst.ACTIONS.TEAM_UPDATE), 'The unrelated player gets no update').toEqual([]);
    }

    static async runSimultaneousInvitesTest(context)
    {
        let players = await TestTeamsMembers.enter(context);
        await TeamSteps.invite(players[0], players[1]);
        await TeamSteps.invite(players[0], players[2]);
        await TeamSteps.waitForInvite(context.gameConfig, players[0], players[2]);
        await TeamSteps.answer(players[1], players[0], TeamSteps.ACCEPT);
        await TeamSteps.answer(players[2], players[0], TeamSteps.ACCEPT);
        await TeamSteps.expectTeams(context.gameConfig, [[players[0].playerId, TeamSteps.sortedIds(players)]], 'One team of three');
    }

    static async runCrossedInvitesTest(context)
    {
        let players = await TestTeamsMembers.enter(context, 2);
        await TeamSteps.invite(players[0], players[1]);
        await TeamSteps.invite(players[1], players[0]);
        await TeamSteps.waitForInvite(context.gameConfig, players[1], players[0]);
        await TestTeamsMembers.sendHandled(context, players, [TeamsConst.ACTIONS.TEAM_ACCEPTED], 2, async () => {
            await TeamSteps.answer(players[1], players[0], TeamSteps.ACCEPT);
            await TeamSteps.answer(players[0], players[1], TeamSteps.ACCEPT);
        }, []);
        let teams = (await TeamSteps.fetchState(context.gameConfig)).teams;
        expect(Object.keys(teams).map(ownerId => teams[ownerId].playersIds), 'One consistent team').toEqual([TeamSteps.sortedIds(players)]);
    }

    static async runOwnerDisbandTest(context)
    {
        let players = await TestTeamsMembers.enter(context);
        await TeamSteps.formTeam(context.gameConfig, players[0], [players[1], players[2]]);
        await TestTeamsMembers.leave(players[0]);
        await TeamSteps.expectTeams(context.gameConfig, [], 'The team is disbanded');
        for(let player of players){
            await expect(player.page.locator('#box-'+TeamsConst.KEY+players[0].playerId), 'Every box is closed').toHaveCount(0, {
                timeout: TimeConstants.SERVER_RESPONSE
            });
            await TestTeamsMembers.expectTeamLine(
                player,
                TestTeamsMembers.teamLine(TeamsConst.CHAT.MESSAGE.DISBANDED, players[0].playerName),
                player.playerName+' reads the disbanded line'
            );
        }
    }

    static async expectTeamLine(player, teamLine, message)
    {
        await expect.poll(async () => await ChatSteps.fetchTexts(player.page, ChatConst.TYPES.TEAMS), {
            message,
            timeout: TimeConstants.SERVER_RESPONSE
        }).toContain(teamLine);
    }

    static async runMemberLeavesTest(context)
    {
        let players = await TestTeamsMembers.enter(context);
        await TeamSteps.formTeam(context.gameConfig, players[0], [players[1], players[2]]);
        await TestTeamsMembers.leave(players[1]);
        await TeamSteps.expectTeams(context.gameConfig, [[players[0].playerId, TeamSteps.sortedIds([players[0], players[2]])]], 'The others stay');
        let leaveLine = TestTeamsMembers.teamLine(TeamsConst.CHAT.MESSAGE.LEAVE, players[1].playerName);
        for(let player of [players[0], players[2]]){
            await TestTeamsMembers.expectTeamLine(player, leaveLine, player.playerName+' reads who left');
        }
        await TestTeamsMembers.expectTeamLine(
            players[1],
            TestTeamsMembers.teamLine(TeamsConst.CHAT.MESSAGE.LEFT, ''),
            'The leaving member reads it left'
        );
    }

    static async runThreeMembersDisconnectTest(context)
    {
        let players = await TestTeamsMembers.enter(context);
        await TeamSteps.formTeam(context.gameConfig, players[0], [players[1], players[2]]);
        await players[2].page.reload();
        await TeamSteps.expectTeams(
            context.gameConfig,
            [[players[0].playerId, TeamSteps.sortedIds([players[0], players[1]])]],
            'The disconnected member leaves the team of three and the others stay'
        );
    }

    static async runTwoPlayersLeaveTest(context)
    {
        let players = await TestTeamsMembers.enter(context, 2);
        await TeamSteps.formTeam(context.gameConfig, players[0], [players[1]]);
        await ChatSteps.recordChat(players[1].page);
        await TestTeamsMembers.leave(players[1]);
        await TeamSteps.expectTeams(context.gameConfig, [], 'The team of two is disbanded');
        for(let player of players){
            expect((await TeamSteps.fetchMessages(player, TeamsConst.ACTIONS.TEAM_LEFT)).length, 'Both clients leave').toBeGreaterThan(0);
        }
        await expect.poll(async () => await ChatSteps.fetchTexts(players[1].page, ChatConst.TYPES.TEAMS), {timeout: TimeConstants.SERVER_RESPONSE})
            .toContain(TeamsConst.CHAT.MESSAGE.NOT_ENOUGH_PLAYERS);
    }

    static async runOwnerRemovesOnlyMemberTest(context)
    {
        let players = await TestTeamsMembers.enter(context, 2);
        await TeamSteps.formTeam(context.gameConfig, players[0], [players[1]]);
        await TestTeamsMembers.leave(players[0], players[1].playerId);
        await TeamSteps.expectTeams(context.gameConfig, [], 'Removing the only member disbands the team');
    }

    static async runThirdMemberSwitchTest(context)
    {
        let players = await TestTeamsMembers.enter(context);
        await TeamSteps.formTeam(context.gameConfig, players[0], [players[1], players[2]]);
        await TeamSteps.invite(players[2], players[1]);
        await TeamSteps.waitForInvite(context.gameConfig, players[2], players[1]);
        await TeamSteps.answer(players[1], players[2], TeamSteps.ACCEPT);
        await TeamSteps.expectTeams(
            context.gameConfig,
            [[players[2].playerId, TeamSteps.sortedIds([players[1], players[2]])]],
            'Both members leave the team of three and form the new team'
        );
    }

    static async runNoTeamLeaveTest(context)
    {
        let players = await TestTeamsMembers.enter(context, 2);
        let leaveActs = [TeamsConst.ACTIONS.TEAM_LEAVE, TeamsConst.ACTIONS.TEAM_REMOVE];
        await TestTeamsMembers.sendHandled(context, [players[0]], leaveActs, 2, async () => {
            await TestTeamsMembers.leave(players[0]);
            await TestTeamsMembers.leave(players[0], players[1].playerId);
        }, [players[0]]);
        await TeamSteps.expectTeams(context.gameConfig, [], 'Nothing happens');
        expect(await TeamSteps.fetchMessages(players[0], TeamsConst.ACTIONS.TEAM_LEFT), 'No left message').toEqual([]);
    }

    static async runReloadAndReloginTest(context)
    {
        let players = await TestTeamsMembers.enter(context, 2);
        await TeamSteps.formTeam(context.gameConfig, players[0], [players[1]]);
        await players[1].page.reload();
        await TeamSteps.expectTeams(context.gameConfig, [], 'The reloaded member ends the team of two');
        await expect(players[0].page.locator('#box-'+TeamsConst.KEY+players[0].playerId), 'The owner box closes').toHaveCount(0, {
            timeout: TimeConstants.SERVER_RESPONSE
        });
        await Login.loginRootPlayer(players[1].page, context.gameConfig, context.longRun, '2');
        await TeamSteps.formTeam(context.gameConfig, players[0], [players[1]]);
        for(let player of players){
            await player.page.reload();
        }
        await TeamSteps.expectTeams(context.gameConfig, [], 'Both players gone');
        await Login.loginRootPlayer(players[0].page, context.gameConfig, context.longRun);
        await Login.loginRootPlayer(players[1].page, context.gameConfig, context.longRun, '2');
        await ChatSteps.pingRooms(players.map(player => player.page));
        await TeamSteps.expectTeams(context.gameConfig, [], 'No team is restored');
        await expect(players[1].page.locator('[id^="box-'+TeamsConst.KEY+'"]'), 'No box is restored').toHaveCount(0);
    }

    static async runStoredLinesTest(context)
    {
        let players = await TestTeamsMembers.enter(context);
        let gameConfig = context.gameConfig;
        let fetchStoredLines = async () => (await E2eSeedAndRestoreApi.loadRows(gameConfig, 'chat', {
            message_type: ChatConst.TYPES.TEAMS
        })).filter(row => players.some(player => player.playerId === row.player_id));
        let storedIdsBefore = (await fetchStoredLines()).map(row => row.id);
        await TeamSteps.invite(players[0], players[2]);
        await TeamSteps.waitForInvite(gameConfig, players[0], players[2]);
        await TeamSteps.answer(players[2], players[0], TeamSteps.DECLINE);
        await TeamSteps.formTeam(gameConfig, players[0], [players[1], players[2]]);
        await TestTeamsMembers.leave(players[2]);
        await TeamSteps.expectTeams(gameConfig, [[players[0].playerId, TeamSteps.sortedIds(players.slice(0, 2))]], 'Left');
        await TestTeamsMembers.leave(players[0]);
        await TeamSteps.expectTeams(gameConfig, [], 'The owner disbands the team');
        let leaveLine = TestTeamsMembers.teamLine(TeamsConst.CHAT.MESSAGE.LEAVE, players[2].playerName);
        let disbandedLine = TestTeamsMembers.teamLine(TeamsConst.CHAT.MESSAGE.DISBANDED, players[0].playerName);
        let expectedRows = [
            [players[0].playerId, TestTeamsMembers.teamLine(TeamsConst.CHAT.MESSAGE.INVITE_REJECTED, players[2].playerName)],
            [players[1].playerId, TestTeamsMembers.teamLine(TeamsConst.CHAT.MESSAGE.INVITE_ACCEPTED, players[1].playerName)],
            [players[2].playerId, TestTeamsMembers.teamLine(TeamsConst.CHAT.MESSAGE.INVITE_ACCEPTED, players[2].playerName)],
            [players[1].playerId, TestTeamsMembers.teamLine(TeamsConst.CHAT.MESSAGE.ENTER, players[2].playerName)],
            [players[0].playerId, leaveLine],
            [players[1].playerId, leaveLine],
            [players[2].playerId, TestTeamsMembers.teamLine(TeamsConst.CHAT.MESSAGE.LEFT, '')],
            [players[0].playerId, disbandedLine],
            [players[1].playerId, disbandedLine]
        ];
        await expect.poll(async () => (await fetchStoredLines()).filter(row => !storedIdsBefore.includes(row.id)).map(
            row => [row.player_id, row.message]
        ).sort(), {message: 'Every team line is stored with the teams type', timeout: TimeConstants.SERVER_RESPONSE})
            .toEqual(expectedRows.sort());
    }

    static run()
    {
        test.describe('Teams Members', () => {
            test('accept while in another team and inviter in another team leave it first', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestTeamsMembers.runSwitchTeamsTest({page, secondPage, screenshots, gameConfig, e2eGroup, longRun});
            });
            test('third member is announced and the owner gets the accepted lines', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestTeamsMembers.runThirdMemberTest({page, secondPage, screenshots, gameConfig, e2eGroup, longRun});
            });
            test('unrelated player gets no team update', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestTeamsMembers.runUnrelatedPlayerTest({page, secondPage, screenshots, gameConfig, e2eGroup, longRun});
            });
            test('two invites accepted at once make one team of three', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestTeamsMembers.runSimultaneousInvitesTest({page, secondPage, screenshots, gameConfig, e2eGroup, longRun});
            });
            test('crossed invites both accepted make one consistent team', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestTeamsMembers.runCrossedInvitesTest({page, secondPage, screenshots, gameConfig, e2eGroup, longRun});
            });
            test('owner disband closes every box with the disbanded line', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestTeamsMembers.runOwnerDisbandTest({page, secondPage, screenshots, gameConfig, e2eGroup, longRun});
            });
            test('member leaving a team of three keeps the others', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestTeamsMembers.runMemberLeavesTest({page, secondPage, screenshots, gameConfig, e2eGroup, longRun});
            });
            test('member of a team of three disconnecting leaves it and keeps the others', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestTeamsMembers.runThreeMembersDisconnectTest({page, secondPage, screenshots, gameConfig, e2eGroup, longRun});
            });
            test('member leaving a team of two disbands it', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestTeamsMembers.runTwoPlayersLeaveTest({page, secondPage, screenshots, gameConfig, e2eGroup, longRun});
            });
            test('owner removing the only member disbands the team', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestTeamsMembers.runOwnerRemovesOnlyMemberTest({page, secondPage, screenshots, gameConfig, e2eGroup, longRun});
            });
            test('member of a team of three accepting another invite keeps the server running', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestTeamsMembers.runThirdMemberSwitchTest({page, secondPage, screenshots, gameConfig, e2eGroup, longRun});
            });
            test('leave from a player with no team changes nothing', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestTeamsMembers.runNoTeamLeaveTest({page, secondPage, screenshots, gameConfig, e2eGroup, longRun});
            });
            test('member reload closes the owner box and no team is restored after new logins', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestTeamsMembers.runReloadAndReloginTest({page, secondPage, screenshots, gameConfig, e2eGroup, longRun});
            });
            test('rejected, accepted, entered, left and disbanded lines are stored with the teams type', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestTeamsMembers.runStoredLinesTest({page, secondPage, screenshots, gameConfig, e2eGroup, longRun});
            });
        });
    }

}

TestTeamsMembers.run();
