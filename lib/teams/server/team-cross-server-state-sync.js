/**
 *
 * Reldens - TeamCrossServerStateSync
 *
 * Keeps a team in one state between the servers its members play on: a member moving to another server is sent there
 * ("arrive"), the members of every server are sent to the other team servers ("update") and a leave or disband too
 * ("leave", with the login count and the membership ID of the removed player, or of the owner on a disband, as the
 * sender knows them, the membership kept as ended here, a late one of another membership ignored); a failed
 * arrival drops the member from the team and sends its client the team left message. An arrival for a player already
 * in a team here, or of a membership removed here (its leave arrived first), is refused (so its sender drops it). The
 * arrival carries the membership ID of the player, kept by its pending record and its join. A pending arrival is sent as a member of this server in its
 * updates and answers, so the other servers keep this server as a team server and a leave or disband sent meanwhile
 * reaches its team copy. An arrival whose player never joins a scene here within TeamsConst.SYNC.ARRIVAL_TIMEOUT_MS (the
 * timer drops only the record it was started for, never a newer arrival of the same player), or
 * whose scene join is rejected here (reldens.sceneArrivalRejected, a busy server), drops its pending record and the
 * team copy without local members (a copy that another pending arrival still waits for is kept, also when the last
 * local member moves away), drops the remote entry this copy still had for that player from before its arrival and
 * sends the update to the local members, and sends the leave of that player to the team servers, so a team left with one
 * member ends there like on any member leave. A received leave whose login count is lower than the one this server
 * knows for that player (or for the team owner on a disband) is ignored, so the end of an outdated login elsewhere
 * never touches the newer login of the player, nor a newer team with the same ID; the login count survives the scene
 * changes (a new session ID), so a real leave or disband of the same login applies, also when this server dropped the
 * sender members after an unanswered update or never got the new session of a scene change.
 *
 */

const { GroupCrossServerStateSync } = require('./group-cross-server-state-sync');
const { Team } = require('./team');
const { TeamUpdatesHandler } = require('./team-updates-handler');
const { PlayersDataMapper } = require('./players-data-mapper');
const { TeamMemberSession } = require('./team-member-session');
const { TeamsConst } = require('../constants');
const { Logger, sc } = require('@reldens/utils');

/**
 * @typedef {import('../../rooms/server/state').PlayerState} PlayerState
 * @typedef {import('./group-cross-server-state-sync').GroupCrossServerStateSyncProps} GroupCrossServerStateSyncProps
 */
class TeamCrossServerStateSync extends GroupCrossServerStateSync
{

    /**
     * @param {GroupCrossServerStateSyncProps} props
     */
    constructor(props)
    {
        super(Object.assign({}, props, {
            groups: props.teamsPlugin.teams,
            isUpdateToAllServers: false,
            sendGroupPlayers: (team) => TeamUpdatesHandler.updateTeamPlayers(team),
            updateIntervalMs: TeamsConst.SYNC.UPDATE_INTERVAL_MS
        }));
        /** @type {Object<string, {playerSchema: PlayerState, client: Object}>} */
        this.localPlayers = {};
    }

    /**
     * @param {Team} team
     * @returns {Object<string, {serverUrl: string, data: Object}>}
     */
    mapLocalPlayers(team)
    {
        let players = super.mapLocalPlayers(team);
        let pendingArrivals = this.fetchPendingArrivals(team);
        for(let playerId of Object.keys(pendingArrivals)){
            let arrival = pendingArrivals[playerId];
            if(arrival.playerData){
                players[playerId] = {
                    serverUrl: this.serverSelfAddress,
                    loginCount: arrival.loginCount,
                    membershipId: arrival.membershipId,
                    data: arrival.playerData
                };
            }
        }
        return players;
    }

    /**
     * @param {Team} team
     * @returns {Object<string, Object>}
     */
    fetchPendingArrivals(team)
    {
        let pendingArrivals = {};
        for(let playerId of Object.keys(this.teamsPlugin.teamChangingRoomPlayers)){
            let arrival = this.teamsPlugin.teamChangingRoomPlayers[playerId];
            if(team.owner.player_id === arrival.teamId){
                pendingArrivals[playerId] = arrival;
            }
        }
        return pendingArrivals;
    }

