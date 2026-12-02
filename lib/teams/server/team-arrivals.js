/**
 *
 * Reldens - TeamArrivals
 *
 * Handles the team members arriving at this server from another one ("arrive" of the teams sync). The team copy is
 * created when this server does not have it, unless the owner entry is not valid or its membership ended here (a team
 * disbanded here is never created again by an arrival sent before the disband). An arrival for a player already in a
 * team here, or of a membership removed here (its leave arrived first), is refused, so its sender drops it. The
 * arrival carries the membership ID of the player, kept by its pending record (in teamChangingRoomPlayers, also in the
 * team membership IDs, so its join matches) and its join; a player already in a scene here joins right away. A pending
 * arrival is sent as a member of this server in its updates and answers (fetchPendingArrivals, only while the team holds
 * its membership: a leave or removal of it ends the membership and keeps the record, so the player join here gets the
 * left message), so the other servers keep this server as a team server and a leave or disband sent meanwhile reaches
 * its team copy. An arrival whose player
 * never joins a scene here within TeamsConst.SYNC.ARRIVAL_TIMEOUT_MS (the timer drops only the record it was started
 * for, never a newer arrival of the same player), or whose scene join is rejected here (reldens.sceneArrivalRejected,
 * a busy server), drops its pending record (a record whose membership already ended here is only dropped, so a newer
 * membership of that player is never touched), ends its membership, drops the team copy without local members (a copy that
 * another pending arrival still waits for is kept), drops the remote entry this copy still had for that player from
 * before its arrival and sends the update to the local members, and sends the leave of that player to the team
 * servers, so a team left with one member ends there like on any member leave.
 *
 */

const { Team } = require('./team');
const { TeamUpdatesHandler } = require('./team-updates-handler');
const { PlayersDataMapper } = require('./players-data-mapper');
const { TeamMemberSession } = require('./team-member-session');
const { TeamsConst } = require('../constants');
const { Logger, sc } = require('@reldens/utils');

/**
 * @typedef {import('./team-cross-server-state-sync').TeamCrossServerStateSync} TeamCrossServerStateSync
 * @typedef {import('./plugin').TeamsPlugin} TeamsPlugin
 *
 * @typedef {Object} TeamArrivalsProps
 * @property {TeamCrossServerStateSync} serversSync
 * @property {TeamsPlugin} teamsPlugin
 */
class TeamArrivals
{

    /**
     * @param {TeamArrivalsProps} props
     */
    constructor(props)
    {
        /** @type {TeamCrossServerStateSync} */
        this.serversSync = props.serversSync;
        /** @type {TeamsPlugin} */
        this.teamsPlugin = props.teamsPlugin;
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
            if(TeamMemberSession.isLiveChangingRoomRecord(team, playerId, arrival)){
                pendingArrivals[playerId] = arrival;
            }
        }
        return pendingArrivals;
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
        if(sc.hasOwn(this.serversSync.removedMembershipIds, membershipId)){
            Logger.info('Team arrival refused, the player membership was removed here.', arrivingPlayerId);
            this.serversSync.dropTeamWithoutLocalPlayers(team);
            return false;
        }
        this.serversSync.applyRemotePlayers(team, players);
        let localPlayer = sc.get(this.serversSync.localPlayers, arrivingPlayerId, false);
        if(!localPlayer){
            return this.keepPendingArrival(team, arrivingPlayerId, arrivingEntry, membershipId);
        }
        if(localPlayer.playerSchema.currentTeam){
            Logger.info('Team arrival refused, the player is already in a team.', arrivingPlayerId);
            this.serversSync.dropTeamWithoutLocalPlayers(team);
            return false;
        }
        team.join(localPlayer.playerSchema, localPlayer.client, membershipId);
        localPlayer.playerSchema.currentTeam = team.owner.player_id;
        this.serversSync.queueUpdate(team, team.owner.player_id);
        return TeamUpdatesHandler.updateTeamPlayers(team);
    }

    /**
     * @param {Team} team
     * @param {string} arrivingPlayerId
     * @param {Object} arrivingEntry
     * @param {string} membershipId
     * @returns {boolean}
     */
    keepPendingArrival(team, arrivingPlayerId, arrivingEntry, membershipId)
    {
        let arrivingLoginCount = Number(sc.get(arrivingEntry, 'loginCount', 0));
        let arrival = {
            teamId: team.owner.player_id,
            loginCount: sc.isValidInteger(arrivingLoginCount) ? arrivingLoginCount : 0,
            membershipId,
            playerData: PlayersDataMapper.mapReceivedPlayerData(
                arrivingPlayerId,
                sc.get(arrivingEntry, 'data', false),
                this.serversSync.sharedProperties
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
        if(
            !team
            || team !== this.teamsPlugin.teams[team.owner.player_id]
            || !TeamMemberSession.isLiveChangingRoomRecord(team, arrivingPlayerId, arrival)
        ){
            return false;
        }
        let serversUrls = this.serversSync.fetchGroupServersUrls(team);
        this.serversSync.dropRemotePlayer(team, arrivingPlayerId);
        this.serversSync.endMembership(team, arrivingPlayerId, String(sc.get(arrival, 'membershipId', '')));
        this.serversSync.dropTeamWithoutLocalPlayers(team);
        if(team === this.teamsPlugin.teams[team.owner.player_id]){
            TeamUpdatesHandler.updateTeamPlayers(team);
        }
        return await this.serversSync.sendLeave(serversUrls, team.owner.player_id, arrivingPlayerId, arrival);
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
            this.serversSync.sharedProperties
        );
        let ownerServerUrl = sc.get(ownerEntry, 'serverUrl', '');
        if(
            !ownerData
            || (
                this.serversSync.serverSelfAddress !== ownerServerUrl
                && -1 === this.serversSync.otherServersUrls.indexOf(ownerServerUrl)
            )
        ){
            Logger.warning('Teams sync arrival without a valid team owner.', {teamId});
            return false;
        }
        let ownerMembershipId = String(sc.get(ownerEntry, 'membershipId', ''));
        if(sc.hasOwn(this.serversSync.removedMembershipIds, ownerMembershipId)){
            Logger.info('Teams sync arrival of a team whose owner membership ended here, refused.', {teamId});
            return false;
        }
        let teamProps = {
            owner: {player_id: ownerData.player_id, playerName: ownerData.name},
            ownerClient: false,
            players: {},
            clients: {},
            remotePlayers: {
                [ownerData.player_id]: {serverUrl: ownerServerUrl, membershipId: ownerMembershipId, data: ownerData}
            },
            sharedProperties: this.serversSync.sharedProperties,
            serversSync: this.serversSync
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

}

module.exports.TeamArrivals = TeamArrivals;
