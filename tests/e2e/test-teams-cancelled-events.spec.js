/**
 *
 * Reldens - Test Teams Cancelled Events
 *
 * Tests the team flows when a server listener cancels one of their events (TeamSteps.cancelEvent sets the event flag
 * false for the group, the events are server wide so the spec runs in the exclusive group, TeamSteps records the room
 * messages and the chat of every client): a cancelled team invite start sends no invite and keeps none pending; a
 * cancelled team creation forms no team and the invite is already consumed; a cancelled team join does not add the
 * player to the existing team; a cancelled team players update keeps the joined player in the server team but sends no
 * team update and no accepted line; a cancelled team disband keeps the team of the owner, with no players, in the
 * server; the cancelled create and the create before a cancelled join (the join to that team none) emit only their
 * reldens.beforeInviteAcceptedTeamCreate once, never the arrival reldens.beforeTeamCreate (ISSUE #596), the owner
 * disband its reldens.beforeTeamDisband once (ISSUE #595), and a member leave that
 * keeps a team of three emits reldens.beforeTeamDisband once with continueLeave and the leaving member. A team invite
 * or answer that must send nothing is read once the scene room finished that message (MessageActionsSteps) and the
 * rooms of the players that would get the messages answered a ping (ChatSteps.pingRooms). The clan cases are in
 * test-clans-cancelled-events.spec.js.
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { TeamSteps } = require('./helpers/team-steps');
const { ChatSteps } = require('./helpers/chat-steps');
const { RoomMessagesRecorder } = require('./helpers/room-messages-recorder');
const { MessageActionsSteps } = require('./helpers/message-actions-steps');
const { ServerEventsApi } = require('./helpers/server-events-api');
const { Login } = require('./helpers/login');
const { TimeConstants } = require('./helpers/time-constants');
const { TeamsConst } = require('../../lib/teams/constants');
const { ChatConst } = require('../../lib/chat/constants');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestTeamsCancelledEvents
{

    static CREATE_EVENT = 'reldens.beforeInviteAcceptedTeamCreate';
    static CREATE_EVENTS = [TestTeamsCancelledEvents.CREATE_EVENT, 'reldens.beforeTeamCreate'];
    static DISBAND_EVENT = 'reldens.beforeTeamDisband';

    static async enter(context, eventName, flagKey, playersCount = 2)
    {
        test.setTimeout(TimeConstants.forLongRun(TimeConstants.GAME_START * (playersCount + 2), context.longRun));
        let players = await TeamSteps.enterPlayers(context, playersCount);
        await TeamSteps.cancelEvent(context, eventName, flagKey);
        return players;
    }

    static async inviteAndAccept(context, owner, invited)
    {
        await TeamSteps.invite(owner, invited);
        await TeamSteps.waitForInvite(context.gameConfig, owner, invited);
        await TestTeamsCancelledEvents.sendHandled(context, invited, TeamsConst.ACTIONS.TEAM_ACCEPTED, async () => {
            await TeamSteps.answer(invited, owner, TeamSteps.ACCEPT);
        }, [owner, invited]);
    }

    static async sendHandled(context, sender, act, sendMessage, receivers)
    {
        await MessageActionsSteps.sendRoomHandled(context, sender.page, [sender.sessionId], [act], 1, sendMessage);
        await ChatSteps.pingRooms(receivers.map(receiver => receiver.page));
    }

    static async fetchPendingInvites(gameConfig, owner)
    {
        return (await TeamSteps.fetchState(gameConfig)).pendingInvites[owner.playerId] || [];
    }

    static async runInviteStartCancelledTest(context)
    {
        let players = await TestTeamsCancelledEvents.enter(context, 'reldens.tryTeamStart', 'continueStart');
        await TestTeamsCancelledEvents.sendHandled(context, players[0], TeamsConst.ACTIONS.TEAM_INVITE, async () => {
            await TeamSteps.invite(players[0], players[1]);
        }, [players[1]]);
        expect(await TeamSteps.fetchMessages(players[1], TeamsConst.ACTIONS.TEAM_INVITE), 'No invite is sent')
            .toEqual([]);
        expect(
            await TestTeamsCancelledEvents.fetchPendingInvites(context.gameConfig, players[0]),
            'No invite is pending'
        ).toEqual([]);
    }

    static async leaveAndExpectDisbandRecorded(context, leavingPlayer, eventData, message)
    {
        await TestTeamsCancelledEvents.sendHandled(context, leavingPlayer, TeamsConst.ACTIONS.TEAM_LEAVE, async () => {
            await RoomMessagesRecorder.sendMessage(leavingPlayer.page, {act: TeamsConst.ACTIONS.TEAM_LEAVE});
        }, []);
        expect(
            await ServerEventsApi.fetchRecorded(context, TestTeamsCancelledEvents.DISBAND_EVENT),
            message
        ).toEqual([[eventData]]);
    }

    static async runTeamCreateCancelledTest(context)
    {
        let players = await TestTeamsCancelledEvents.enter(
            context,
            TestTeamsCancelledEvents.CREATE_EVENT,
            'continueBeforeCreate'
        );
        await ServerEventsApi.record(context, TestTeamsCancelledEvents.CREATE_EVENTS);
        await TestTeamsCancelledEvents.inviteAndAccept(context, players[0], players[1]);
        await TeamSteps.expectTeams(context.gameConfig, [], 'No team is formed');
        expect(
            await TestTeamsCancelledEvents.fetchPendingInvites(context.gameConfig, players[0]),
            'The invite is consumed'
        ).toEqual([]);
        expect(
            await ServerEventsApi.fetchRecordedByEvent(context, TestTeamsCancelledEvents.CREATE_EVENTS, () => true),
            'The cancelled team create emits only its invite accepted before create, once (ISSUE #596)'
        ).toEqual([[[{teamProps: 'object', teamsPlugin: 'object', continueBeforeCreate: false}]], []]);
    }

    static async runTeamJoinCancelledTest(context)
    {
        test.setTimeout(TimeConstants.forLongRun(TimeConstants.GAME_START * 5, context.longRun));
        let players = await TeamSteps.enterPlayers(context, 3);
        await ServerEventsApi.record(context, TestTeamsCancelledEvents.CREATE_EVENTS);
        await TeamSteps.formTeam(context.gameConfig, players[0], [players[2]]);
        await TeamSteps.cancelEvent(context, 'reldens.beforeTeamJoin', 'continueBeforeJoin');
        await TestTeamsCancelledEvents.inviteAndAccept(context, players[0], players[1]);
        await TeamSteps.expectTeams(
            context.gameConfig,
            [[players[0].playerId, TeamSteps.sortedIds([players[0], players[2]])]],
            'The player is not added to the team'
        );
        expect(await TeamSteps.fetchMessages(players[1], TeamsConst.ACTIONS.TEAM_UPDATE), 'No update for the player')
            .toEqual([]);
        expect(
            await ServerEventsApi.fetchRecordedByEvent(context, TestTeamsCancelledEvents.CREATE_EVENTS, () => true),
            'The team create emits only its invite accepted before create, once, and the join to that team none'
                +' (ISSUE #596)'
        ).toEqual([[[{teamProps: 'object', teamsPlugin: 'object', continueBeforeCreate: true}]], []]);
    }

    static async runPlayersUpdateCancelledTest(context)
    {
        let players = await TestTeamsCancelledEvents.enter(
            context,
            'reldens.beforeTeamUpdatePlayers',
            'continueBeforeJoinUpdate'
        );
        await TestTeamsCancelledEvents.inviteAndAccept(context, players[0], players[1]);
        await TeamSteps.expectTeams(
            context.gameConfig,
            [[players[0].playerId, TeamSteps.sortedIds(players)]],
            'The joined player is in the server team'
        );
        for(let player of players){
            expect(await TeamSteps.fetchMessages(player, TeamsConst.ACTIONS.TEAM_UPDATE), 'No team update').toEqual([]);
        }
        expect(await ChatSteps.fetchTexts(players[0].page, ChatConst.TYPES.TEAMS), 'No accepted line').toEqual([]);
    }

    static async runDisbandCancelledTest(context)
    {
        let players = await TestTeamsCancelledEvents.enter(
            context,
            TestTeamsCancelledEvents.DISBAND_EVENT,
            'continueDisband'
        );
        await TeamSteps.formTeam(context.gameConfig, players[0], [players[1]]);
        await ServerEventsApi.record(context, [TestTeamsCancelledEvents.DISBAND_EVENT]);
        await TestTeamsCancelledEvents.leaveAndExpectDisbandRecorded(
            context,
            players[0],
            {
                singleRemoveId: false,
                room: 'roomName:'+Login.TOWN_ROOM_NAME,
                playerSchema: 'sessionId:'+players[0].sessionId,
                teamsPlugin: 'object',
                continueDisband: false
            },
            'The owner disband emits its before disband once (ISSUE #595)'
        );
        await TeamSteps.expectTeams(context.gameConfig, [[players[0].playerId, []]], 'The team is not deleted');
    }

    static async runMemberLeaveKeepsTeamTest(context)
    {
        test.setTimeout(TimeConstants.forLongRun(TimeConstants.GAME_START * 5, context.longRun));
        let players = await TeamSteps.enterPlayers(context, 3);
        await TeamSteps.formTeam(context.gameConfig, players[0], players.slice(1));
        await ServerEventsApi.record(context, [TestTeamsCancelledEvents.DISBAND_EVENT]);
        await TestTeamsCancelledEvents.leaveAndExpectDisbandRecorded(
            context,
            players[2],
            {
                singleRemoveId: String(players[2].playerId),
                room: 'roomName:'+Login.TOWN_ROOM_NAME,
                playerSchema: 'sessionId:'+players[2].sessionId,
                teamsPlugin: 'object',
                continueLeave: true
            },
            'The member leave that keeps the team emits the before disband once with continueLeave (ISSUE #595)'
        );
        await TeamSteps.expectTeams(
            context.gameConfig,
            [[players[0].playerId, TeamSteps.sortedIds(players.slice(0, 2))]],
            'The team keeps the owner and the other member'
        );
    }

    static run()
    {
        test.describe('Teams Cancelled Events', () => {
            test('cancelled invite start sends no invite and keeps none pending', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestTeamsCancelledEvents.runInviteStartCancelledTest(
                    {page, secondPage, screenshots, gameConfig, e2eGroup, longRun}
                );
            });
            test('cancelled team creation forms no team and consumes the invite', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestTeamsCancelledEvents.runTeamCreateCancelledTest(
                    {page, secondPage, screenshots, gameConfig, e2eGroup, longRun}
                );
            });
            test('cancelled join does not add the player to the team', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestTeamsCancelledEvents.runTeamJoinCancelledTest(
                    {page, secondPage, screenshots, gameConfig, e2eGroup, longRun}
                );
            });
            test('cancelled players update sends no update and no accepted line', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestTeamsCancelledEvents.runPlayersUpdateCancelledTest(
                    {page, secondPage, screenshots, gameConfig, e2eGroup, longRun}
                );
            });
            test('cancelled disband keeps the team in the server', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestTeamsCancelledEvents.runDisbandCancelledTest(
                    {page, secondPage, screenshots, gameConfig, e2eGroup, longRun}
                );
            });
            test('a member leave that keeps the team emits the before disband once with continueLeave', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestTeamsCancelledEvents.runMemberLeaveKeepsTeamTest(
                    {page, secondPage, screenshots, gameConfig, e2eGroup, longRun}
                );
            });
        });
    }

}

TestTeamsCancelledEvents.run();