    /**
     * @param {PlayerState} playerSchema
     * @returns {boolean}
     */
    removeLocalPlayer(playerSchema)
    {
        if(playerSchema !== this.localPlayers[playerSchema.player_id]?.playerSchema){
            return false;
        }
        delete this.localPlayers[playerSchema.player_id];
        return true;
    }

    /**
     * @param {PlayerState} playerSchema
     * @param {string} serverUrl
     * @returns {Promise<boolean>}
     */
    async moveMemberToServer(playerSchema, serverUrl)
    {
        let team = sc.get(this.teamsPlugin.teams, playerSchema.currentTeam, false);
        if(!team){
            return false;
        }
        let playerData = PlayersDataMapper.fetchPlayerData(playerSchema, team.sharedProperties);
        let moverClient = team.clients[playerSchema.player_id];
        team.leave(playerSchema);
        team.remotePlayers[playerData.player_id] = {
            serverUrl,
            loginCount: playerSchema.loginCount,
            membershipId: sc.get(team.membershipIds, playerSchema.player_id, ''),
            data: playerData
        };
        team.outdatedUpdateIds[serverUrl] = this.lastUpdateId;
        let arrivalPayload = {
            arrivingPlayerId: playerData.player_id,
            players: Object.assign(this.mapLocalPlayers(team), team.remotePlayers)
        };
        if(!(await this.sendRequest(serverUrl, TeamsConst.SYNC.ARRIVE, team.owner.player_id, arrivalPayload)).response){
            Logger.error('Team arrival not sent, the player "'+playerData.player_id+'" leaves the team.', serverUrl);
            if(1 === moverClient?.ref?.readyState){
                moverClient.send('*', {act: TeamsConst.ACTIONS.TEAM_LEFT, id: team.owner.player_id, listener: TeamsConst.KEY});
            }
            await this.removeTeamPlayer(team, String(playerData.player_id));
            return await this.sendUpdate(team, team.owner.player_id);
        }
        this.dropTeamWithoutLocalPlayers(team);
        return true;
    }

    /**
     * @param {Array<string>} serversUrls
     * @param {number|string} teamId
     * @param {number|string} playerId
     * @param {{loginCount: number, membershipId: string}} memberSession
     * @returns {Promise<boolean>}
     */
    async sendLeave(serversUrls, teamId, playerId, memberSession)
    {
        let isSent = true;
        let leavePayload = {
            playerId: String(playerId),
            loginCount: Number(sc.get(memberSession, 'loginCount', 0)),
            membershipId: String(sc.get(memberSession, 'membershipId', ''))
        };
        await this.sendToServers(serversUrls, TeamsConst.SYNC.LEAVE, teamId, leavePayload, (response, serverUrl) => {
            if(!response){
                Logger.warning('Team leave not answered.', {serverUrl, teamId, playerId});
                isSent = false;
            }
        });
        return isSent;
    }

    /**
     * @param {string} action
     * @param {string} teamId
     * @param {Object} payload
     * @returns {Promise<{isSuccess: boolean}>}
     */
    async receiveAction(action, teamId, payload)
    {
        if(TeamsConst.SYNC.UPDATE === action){
            return this.receiveUpdate(teamId, payload);
        }
        let isSuccess = false;
        if(TeamsConst.SYNC.ARRIVE === action){
            isSuccess = await this.receiveArrival(teamId, payload);
        }
        if(TeamsConst.SYNC.LEAVE === action){
            isSuccess = await this.receiveLeave(teamId, payload);
        }
        return {isSuccess};
    }

