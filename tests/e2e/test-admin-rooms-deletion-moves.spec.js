/**
 *
 * Reldens - Test Admin Rooms Deletion Moves
 *
 * Tests a room deleted from the administration panel while a player in it moves to another room: the disposable room
 * copied from the house 2 (TestDataSetup, one of its change points leads to the gravity room, which takes arrivals from
 * any room and is never the default room), the player starts in it, the rooms repository delete is held
 * (LiveObjectsOverrides delay) once it started, so the player states of the room were already collected, and the player
 * walks into the gravity room and saves that move while the delete waits: once the delete ends the player keeps the
 * gravity room and its position, never the default room with the gravity room coordinates (ISSUE #545, PR #385 review
 * comment 4744111630).
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { AdminPanelSession } = require('./helpers/admin-panel-session');
const { E2eSeedAndRestoreApi } = require('./helpers/e2e-seed-and-restore-api');
const { SecurityApi } = require('./helpers/security-api');
const { Login } = require('./helpers/login');
const { Navigation } = require('./helpers/navigation');
const { TestDataSetup } = require('./helpers/test-data-setup');
const { TimeConstants } = require('./helpers/time-constants');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestAdminRoomsDeletionMoves
{

    static ROOM_NAME = TestDataSetup.disposableRoomName(TestDataSetup.MOVED_ROOM_KEY);
    static NEXT_ROOM_NAME = 'reldens-gravity';
    static ACTIVE_PLAYERS_WARNING = 'This room has players in it right now.';
    static BANNER_COUNT = '.room-active-players-banner .count-value';
    static DELETE_HOLD_MS = 8000;
    static DELETE_CALLS_PATH = '/api/e2e/live-objects/room-method-failures?callsKey=entity.rooms&methodKey=delete';

    static async holdDeleteWithPlayerInRoom(context, roomId)
    {
        let {page, gameConfig, e2eGroup, longRun} = context;
        let playerFilters = {player_id: await E2eSeedAndRestoreApi.fetchRowId(gameConfig, 'players', {name: gameConfig.e2ePlayerName})};
        await E2eSeedAndRestoreApi.updateWithPreserve(gameConfig, e2eGroup, 'playersState', playerFilters, {room_id: roomId});
        let clientPage = (await Login.openClientPage(page, gameConfig)).clientPage;
        await Login.loginAndStartGame(
            clientPage,
            gameConfig.e2eUsername,
            gameConfig.e2ePassword,
            gameConfig.e2ePlayerName,
            longRun,
            false,
            TestAdminRoomsDeletionMoves.ROOM_NAME
        );
        expect(
            (await E2eSeedAndRestoreApi.fetchPlayerState(gameConfig, gameConfig.e2ePlayerName)).room_id,
            'The stored state of the player is in the room to delete, so the delete collects it'
        ).toBe(roomId);
        let held = await SecurityApi.request(gameConfig, 'POST', '/api/e2e/live-objects/entity-method-override', {
            group: e2eGroup,
            entityKey: 'rooms',
            methodKey: 'delete',
            delayMs: TestAdminRoomsDeletionMoves.DELETE_HOLD_MS
        });
        expect(held.methodKey, 'The rooms delete is held: '+held.error).toBe('delete');
        await AdminPanelSession.loginAsAdmin(page, gameConfig, longRun);
        await page.goto(AdminPanelSession.adminPath(gameConfig)+'/rooms/view?id='+roomId);
        await page.locator(TestAdminRoomsDeletionMoves.BANNER_COUNT).waitFor({timeout: TimeConstants.SERVER_RESPONSE});
        await AdminPanelSession.confirmViewDelete(page, longRun, TestAdminRoomsDeletionMoves.ACTIVE_PLAYERS_WARNING);
        await expect.poll(
            async () => (await SecurityApi.request(gameConfig, 'GET', TestAdminRoomsDeletionMoves.DELETE_CALLS_PATH)).called,
            {message: 'The held delete started, so the player states of the room were collected', timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(1);
        return clientPage;
    }

    static async runMovedDuringDeleteTest(context)
    {
        let {gameConfig} = context;
        let nextRoomName = TestAdminRoomsDeletionMoves.NEXT_ROOM_NAME;
        let roomId = await E2eSeedAndRestoreApi.fetchRowId(gameConfig, 'rooms', {name: TestAdminRoomsDeletionMoves.ROOM_NAME});
        let clientPage = await TestAdminRoomsDeletionMoves.holdDeleteWithPlayerInRoom(context, roomId);
        await Login.moveThroughChangePoint(clientPage, gameConfig, TestAdminRoomsDeletionMoves.ROOM_NAME, nextRoomName, gameConfig.e2ePlayerName);
        await Navigation.waitForRoom(clientPage, nextRoomName, TimeConstants.ROOM_TRANSITION);
        let nextRoomId = await E2eSeedAndRestoreApi.fetchRowId(gameConfig, 'rooms', {name: nextRoomName});
        let movedState = {};
        await expect.poll(async () => {
            movedState = await E2eSeedAndRestoreApi.fetchPlayerState(gameConfig, gameConfig.e2ePlayerName);
            return movedState.room_id;
        }, {message: 'The player saves its move to the next room', timeout: TimeConstants.SERVER_RESPONSE}).toBe(nextRoomId);
        let roomFilters = {id: roomId};
        expect((await E2eSeedAndRestoreApi.loadRows(gameConfig, 'rooms', roomFilters)).length, 'The move is saved during the delete')
            .toBe(1);
        await expect.poll(
            async () => (await E2eSeedAndRestoreApi.loadRows(gameConfig, 'rooms', roomFilters)).length,
            {message: 'The held delete ends', timeout: TestAdminRoomsDeletionMoves.DELETE_HOLD_MS + TimeConstants.SERVER_RESPONSE}
        ).toBe(0);
        let storedState = await E2eSeedAndRestoreApi.fetchPlayerState(gameConfig, gameConfig.e2ePlayerName);
        expect(
            [storedState.room_id, storedState.x, storedState.y],
            'The player that moved to another room during the delete keeps that room and its position'
        ).toEqual([movedState.room_id, movedState.x, movedState.y]);
    }

    static run()
    {
        test.describe('Admin Rooms Deletion Moves', () => {
            test('a player that moves to another room while its room is deleted keeps that room and its position', async ({ page, gameConfig, e2eGroup, longRun }) => {
                await TestAdminRoomsDeletionMoves.runMovedDuringDeleteTest({page, gameConfig, e2eGroup, longRun});
            });
        });
    }

}

TestAdminRoomsDeletionMoves.run();
