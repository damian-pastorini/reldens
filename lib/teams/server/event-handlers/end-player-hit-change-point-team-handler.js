/**
 *
 * Reldens - EndPlayerHitChangePointTeamHandler
 *
 * Handles team membership preservation when a player changes rooms.
 * Stores team information temporarily to allow rejoining after room transition, with the membership ID of the player,
 * so its join after the transition continues the same membership, and its login count and team data, so the member is
 * still counted and listed to the other servers while it changes the scene. A record never claimed by a scene join
 * within TeamsConst.SYNC.ARRIVAL_TIMEOUT_MS (a client closed between both scenes) is dropped like an unclaimed
 * arrival (TeamArrivals.dropUnclaimedArrival), so that member leaves the team like on a logout, and an expired record
 * of the owner disbands the team like an owner logout.
 *
 */

const { PlayersDataMapper } = require('../players-data-mapper');
const { TeamsConst } = require('../../constants');
const { sc } = require('@reldens/utils');

/**
 * @typedef {import('../../../rooms/server/state').PlayerState} PlayerState
 * @typedef {import('../plugin').TeamsPlugin} TeamsPlugin
 */
class EndPlayerHitChangePointTeamHandler
{

    /**
     * @param {PlayerState} playerSchema
     * @param {TeamsPlugin} teamsPlugin
     * @returns {Promise<boolean>}
     */
    static async savePlayerTeam(playerSchema, teamsPlugin)
    {
        let teamId = playerSchema.currentTeam;
        if(!teamId){
            return false;
        }
        let team = teamsPlugin.teams[teamId];
        let changingRoomRecord = {
            teamId,
            loginCount: PlayersDataMapper.fetchLoginCount(playerSchema),
            membershipId: sc.get(team.membershipIds, playerSchema.player_id, ''),
            playerData: PlayersDataMapper.fetchPlayerData(playerSchema, team.sharedProperties),
            leavingPlayerSessionId: playerSchema.sessionId
        };
        teamsPlugin.teamChangingRoomPlayers[playerSchema.player_id] = changingRoomRecord;
        team.leave(playerSchema);
        let arrivals = team.serversSync.arrivals;
        setTimeout(
            async () => await arrivals.dropUnclaimedArrival(playerSchema.player_id, team, changingRoomRecord),
            TeamsConst.SYNC.ARRIVAL_TIMEOUT_MS
        ).unref();
    }

}

module.exports.EndPlayerHitChangePointTeamHandler = EndPlayerHitChangePointTeamHandler;
