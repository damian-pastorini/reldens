/**
 *
 * Reldens - GroupCrossServerStateSync
 *
 * Base of the teams and clans servers sync: maps the group members playing on this server for the other servers, and
 * keeps the members playing on the configured other servers as remote players of the group. An update ("update") sends
 * the members playing here to the group servers (every other server for the clans; for the teams the servers of the
 * remote members plus the servers that did not answer the last update, never this server itself, which a team copy
 * created by its own arriving owner lists as the owner server), each answer is applied right after it (the
 * members playing there replace that server members), and the group is sent again to the clients of this server only
 * when the answers changed the remote members; a server that does not answer is kept as one of the group servers (the
 * group unansweredServersUrls) right before its members are dropped (logged), so a leave or disband sent while the
 * update still waits for the next servers reaches it too, the next update asks it again and its answer adds them
 * again (also when both servers dropped each other members) and takes it out of the unanswered servers. Every update
 * gets a growing ID and the group keeps, for each server, the newest update ID whose answers are outdated: the answer
 * of an update outdates the answers of the older ones, and any newer change of that server members (its received
 * update, a removed or left member of that server, a member moving there, a clan members change) outdates every
 * update already sent, so a late answer (or failure) never puts back removed members nor older member data. A received update replaces the members of its sender and is sent to the clients of this server.
 * Every member entry carries the stored login count of its session (loginCount, next to its data, never sent to the
 * clients), so a newer login of a member can be told from an older one across its scene changes, and the ID of its
 * membership (membershipId): a member removed here, remote or local (endMembership(): a leave, a removal, a dropped
 * arrival, a clan members change; never a scene change nor a move to another server), keeps its membership ID as
 * removed in this sync (removedMembershipIds, also after this server dropped the group object and loaded or created it
 * again), so a members list a server sent before it got that removal never adds that member again, while a new
 * membership of the player (a new join) is applied. An ended membership is kept for at least
 * TeamsConst.SYNC.ENDED_MEMBERSHIP_LIFETIME_MS, longer than a pending arrival and any signed request sent before the
 * removal, and dropped by the next ended membership after that (keepEndedMembership()), so the kept ones stay bounded.
 * The members changes (a join, a login, a disconnect) send the update right away, the stats changes and an arrival
 * from another server queue it (queueUpdate): one update per group and per update interval, with the data of the
 * moment it is sent, so a fight never sends a request per hit and an arrival answer never waits for other servers.
 *
 */

const { SignedServerToServerMessenger } = require('../../game/server/signed-server-to-server-messenger');
const { PlayersDataMapper } = require('./players-data-mapper');
const { TeamsConst } = require('../constants');
const { Logger, sc } = require('@reldens/utils');

/**
 * @typedef {import('./plugin').TeamsPlugin} TeamsPlugin
 * @typedef {import('./shared-modifiers-group').SharedModifiersGroup} SharedModifiersGroup
 * @typedef {import('../../game/server/signed-server-to-server-messenger').SignedServerToServerMessengerProps} SignedServerToServerMessengerProps
 *
 * @typedef {Object} GroupSyncProps
 * @property {TeamsPlugin} teamsPlugin
 * @property {Object} sharedProperties
 * @property {Object<string, SharedModifiersGroup>} groups
 * @property {boolean} isUpdateToAllServers
 * @property {function(SharedModifiersGroup): boolean} sendGroupPlayers
 * @property {number} updateIntervalMs
 *
 * @typedef {SignedServerToServerMessengerProps & GroupSyncProps} GroupCrossServerStateSyncProps
 */
class GroupCrossServerStateSync extends SignedServerToServerMessenger
{

    /**
     * @param {GroupCrossServerStateSyncProps} props
     */
    constructor(props)
    {
        super(props);
        /** @type {TeamsPlugin} */
        this.teamsPlugin = props.teamsPlugin;
        /** @type {Object} */
        this.sharedProperties = props.sharedProperties;
        /** @type {Object<string, SharedModifiersGroup>} */
        this.groups = props.groups;
        /** @type {boolean} */
        this.isUpdateToAllServers = props.isUpdateToAllServers;
        /** @type {function(SharedModifiersGroup): boolean} */
        this.sendGroupPlayers = props.sendGroupPlayers;
        /** @type {number} */
        this.updateIntervalMs = props.updateIntervalMs;
        /** @type {Object<string, Object>} */
        this.queuedUpdates = {};
        /** @type {number} */
        this.lastUpdateId = 0;
        /** @type {Object<string, boolean>} */
        this.removedMembershipIds = {};
    }

