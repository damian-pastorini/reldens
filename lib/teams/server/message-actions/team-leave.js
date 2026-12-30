/**
 *
 * Reldens - TeamLeave
 *
 * Handles player leaving or being removed from a team.
 * Manages team disbanding when conditions are met and broadcasts updates to remaining members. A leave with no remove
 * ID (a disconnect, or a member accepting the invite of another team) removes the leaving member itself, the owner
 * leaving with no remove ID or removing its own ID disbands the team. The members playing on other servers count as
 * team members, are removed as remote players, and the leave (with the login count and the membership ID of the
 * removed player as this server knows them, also when it leaves the team with one member, so each server ends its copy
 * only when it still holds that membership) or the owner disband (with the ones of the owner) is sent to their
 * servers; a leave that leaves this server without local members nor pending arrivals drops its team copy (unless a
 * listener stopped the local update); the leave or disband is sent also when a reldens.beforeTeamDisband listener
 * stops the local disband or the local update (the players removed here already left, so their servers must know). A
 * local disband deletes the stored team before its leave is sent, so a team join accepted while that request waits
 * creates a new team instead of reusing the emptied one. Two members can leave at the same moment, each leave waits for
 * its chat lines to be saved: a member that left during that wait is skipped, and the player left alone leaves too.
 *
 */

const { TeamUpdatesHandler } = require('../team-updates-handler');
const { TeamMemberSession } = require('../team-member-session');
const { TeamsConst } = require('../../constants');
const { Logger, sc } = require('@reldens/utils');

/**
 * @typedef {import('../../../rooms/server/state').PlayerState} PlayerState
 * @typedef {import('../../../rooms/server/scene').RoomScene} RoomScene
 * @typedef {import('../plugin').TeamsPlugin} TeamsPlugin
 * @typedef {import('../team').Team} Team
 */
class TeamLeave
{

    /**
     * @param {Object} data
     * @param {RoomScene} room
     * @param {PlayerState} playerSchema
     * @param {TeamsPlugin} teamsPlugin
     * @returns {Promise<boolean>}
     */
    static async fromMessage(data, room, playerSchema, teamsPlugin)
    {
        await teamsPlugin.events.emit('reldens.teamLeave', {data, room, playerSchema, teamsPlugin});
        let singleRemoveId = sc.get(data, 'remove', false);
        let isTeamOwner = playerSchema.player_id === playerSchema.currentTeam;
        if(TeamsConst.ACTIONS.TEAM_REMOVE === data.act){
            if(!isTeamOwner){
                Logger.error('Team remove failed, player "'+playerSchema.playerName+'" not allowed.');
                return false;
            }
            if(!singleRemoveId){
                Logger.error('Team remove failed, missing single remove ID.', data);
                return false;
            }
            let removingTeam = teamsPlugin.teams[playerSchema.currentTeam];
            if(
                !removingTeam
                || -1 === removingTeam.serversSync.fetchMemberIds(removingTeam).indexOf(String(singleRemoveId))
            ){
                Logger.error('Team remove failed, player "'+singleRemoveId+'" is not a team member.');
                return false;
            }
        }
        if(TeamsConst.ACTIONS.TEAM_LEAVE === data.act){
            singleRemoveId = isTeamOwner ? false : playerSchema.player_id;
        }
        return await this.execute(room, playerSchema, teamsPlugin, singleRemoveId);
    }

    /**
     * @param {RoomScene} room
     * @param {PlayerState} playerSchema
     * @param {TeamsPlugin} teamsPlugin
     * @param {number|string|boolean} singleRemoveId
     * @returns {Promise<boolean>}
     */
    static async execute(room, playerSchema, teamsPlugin, singleRemoveId)
    {
        let teamId = playerSchema.currentTeam;
        if(!teamId){
            return false;
        }
        let currentTeam = teamsPlugin.teams[teamId];
        if(!currentTeam){
            Logger.error('Player "'+playerSchema.player_id+'" current team "'+teamId+'" not found.');
            playerSchema.currentTeam = false;
            return false;
        }
        // @NOTE: the way this works is by making the clients leave the team and then updating the remaining players.
        let playerIds = currentTeam.serversSync.fetchMemberIds(currentTeam);
        let remoteServersUrls = currentTeam.serversSync.fetchGroupServersUrls(currentTeam);
        let removeId = singleRemoveId || (playerSchema.player_id === teamId ? false : playerSchema.player_id);
        let isOwnerDisbanding = !removeId || String(removeId) === String(teamId);
        let leavingSession = TeamMemberSession.fetchSession(currentTeam, String(isOwnerDisbanding ? teamId : removeId));
        let areLessPlayerThanRequired = 2 >= playerIds.length;
        let removeByKeys = isOwnerDisbanding || areLessPlayerThanRequired ? playerIds : [removeId];
        for(let playerId of removeByKeys){
            if(!sc.hasOwn(currentTeam.players, playerId)){
                await currentTeam.serversSync.removeSinglePlayer(currentTeam, playerId);
                continue;
            }
            await TeamUpdatesHandler.sendTeamLeft(
                currentTeam.clients[playerId],
                currentTeam.owner.player_id,
                async (sendUpdate) => await teamsPlugin.events.emit('reldens.teamLeaveBeforeSendUpdate', {
                    playerId,
                    sendUpdate,
                    currentTeam,
                    isOwnerDisbanding,
                    areLessPlayerThanRequired,
                    singleRemoveId: removeId,
                    room,
                    playerSchema,
                    teamsPlugin
                })
            );
            if(!sc.hasOwn(currentTeam.players, playerId)){
                continue;
            }
            let leavingPlayerName = currentTeam.players[playerId].playerName;
            currentTeam.serversSync.endMembership(currentTeam, playerId, sc.get(currentTeam.membershipIds, playerId, ''));
            currentTeam.leave(currentTeam.players[playerId]);
            let remainingIds = currentTeam.serversSync.fetchMemberIds(currentTeam);
            if(1 === remainingIds.length && -1 === removeByKeys.indexOf([...remainingIds].pop())){
                areLessPlayerThanRequired = true;
                removeByKeys.push(...remainingIds);
            }
            await teamsPlugin.events.emit('reldens.afterTeamLeave', {currentTeam, leavingPlayerName});
        }
        let isTeamEnd = 1 >= currentTeam.serversSync.fetchMemberIds(currentTeam).length;
        let event = {
            singleRemoveId: removeId,
            room,
            playerSchema,
            teamsPlugin,
            [isTeamEnd ? 'continueDisband' : 'continueLeave']: true
        };
        await teamsPlugin.events.emit('reldens.beforeTeamDisband', event);
        if(isTeamEnd){
            if(event.continueDisband){
                delete teamsPlugin.teams[teamId];
            }
            return await currentTeam.serversSync.sendLeave(
                remoteServersUrls,
                teamId,
                isOwnerDisbanding ? '' : removeId,
                leavingSession
            ) && event.continueDisband;
        }
        await currentTeam.serversSync.sendLeave(remoteServersUrls, teamId, removeId, leavingSession);
        if(!event.continueLeave){
            return false;
        }
        currentTeam.serversSync.dropTeamWithoutLocalPlayers(currentTeam);
        return TeamUpdatesHandler.updateTeamPlayers(currentTeam);
    }

}

module.exports.TeamLeave = TeamLeave;
