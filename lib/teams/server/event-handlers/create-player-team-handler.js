/**
 *
 * Reldens - CreatePlayerTeamHandler
 *
 * Handles rejoining players to their team when changing rooms or reconnecting.
 * Restores team membership and broadcasts updates to team members. The changing room record of the player is consumed
 * on its next player creation, so a player that left the team after the scene change is never added to it again, and
 * a player whose team was deleted while it changed the scene gets the left message, so its client closes the team box.
 * The player joins with the membership ID of its record (kept from its scene change or received with its arrival), only
 * when the team still holds that membership: a team disbanded and formed again by the same owner meanwhile is a new
 * team that never invited the player, so it gets the left message instead.
 *
 */

const { TeamUpdatesHandler } = require('../team-updates-handler');
const { TeamsConst } = require('../../constants');
const { Logger, sc } = require('@reldens/utils');

/**
 * @typedef {import('../../../rooms/server/state').PlayerState} PlayerState
 * @typedef {import('../plugin').TeamsPlugin} TeamsPlugin
 */
class CreatePlayerTeamHandler
{

    /**
     * @param {Object} client
     * @param {PlayerState} playerSchema
     * @param {TeamsPlugin} teamsPlugin
     * @returns {Promise<boolean>}
     */
    static async joinExistentTeam(client, playerSchema, teamsPlugin)
    {
        let changingRoomRecord = sc.get(teamsPlugin.teamChangingRoomPlayers, playerSchema.player_id, {});
        let teamId = sc.get(changingRoomRecord, 'teamId', false);
        delete teamsPlugin.teamChangingRoomPlayers[playerSchema.player_id];
        if(!teamId){
            //Logger.debug('Player "'+playerSchema.playerName+'" (ID "'+playerSchema.player_id+'"), is not in a team.');
            return false;
        }
        let membershipId = sc.get(changingRoomRecord, 'membershipId', '');
        let currentTeam = teamsPlugin.teams[teamId];
        if(!currentTeam || membershipId !== sc.get(currentTeam.membershipIds, playerSchema.player_id, '')){
            Logger.error('Player "'+playerSchema.player_id+'" team "'+teamId+'" not found or formed again without it.');
            playerSchema.currentTeam = false;
            client.send('*', {act: TeamsConst.ACTIONS.TEAM_LEFT, id: teamId, listener: TeamsConst.KEY});
            return false;
        }
        currentTeam.join(playerSchema, client, membershipId);
        playerSchema.currentTeam = teamId;
        TeamUpdatesHandler.updateTeamPlayers(currentTeam);
        return await currentTeam.serversSync.sendUpdate(currentTeam, teamId);
    }

}

module.exports.CreatePlayerTeamHandler = CreatePlayerTeamHandler;