    /**
     * @param {SharedModifiersGroup} group
     * @param {number|string} groupId
     * @returns {Promise<boolean>}
     */
    async sendUpdate(group, groupId)
    {
        try {
            let sentRemotePlayers = sc.toJsonString(group.remotePlayers);
            let failedServersUrls = [];
            this.lastUpdateId += 1;
            let updateId = this.lastUpdateId;
            await this.sendToServers(
                this.fetchGroupServersUrls(group),
                TeamsConst.SYNC.UPDATE,
                groupId,
                {serverUrl: this.serverSelfAddress, players: this.mapLocalPlayers(group)},
                (response, serverUrl) => {
                    if(updateId <= sc.get(group.outdatedUpdateIds, serverUrl, 0)){
                        Logger.debug('Outdated group update answer skipped.', groupId, serverUrl);
                        return;
                    }
                    group.outdatedUpdateIds[serverUrl] = updateId;
                    this.updateUnansweredServers(group, serverUrl, Boolean(response));
                    if(!response){
                        failedServersUrls.push(serverUrl);
                    }
                    this.replaceServerPlayers(group, serverUrl, response ? response.players : {});
                }
            );
            if(group !== sc.get(this.groups, groupId, false)){
                return true;
            }
            if(0 < failedServersUrls.length){
                Logger.warning('Group update not answered, those servers members are dropped.', groupId, failedServersUrls);
            }
            if(sentRemotePlayers !== sc.toJsonString(group.remotePlayers)){
                this.sendGroupPlayers(group);
            }
            return 0 === failedServersUrls.length;
        } catch (error) {
            Logger.error('Group update to the other servers error.', error.message);
            return false;
        }
    }

    /**
     * @param {SharedModifiersGroup} group
     * @param {number|string} groupId
     * @returns {boolean}
     */
    queueUpdate(group, groupId)
    {
        if(sc.hasOwn(this.queuedUpdates, groupId) || 0 === this.fetchGroupServersUrls(group).length){
            return false;
        }
        this.queuedUpdates[groupId] = setTimeout(async () => {
            delete this.queuedUpdates[groupId];
            if(group === sc.get(this.groups, groupId, false)){
                await this.sendUpdate(group, groupId);
            }
        }, this.updateIntervalMs);
        return true;
    }

    /**
     * @param {SharedModifiersGroup} group
     * @param {string} playerId
     */
    dropRemotePlayer(group, playerId)
    {
        let remotePlayer = sc.get(group.remotePlayers, playerId, false);
        if(!remotePlayer){
            return;
        }
        group.outdatedUpdateIds[remotePlayer.serverUrl] = this.lastUpdateId;
        this.endMembership(group, playerId, String(sc.get(remotePlayer, 'membershipId', '')));
        delete group.remotePlayers[playerId];
    }

    /**
     * @param {SharedModifiersGroup} group
     * @param {string} playerId
     * @param {string} membershipId
     */
    endMembership(group, playerId, membershipId)
    {
        delete group.membershipIds[playerId];
        this.keepEndedMembership(membershipId);
    }

    /**
     * @param {string} membershipId
     */
    keepEndedMembership(membershipId)
    {
        let now = Date.now();
        for(let endedMembershipId of Object.keys(this.removedMembershipIds)){
            if(now >= this.removedMembershipIds[endedMembershipId]){
                delete this.removedMembershipIds[endedMembershipId];
            }
        }
        if('' !== membershipId){
            this.removedMembershipIds[membershipId] = now + TeamsConst.SYNC.ENDED_MEMBERSHIP_LIFETIME_MS;
        }
    }

    /**
     * @param {SharedModifiersGroup} group
     * @param {string} serverUrl
     * @param {boolean} isAnswered
     */
    updateUnansweredServers(group, serverUrl, isAnswered)
    {
        let unansweredIndex = group.unansweredServersUrls.indexOf(serverUrl);
        if(isAnswered && -1 !== unansweredIndex){
            group.unansweredServersUrls.splice(unansweredIndex, 1);
        }
        if(!isAnswered && -1 === unansweredIndex){
            group.unansweredServersUrls.push(serverUrl);
        }
    }