    /**
     * @param {string} teamId
     * @param {Object} payload
     * @returns {Promise<boolean>}
     */
    async receiveArrival(teamId, payload)
    {
        let arrivingPlayerId = String(sc.get(payload, 'arrivingPlayerId', ''));
        let players = sc.get(payload, 'players', false);
        if(!sc.isValidInteger(Number(arrivingPlayerId)) || 0 >= Number(arrivingPlayerId) || !sc.isObject(players)){
            return false;
        }
        let team = sc.get(this.teamsPlugin.teams, teamId, false) || await this.createRemoteTeam(teamId, players);
        if(!team){
            return false;
        }
        let arrivingEntry = sc.get(players, arrivingPlayerId, {});
        let membershipId = String(sc.get(arrivingEntry, 'membershipId', ''));
        if(sc.hasOwn(this.removedMembershipIds, membershipId)){
            Logger.info('Team arrival refused, the player membership was removed here.', arrivingPlayerId);
            this.dropTeamWithoutLocalPlayers(team);
            return false;
        }
        this.applyRemotePlayers(team, players);
        let localPlayer = sc.get(this.localPlayers, arrivingPlayerId, false);
        if(!localPlayer){
            let arrivingLoginCount = Number(sc.get(arrivingEntry, 'loginCount', 0));
            let arrival = {
                teamId: team.owner.player_id,
                loginCount: sc.isValidInteger(arrivingLoginCount) ? arrivingLoginCount : 0,
                membershipId,
                playerData: PlayersDataMapper.mapReceivedPlayerData(
                    arrivingPlayerId,
                    sc.get(arrivingEntry, 'data', false),
                    this.sharedProperties
                )
            };
            this.teamsPlugin.teamChangingRoomPlayers[arrivingPlayerId] = arrival;
            team.membershipIds[arrivingPlayerId] = membershipId;
            setTimeout(
                async () => await this.dropUnclaimedArrival(arrivingPlayerId, team, arrival),
                TeamsConst.SYNC.ARRIVAL_TIMEOUT_MS
            ).unref();
            return true;
        }
        if(localPlayer.playerSchema.currentTeam){
            Logger.info('Team arrival refused, the player is already in a team.', arrivingPlayerId);
            this.dropTeamWithoutLocalPlayers(team);
            return false;
        }
        team.join(localPlayer.playerSchema, localPlayer.client, membershipId);
        localPlayer.playerSchema.currentTeam = team.owner.player_id;
        this.queueUpdate(team, team.owner.player_id);
        return TeamUpdatesHandler.updateTeamPlayers(team);
    }

    /**
     * @param {string} arrivingPlayerId
     * @param {Team} team
     * @param {Object} arrival
     * @returns {Promise<boolean>}
     */
    async dropUnclaimedArrival(arrivingPlayerId, team, arrival)
    {
        if(arrival !== this.teamsPlugin.teamChangingRoomPlayers[arrivingPlayerId]){
            return false;
        }
        Logger.info('Team arrival not claimed by a scene join, its record is dropped.', arrivingPlayerId);
        try {
            return await this.dropArrival(arrivingPlayerId, team);
        } catch (error) {
            Logger.error('Team unclaimed arrival drop error.', arrivingPlayerId, error.message);
            return false;
        }
    }

    /**
     * @param {Object} userModel
     * @returns {Promise<boolean>}
     */
    async dropRejectedArrivals(userModel)
    {
        for(let player of sc.get(userModel, 'related_players', [])){
            let arrival = sc.get(this.teamsPlugin.teamChangingRoomPlayers, String(player.id), false);
            if(!arrival){
                continue;
            }
            Logger.info('Team arrival dropped, the player scene join was rejected.', player.id);
            await this.dropArrival(String(player.id), sc.get(this.teamsPlugin.teams, arrival.teamId, false));
        }
        return true;
    }

    /**
     * @param {string} arrivingPlayerId
     * @param {Team|boolean} team
     * @returns {Promise<boolean>}
     */
    async dropArrival(arrivingPlayerId, team)
    {
        let arrival = this.teamsPlugin.teamChangingRoomPlayers[arrivingPlayerId];
        delete this.teamsPlugin.teamChangingRoomPlayers[arrivingPlayerId];
        if(!team || team !== this.teamsPlugin.teams[team.owner.player_id]){
            return false;
        }
        let serversUrls = this.fetchGroupServersUrls(team);
        this.dropRemotePlayer(team, arrivingPlayerId);
        this.endMembership(team, arrivingPlayerId, String(sc.get(arrival, 'membershipId', '')));
        this.dropTeamWithoutLocalPlayers(team);
        if(team === this.teamsPlugin.teams[team.owner.player_id]){
            TeamUpdatesHandler.updateTeamPlayers(team);
        }
        return await this.sendLeave(serversUrls, team.owner.player_id, arrivingPlayerId, arrival);
    }

    /**
     * @param {Team} team
     */
    dropTeamWithoutLocalPlayers(team)
    {
        if(
            0 === Object.keys(team.players).length
            && 0 === Object.keys(this.fetchPendingArrivals(team)).length
            && team === this.teamsPlugin.teams[team.owner.player_id]
        ){
            delete this.teamsPlugin.teams[team.owner.player_id];
        }
    }

