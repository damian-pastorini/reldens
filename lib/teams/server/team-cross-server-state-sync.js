/**
 *
 * Reldens - TeamCrossServerStateSync
 *
 * Keeps a team in one state between the servers its members play on: a member moving to another server is sent there
 * ("arrive"), the members of every server are sent to the other team servers ("update") and a leave or disband too
 * ("leave", with the login count and the membership ID of the removed player, or of the owner on a disband, as the
 * sender knows them). Removing the owner always disbands the team. A failed arrival drops the mover, sends its client
 * the team left message and sends its leave (the disband for the owner) to the team servers, the destination
 * included, unless its membership already ended while the request waited (that removal already sent its leave); a
 * removal never deletes a newer team of the same owner. The received arrivals and their pending records are handled
 * by TeamArrivals (this.arrivals); a changing room record (a pending arrival or a member changing the scene here) counts
 * as a team member (fetchMemberIds) and is sent as a member of this server (mapLocalPlayers); the team copy without
 * local members nor pending arrivals is dropped (an applied leave answers true, also with no client here to update). A
 * received leave of an older login or of another membership than the one known here is ignored, so the end of an
 * outdated login elsewhere never touches the newer login of the player, nor a newer team with the same ID; the login
 * count survives the scene changes, so a real leave or disband of the same login applies.
 *
 */

const { GroupCrossServerStateSync } = require('./group-cross-server-state-sync');
const { TeamArrivals } = require('./team-arrivals');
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
        /** @type {TeamArrivals} */
        this.arrivals = new TeamArrivals({serversSync: this, teamsPlugin: props.teamsPlugin});
    }

    /**
     * The local members plus the live changing room records of the team (a pending arrival or a member changing the
     * scene here), so the other servers keep them as members of this server.
     *
     * @param {Team} team
     * @returns {Object<string, {serverUrl: string, data: Object}>}
     */
    mapLocalPlayers(team)
    {
        let players = super.mapLocalPlayers(team);
        let pendingArrivals = this.arrivals.fetchPendingArrivals(team);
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
        let moverSession = {
            loginCount: playerSchema.loginCount,
            membershipId: sc.get(team.membershipIds, playerSchema.player_id, '')
        };
        team.leave(playerSchema);
        team.remotePlayers[playerData.player_id] = Object.assign({serverUrl, data: playerData}, moverSession);
        team.outdatedUpdateIds[serverUrl] = this.lastUpdateId;
        let arrivalPayload = {
            arrivingPlayerId: playerData.player_id,
            players: Object.assign(this.mapLocalPlayers(team), team.remotePlayers)
        };
        if(!(await this.sendRequest(serverUrl, TeamsConst.SYNC.ARRIVE, team.owner.player_id, arrivalPayload)).response){
            Logger.error('Team arrival not sent, the player "'+playerData.player_id+'" leaves the team.', serverUrl);
            await TeamUpdatesHandler.sendTeamLeft(moverClient, team.owner.player_id);
            return await this.dropFailedMover(team, String(playerData.player_id), serverUrl, moverSession);
        }
        this.dropTeamWithoutLocalPlayers(team);
        return true;
    }

    /**
     * @param {Team} team
     * @param {string} moverId
     * @param {string} serverUrl
     * @param {{loginCount: number, membershipId: string}} moverSession
     * @returns {Promise<boolean>}
     */
    async dropFailedMover(team, moverId, serverUrl, moverSession)
    {
        let membershipId = String(moverSession.membershipId);
        if(sc.hasOwn(this.removedMembershipIds, membershipId)){
            return false;
        }
        let serversUrls = this.fetchGroupServersUrls(team);
        if(-1 === serversUrls.indexOf(serverUrl)){
            serversUrls.push(serverUrl);
        }
        let isOwnerMoving = String(team.owner.player_id) === moverId;
        this.endMembership(team, moverId, membershipId);
        await this.removeTeamPlayer(team, moverId);
        return await this.sendLeave(serversUrls, team.owner.player_id, isOwnerMoving ? '' : moverId, moverSession);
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
            loginCount: PlayersDataMapper.fetchLoginCount(memberSession),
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
            isSuccess = await this.arrivals.receiveArrival(teamId, payload);
        }
        if(TeamsConst.SYNC.LEAVE === action){
            isSuccess = await this.receiveLeave(teamId, payload);
        }
        return {isSuccess};
    }

    /**
     * @param {Team} team
     * @returns {Array<string>}
     */
    fetchMemberIds(team)
    {
        return Object.keys(Object.assign({}, team.players, team.remotePlayers, this.arrivals.fetchPendingArrivals(team)));
    }

    /**
     * @param {Team} team
     */
    dropTeamWithoutLocalPlayers(team)
    {
        if(
            0 === Object.keys(team.players).length
            && 0 === Object.keys(this.arrivals.fetchPendingArrivals(team)).length
            && team === this.teamsPlugin.teams[team.owner.player_id]
        ){
            delete this.teamsPlugin.teams[team.owner.player_id];
        }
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
        let isDisband = '' === playerId || String(team.owner.player_id) === playerId;
        if(!isDisband){
            await this.removeSinglePlayer(team, playerId);
        }
        let memberIds = this.fetchMemberIds(team);
        if(!isDisband && 1 < memberIds.length){
            this.dropTeamWithoutLocalPlayers(team);
            TeamUpdatesHandler.updateTeamPlayers(team);
            return true;
        }
        for(let memberId of memberIds){
            await this.removeSinglePlayer(team, memberId);
        }
        if(team === this.teamsPlugin.teams[team.owner.player_id]){
            delete this.teamsPlugin.teams[team.owner.player_id];
        }
        return true;
    }

    /**
     * @param {Team} team
     * @param {string} playerId
     * @returns {Promise<boolean>}
     */
    async removeSinglePlayer(team, playerId)
    {
        if(!sc.hasOwn(team.players, playerId)){
            let changingRoomRecord = sc.get(this.teamsPlugin.teamChangingRoomPlayers, playerId, false);
            let isLiveRecord = TeamMemberSession.isLiveChangingRoomRecord(team, playerId, changingRoomRecord);
            this.dropRemotePlayer(team, playerId);
            if(isLiveRecord){
                this.endMembership(team, playerId, String(sc.get(changingRoomRecord, 'membershipId', '')));
            }
            return true;
        }
        await TeamUpdatesHandler.sendTeamLeft(team.clients[playerId], team.owner.player_id);
        this.endMembership(team, playerId, sc.get(team.membershipIds, playerId, ''));
        return team.leave(team.players[playerId]);
    }

}

module.exports.TeamCrossServerStateSync = TeamCrossServerStateSync;