    /**
     * @param {SharedModifiersGroup} group
     * @returns {Array<string>}
     */
    fetchGroupServersUrls(group)
    {
        let serversUrls = [...(this.isUpdateToAllServers ? this.otherServersUrls : group.unansweredServersUrls)];
        for(let playerId of Object.keys(group.remotePlayers)){
            let serverUrl = group.remotePlayers[playerId].serverUrl;
            if(this.serverSelfAddress !== serverUrl && -1 === serversUrls.indexOf(serverUrl)){
                serversUrls.push(serverUrl);
            }
        }
        return serversUrls;
    }

    /**
     * @param {string} groupId
     * @param {Object} payload
     * @returns {{isSuccess: boolean, players: Object}}
     */
    receiveUpdate(groupId, payload)
    {
        let group = sc.get(this.groups, groupId, false);
        if(!group){
            return {isSuccess: true, players: {}};
        }
        let senderUrl = sc.get(payload, 'serverUrl', '');
        if(this.replaceServerPlayers(group, senderUrl, sc.get(payload, 'players', false))){
            group.outdatedUpdateIds[senderUrl] = this.lastUpdateId;
        }
        this.sendGroupPlayers(group);
        return {isSuccess: true, players: this.mapLocalPlayers(group)};
    }

    /**
     * @param {SharedModifiersGroup} group
     * @returns {Object<string, {serverUrl: string, data: Object}>}
     */
    mapLocalPlayers(group)
    {
        let players = {};
        for(let playerId of Object.keys(group.players)){
            players[playerId] = {
                serverUrl: this.serverSelfAddress,
                loginCount: Number(sc.get(group.players[playerId], 'loginCount', 0)),
                membershipId: sc.get(group.membershipIds, playerId, ''),
                data: PlayersDataMapper.fetchPlayerData(group.players[playerId], group.sharedProperties)
            };
        }
        return players;
    }

    /**
     * @param {SharedModifiersGroup} group
     * @param {string} senderUrl
     * @param {Object} players
     * @returns {boolean}
     */
    replaceServerPlayers(group, senderUrl, players)
    {
        if(-1 === this.otherServersUrls.indexOf(senderUrl) || !sc.isObject(players)){
            return false;
        }
        for(let playerId of Object.keys(group.remotePlayers)){
            if(senderUrl === group.remotePlayers[playerId].serverUrl && !sc.hasOwn(players, playerId)){
                delete group.remotePlayers[playerId];
            }
        }
        this.applyRemotePlayers(group, players);
        return true;
    }

    /**
     * @param {SharedModifiersGroup} group
     * @param {Object} players
     */
    applyRemotePlayers(group, players)
    {
        for(let playerId of Object.keys(players)){
            let entry = players[playerId];
            if(!this.isRemoteEntry(group, playerId, entry)){
                continue;
            }
            let playerData = PlayersDataMapper.mapReceivedPlayerData(playerId, entry.data, group.sharedProperties);
            let loginCount = Number(sc.get(entry, 'loginCount', 0));
            if(playerData){
                group.remotePlayers[playerData.player_id] = {
                    serverUrl: entry.serverUrl,
                    loginCount: sc.isValidInteger(loginCount) ? loginCount : 0,
                    membershipId: String(sc.get(entry, 'membershipId', '')),
                    data: playerData
                };
            }
        }
    }

    /**
     * @param {SharedModifiersGroup} group
     * @param {string} playerId
     * @param {Object} entry
     * @returns {boolean}
     */
    isRemoteEntry(group, playerId, entry)
    {
        return 0 < Number(playerId)
            && sc.isValidInteger(Number(playerId))
            && !sc.hasOwn(group.players, playerId)
            && sc.isObject(entry)
            && -1 !== this.otherServersUrls.indexOf(entry.serverUrl)
            && !sc.hasOwn(this.removedMembershipIds, String(sc.get(entry, 'membershipId', '')));
    }

}

module.exports.GroupCrossServerStateSync = GroupCrossServerStateSync;
