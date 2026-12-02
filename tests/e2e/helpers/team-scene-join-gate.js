/**
 *
 * Reldens - Team Scene Join Gate
 *
 * Holds the join of a team member to its next room after it hits the change point of its room to that room (the town
 * to the forest by default; the matchmake route of its page waits for the gate), so a test changes its team while the
 * member changes the scene; the release opens the gate, waits for the member in the next room with its own player
 * created in the scene (a change point hit before that crashes the client reconnect, ISSUE #563) and polls the teams
 * until they are the expected ones. The scene change record of a held member whose client closes (a page reload) is
 * expired by capturing its TeamsConst.SYNC.ARRIVAL_TIMEOUT_MS timer and firing it (TeamArrivalTimerProbe, ISSUE #561).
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
            [[owner.playerId, TeamSteps.sortedIds([owner, ...stayingMembers])]],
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

    static async expireHeldRecord(serverConfig, member, joinGate)
    {
        let captured = await SecurityApi.request(serverConfig, 'POST', '/api/e2e/teams/arrival-timer/capture', {playerId: member.playerId});
        expect(captured.captured, 'The scene change record of the held member is captured: '+captured.error).toBe(true);
        await member.page.reload();
        joinGate.isHeld = false;
        let fired = await SecurityApi.request(serverConfig, 'POST', '/api/e2e/teams/arrival-timer/fire', {playerId: member.playerId});
        expect(fired.fired, 'The scene change record timer fires without a scene join: '+fired.error).toBe(true);
    }

}

module.exports.TeamSceneJoinGate = TeamSceneJoinGate;