    /**
     * @param {string} teamId
     * @param {Object} players
     * @returns {Promise<Team|boolean>}
     */
    async createRemoteTeam(teamId, players)
    {
        let ownerEntry = sc.get(players, teamId, {});
        let ownerData = PlayersDataMapper.mapReceivedPlayerData(
            teamId,
            sc.get(ownerEntry, 'data', false),
            this.sharedProperties
        );
        let ownerServerUrl = sc.get(ownerEntry, 'serverUrl', '');
        if(
            !ownerData
            || (this.serverSelfAddress !== ownerServerUrl && -1 === this.otherServersUrls.indexOf(ownerServerUrl))
        ){
            Logger.warning('Teams sync arrival without a valid team owner.', {teamId});
            return false;
        }
        let ownerMembershipId = String(sc.get(ownerEntry, 'membershipId', ''));
        if(sc.hasOwn(this.removedMembershipIds, ownerMembershipId)){
            Logger.info('Teams sync arrival of a team whose owner membership ended here, refused.', {teamId});
            return false;
        }
        let teamProps = {
            owner: {player_id: ownerData.player_id, playerName: ownerData.name},
            ownerClient: false,
            players: {},
            clients: {},
            remotePlayers: {[teamId]: {serverUrl: ownerServerUrl, membershipId: ownerMembershipId, data: ownerData}},
            sharedProperties: this.sharedProperties,
            serversSync: this
        };
        let beforeCreateEvent = {teamProps, teamsPlugin: this.teamsPlugin, continueBeforeCreate: true};
        await this.teamsPlugin.events.emit('reldens.beforeTeamCreate', beforeCreateEvent);
        if(!beforeCreateEvent.continueBeforeCreate){
            return false;
        }
        let team = new Team(teamProps);
        this.teamsPlugin.teams[ownerData.player_id] = team;
        return team;
    }

    /**
     * @param {string} teamId
     * @param {Object} payload
     * @returns {Promise<boolean>}
     */
    async receiveLeave(teamId, payload)
    {
        let team = sc.get(this.teamsPlugin.teams, teamId, false);
        let playerId = String(sc.get(payload, 'playerId', ''));
        this.keepEndedMembership(TeamMemberSession.fetchEndedMembershipId(team, playerId, payload));
        if(!team){
            return false;
        }
        let staleLeaveReason = TeamMemberSession.fetchStaleLeaveReason(team, playerId, payload);
        if('' !== staleLeaveReason){
            Logger.info(staleLeaveReason, {teamId, playerId});
            return true;
        }
        return await this.removeTeamPlayer(team, playerId);
    }

    /**
     * @param {Team} team
     * @param {string} playerId
     * @returns {Promise<boolean>}
     */
    async removeTeamPlayer(team, playerId)
    {
        if('' !== playerId){
            this.removeSinglePlayer(team, playerId);
        }
        let playersCount = Object.keys(Object.assign({}, team.players, team.remotePlayers)).length;
        if('' !== playerId && 1 < playersCount){
            return TeamUpdatesHandler.updateTeamPlayers(team);
        }
        for(let memberId of Object.keys(Object.assign({}, team.players, team.remotePlayers))){
            this.removeSinglePlayer(team, memberId);
        }
        delete this.teamsPlugin.teams[team.owner.player_id];
        return true;
    }

    /**
     * @param {Team} team
     * @param {string} playerId
     * @returns {boolean}
     */
    removeSinglePlayer(team, playerId)
    {
        if(!sc.hasOwn(team.players, playerId)){
            this.dropRemotePlayer(team, playerId);
            if(team.owner.player_id === sc.get(this.teamsPlugin.teamChangingRoomPlayers[playerId], 'teamId', false)){
                delete this.teamsPlugin.teamChangingRoomPlayers[playerId];
            }
            return true;
        }
        let client = team.clients[playerId];
        if(1 === client?.ref?.readyState){
            client.send('*', {act: TeamsConst.ACTIONS.TEAM_LEFT, id: team.owner.player_id, listener: TeamsConst.KEY});
        }
        this.endMembership(team, playerId, sc.get(team.membershipIds, playerId, ''));
        return team.leave(team.players[playerId]);
    }

}

module.exports.TeamCrossServerStateSync = TeamCrossServerStateSync;
