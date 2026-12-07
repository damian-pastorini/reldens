/**
 *
 * Reldens - Test Chat System
 *
 * Tests the system chat lines and the stored chat rows of the group players (ChatSteps, the join and leave broadcasts
 * changed for the group before the logins): with broadcast_join on the first player sees the second player joined line
 * and with it off sees none, and the client joined messages the second player sends again add no line and no row; with
 * broadcast_leave on the first player sees the second player left line when it
 * disconnects and with it off sees none; and a room, a global and a private message are stored with their type, the
 * room of the sender and the private recipient (sent with a cooldown of 0). The lines are read once the scene room
 * handled the client joined messages (counted from after a ping of the first player, so its own one is not counted) or
 * once the second player has no chat room session left (the chat room sends the left line before it removes the
 * session), and once the rooms of the first player answered a ping (ChatSteps.pingRooms).
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { ChatSteps } = require('./helpers/chat-steps');
const { E2eSeedAndRestoreApi } = require('./helpers/e2e-seed-and-restore-api');
const { Login } = require('./helpers/login');
const { LoginServerApi } = require('./helpers/login-server-api');
const { DeathObserverSteps } = require('./helpers/death-observer-steps');
const { MessageActionsSteps } = require('./helpers/message-actions-steps');
const { TimeConstants } = require('./helpers/time-constants');
const { ChatConst } = require('../../lib/chat/constants');
const { GameConst } = require('../../lib/game/constants');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestChatSystem
{

    static JOIN_PATH = 'server/chat/messages/broadcast_join';
    static LEAVE_PATH = 'server/chat/messages/broadcast_leave';
    static REPEATED_JOINED_COUNT = 3;

    static async enterFirst(context, configValues = {})
    {
        test.setTimeout(TimeConstants.forLongRun(TimeConstants.GAME_START * 3, context.longRun));
        await E2eSeedAndRestoreApi.overrideConfigs(context.gameConfig, context.e2eGroup, configValues);
        await Login.loginRootPlayer(context.page, context.gameConfig, context.longRun);
        await ChatSteps.recordChat(context.page);
    }

    static async fetchSystemLines(page, snippet)
    {
        return (await ChatSteps.fetchChat(page)).filter(
            message => ChatConst.TYPES.SYSTEM === message[ChatConst.TYPES.KEY] && snippet === message[ChatConst.MESSAGE.KEY]
        ).map(message => message[ChatConst.MESSAGE.DATA.KEY][ChatConst.MESSAGE.DATA.PLAYER_NAME]);
    }

    static async sendJoinedHandled(context, sessionIds, sendJoined, sentCount)
    {
        await ChatSteps.pingRooms([context.page]);
        await MessageActionsSteps.sendRoomHandled(
            context,
            context.page,
            sessionIds,
            [GameConst.CLIENT_JOINED],
            sentCount,
            sendJoined
        );
        await ChatSteps.pingRooms([context.page]);
    }

    static async runJoinLineTest(context, broadcastJoin, expectedNames)
    {
        await TestChatSystem.enterFirst(context, {[TestChatSystem.JOIN_PATH]: broadcastJoin});
        await TestChatSystem.sendJoinedHandled(
            context,
            [],
            async () => await Login.loginRootPlayer(context.secondPage, context.gameConfig, context.longRun, '2'),
            1
        );
        expect(await TestChatSystem.fetchSystemLines(context.page, ChatConst.SNIPPETS.JOINED_ROOM), 'The joined lines')
            .toEqual(expectedNames);
    }

    static async runRepeatedJoinedMessagesTest(context)
    {
        await TestChatSystem.runJoinLineTest(context, true, [context.gameConfig.e2ePlayerName2]);
        let playerId = await E2eSeedAndRestoreApi.fetchRowId(context.gameConfig, 'players', {name: context.gameConfig.e2ePlayerName2});
        let fetchJoinedRows = async () => (await E2eSeedAndRestoreApi.loadRows(context.gameConfig, 'chat', {
            player_id: playerId,
            message_type: ChatConst.TYPES.JOINED
        })).length;
        let joinedRowsBefore = await fetchJoinedRows();
        let secondSessionId = await DeathObserverSteps.fetchSessionId(context.secondPage);
        await TestChatSystem.sendJoinedHandled(context, [secondSessionId], async () => {
            for(let sentCount = 0; sentCount < TestChatSystem.REPEATED_JOINED_COUNT; sentCount++){
                await ChatSteps.sendRaw(context.secondPage, {act: GameConst.CLIENT_JOINED});
            }
        }, TestChatSystem.REPEATED_JOINED_COUNT);
        expect(
            await TestChatSystem.fetchSystemLines(context.page, ChatConst.SNIPPETS.JOINED_ROOM),
            'The repeated client joined messages add no joined line'
        ).toEqual([context.gameConfig.e2ePlayerName2]);
        expect(await fetchJoinedRows(), 'The repeated client joined messages store no row').toBe(joinedRowsBefore);
    }

    static async runLeaveLineTest(context, broadcastLeave, expectedNames)
    {
        await TestChatSystem.enterFirst(context, {[TestChatSystem.LEAVE_PATH]: broadcastLeave});
        await Login.loginRootPlayer(context.secondPage, context.gameConfig, context.longRun, '2');
        await context.secondPage.reload();
        await expect.poll(
            async () => (await LoginServerApi.fetchActiveSessions(
                context.gameConfig,
                Login.fetchSecondPlayerConfig(context.gameConfig).e2eUsername
            )).rooms.filter(roomName => ChatConst.CHAT_GLOBAL === roomName).length,
            {message: 'The chat room ran the leave of the second player', timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(0);
        await ChatSteps.pingRooms([context.page]);
        expect(await TestChatSystem.fetchSystemLines(context.page, ChatConst.SNIPPETS.LEFT_ROOM), 'The left lines')
            .toEqual(expectedNames);
    }

    static async runStoredRowsTest(context)
    {
        await ChatSteps.setPassedCooldown(context, 0);
        await ChatSteps.enterPlayers(context);
        let playerId = await E2eSeedAndRestoreApi.fetchRowId(context.gameConfig, 'players', {name: context.gameConfig.e2ePlayerName});
        let recipientId = await E2eSeedAndRestoreApi.fetchRowId(context.gameConfig, 'players', {name: context.gameConfig.e2ePlayerName2});
        let roomId = Number((await E2eSeedAndRestoreApi.fetchPlayerState(context.gameConfig, context.gameConfig.e2ePlayerName)).room_id);
        let text = 'e2e-stored-'+Date.now();
        await ChatSteps.sendText(context.page, text);
        await ChatSteps.sendText(context.page, '#'+text);
        await ChatSteps.sendText(context.page, '@'+context.gameConfig.e2ePlayerName2+' '+text);
        await expect.poll(async () => (await E2eSeedAndRestoreApi.loadRows(context.gameConfig, 'chat', {player_id: playerId}))
            .filter(row => -1 !== String(row.message).indexOf(text))
            .map(row => [String(row.message).trim(), Number(row.message_type), Number(row.room_id), Number(row.private_player_id || 0)])
            .sort((rowA, rowB) => rowA[1] - rowB[1]), {message: 'The stored rows', timeout: TimeConstants.SERVER_RESPONSE}
        ).toEqual([
            [text, ChatConst.TYPES.MESSAGE, roomId, 0],
            [text, ChatConst.TYPES.PRIVATE, roomId, recipientId],
            [text, ChatConst.TYPES.GLOBAL, roomId, 0]
        ]);
    }

    static run()
    {
        test.describe('Chat System', () => {
            test('broadcast join on shows the joined line', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestChatSystem.runJoinLineTest({page, secondPage, screenshots, gameConfig, e2eGroup, longRun}, true, [gameConfig.e2ePlayerName2]);
            });
            test('broadcast join off shows no joined line', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestChatSystem.runJoinLineTest({page, secondPage, screenshots, gameConfig, e2eGroup, longRun}, false, []);
            });
            test('tampered repeated client joined messages add no joined line and no row', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestChatSystem.runRepeatedJoinedMessagesTest({page, secondPage, screenshots, gameConfig, e2eGroup, longRun});
            });
            test('broadcast leave on shows the left line', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestChatSystem.runLeaveLineTest({page, secondPage, screenshots, gameConfig, e2eGroup, longRun}, true, [gameConfig.e2ePlayerName2]);
            });
            test('broadcast leave off shows no left line', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestChatSystem.runLeaveLineTest({page, secondPage, screenshots, gameConfig, e2eGroup, longRun}, false, []);
            });
            test('room, global and private messages are stored with their type, room and recipient', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestChatSystem.runStoredRowsTest({page, secondPage, screenshots, gameConfig, e2eGroup, longRun});
            });
        });
    }

}

TestChatSystem.run();
