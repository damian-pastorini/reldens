/**
 *
 * Reldens - Team Scene Join Gate
 *
 * Holds the join of a team member to its next room after it hits the change point of its room to that room (the town
 * to the forest by default; the matchmake route of its page waits for the gate), so a test changes its team while the
 * member changes the scene (the held member, also the owner, is out of the listed team players meanwhile); the release
 * opens the gate, waits for the member in the next room with its own player created in the scene (a change point hit
 * before that crashes the client reconnect, ISSUE #563) and polls the teams until they are the expected ones. The scene
 * change record of a held member whose client closes (a page reload) is expired by capturing its
 * TeamsConst.SYNC.ARRIVAL_TIMEOUT_MS timer and firing it (TeamArrivalTimerProbe, ISSUE #561); the same capture and fire
 * drive the record of a pending team arrival.
 *
 */

const { expect } = require('@playwright/test');
const { TeamSteps } = require('./team-steps');
const { RoomObjectsApi } = require('./room-objects-api');
const { SecurityApi } = require('./security-api');
const { Navigation } = require('./navigation');
const { Login } = require('./login');
const { TimeConstants } = require('./time-constants');

class TeamSceneJoinGate
{

    static async holdForestJoin(gameConfig, owner, member, stayingMembers = [], roomName = Login.TOWN_ROOM_NAME, nextRoomName = Login.FOREST_ROOM_NAME)
    {
        let joinGate = {isHeld: true, nextRoomName};
        await member.page.route('**/matchmake/*/'+nextRoomName, async (route) => {
            await expect.poll(() => joinGate.isHeld, {timeout: TimeConstants.ROOM_TRANSITION}).toBe(false);
            await route.continue();
        });
        let placed = await RoomObjectsApi.placePlayerOnChangePoint(member.page, gameConfig, roomName, nextRoomName);
        expect(placed.position, 'The member is placed on the change point to '+nextRoomName+': '+placed.error).toBeTruthy();
        await TeamSteps.expectTeams(
            gameConfig,
            [[owner.playerId, TeamSteps.sortedIds([owner, ...stayingMembers].filter(player => member !== player))]],
            'The member is out of the team players while it changes the scene'
        );
        return joinGate;
    }

    static async releaseForestJoin(joinGate, member, gameConfig, expectedTeams, message)
    {
        joinGate.isHeld = false;
        await Navigation.waitForRoom(member.page, joinGate.nextRoomName, TimeConstants.ROOM_TRANSITION);
        await member.page.waitForFunction(
            () => Boolean(window.reldens.activeRoomEvents.getActiveScene()?.player?.players?.[window.reldens.activeRoomEvents.room?.sessionId]),
            null,
            {timeout: TimeConstants.SCENE_LOAD}
        );
        await TeamSteps.expectTeams(gameConfig, expectedTeams, message);
    }

    static async captureRecord(serverConfig, player, message)
    {
        let captured = await SecurityApi.request(serverConfig, 'POST', '/api/e2e/teams/arrival-timer/capture', {playerId: player.playerId});
        expect(captured.captured, message+': '+captured.error).toBe(true);
    }

    static async fireRecord(serverConfig, player, message)
    {
        let fired = await SecurityApi.request(serverConfig, 'POST', '/api/e2e/teams/arrival-timer/fire', {playerId: player.playerId});
        expect(fired.fired, message+': '+fired.error).toBe(true);
        return fired;
    }

    static async expireHeldRecord(serverConfig, member, joinGate)
    {
        await TeamSceneJoinGate.captureRecord(serverConfig, member, 'The scene change record of the held member is captured');
        await member.page.reload();
        joinGate.isHeld = false;
        await TeamSceneJoinGate.fireRecord(serverConfig, member, 'The scene change record timer fires without a scene join');
    }

}

module.exports.TeamSceneJoinGate = TeamSceneJoinGate;
