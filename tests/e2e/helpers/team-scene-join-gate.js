/**
 *
 * Reldens - Team Scene Join Gate
 *
 * Holds the join of a team member to the forest after it hits the town change point to the forest (the matchmake route
 * of its page waits for the gate), so a test changes its team while the member changes the scene; the release opens the
 * gate and waits for the member in the forest and for its team updates.
 *
 */

const { expect } = require('@playwright/test');
const { TeamSteps } = require('./team-steps');
const { RoomObjectsApi } = require('./room-objects-api');
const { Navigation } = require('./navigation');
const { Login } = require('./login');
const { TimeConstants } = require('./time-constants');

class TeamSceneJoinGate
{

    static async holdForestJoin(gameConfig, owner, member)
    {
        let joinGate = {isHeld: true};
        await member.page.route('**/matchmake/*/'+Login.FOREST_ROOM_NAME, async (route) => {
            await expect.poll(() => joinGate.isHeld, {timeout: TimeConstants.ROOM_TRANSITION}).toBe(false);
            await route.continue();
        });
        let placed = await RoomObjectsApi.placePlayerOnChangePoint(member.page, gameConfig, Login.TOWN_ROOM_NAME, Login.FOREST_ROOM_NAME);
        expect(placed.position, 'The member is placed on the change point to the forest: '+placed.error).toBeTruthy();
        await TeamSteps.expectTeams(gameConfig, [[owner.playerId, [owner.playerId]]], 'The member is out of the team while it changes the scene');
        return joinGate;
    }

    static async releaseForestJoin(joinGate, member)
    {
        joinGate.isHeld = false;
        await Navigation.waitForRoom(member.page, Login.FOREST_ROOM_NAME, TimeConstants.ROOM_TRANSITION);
        await member.page.waitForTimeout(TeamSteps.SETTLE_MS);
    }

}

module.exports.TeamSceneJoinGate = TeamSceneJoinGate;
