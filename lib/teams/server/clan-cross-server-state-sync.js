/**
 *
 * Reldens - ClanCrossServerStateSync
 *
 * Keeps a clan in one state between the servers that have it loaded: the online members of every server are sent to
 * every other server (the "update" of GroupCrossServerStateSync), and a members change ("members") makes every server
 * load the stored members of the clan again (the change was stored by another server, so the members kept here are
 * stale) and remove its online players that are no longer members; a disband is sent as such, so the clan is dropped
 * without any load. A members change a server does not answer or refuses (its members load failed) is sent again to
 * that server every TeamsConst.SYNC.MEMBERS_CHANGE_RETRY_MS, up to TeamsConst.SYNC.MEMBERS_CHANGE_ATTEMPTS sends (the
 * receiver loads the stored members each time, so a late or repeated change never applies an older state).
 *
 */

const { GroupCrossServerStateSync } = require('./group-cross-server-state-sync');
const { Clan } = require('./clan');
const { ClanUpdatesHandler } = require('./clan-updates-handler');
const { ClanLeave } = require('./message-actions/clan-leave');
const { TeamsConst } = require('../constants');
const { Logger, sc } = require('@reldens/utils');

/**
 * @typedef {import('./group-cross-server-state-sync').GroupCrossServerStateSyncProps} GroupCrossServerStateSyncProps
 */
class ClanCrossServerStateSync extends GroupCrossServerStateSync
{

    /**
     * @param {GroupCrossServerStateSyncProps} props
     */
    constructor(props)
    {
        super(Object.assign({}, props, {
            groups: props.teamsPlugin.clans,
            isUpdateToAllServers: true,
            sendGroupPlayers: (clan) => ClanUpdatesHandler.updateClanPlayers(clan),
            updateIntervalMs: TeamsConst.SYNC.UPDATE_INTERVAL_MS
        }));
    }

    /**
     * @param {string} action
     * @param {string} clanId
     * @param {Object} payload
     * @returns {Promise<{isSuccess: boolean}>}
     */
    async receiveAction(action, clanId, payload)
    {
        if(TeamsConst.SYNC.UPDATE === action){
            return this.receiveUpdate(clanId, payload);
        }
        if(TeamsConst.SYNC.MEMBERS === action){
            return {isSuccess: await this.receiveMembersChange(clanId, sc.get(payload, 'isDisbanded', false))};
        }
        return {isSuccess: false};
    }

    /**
     * @param {number|string} clanId
     * @param {Array<string>} serversUrls
     * @param {boolean} isDisbanded
     * @param {number} attempt
     * @returns {Promise<boolean>}
     */
    async sendMembersChange(clanId, serversUrls, isDisbanded, attempt)
    {
        let failedServersUrls = [];
        await this.sendToServers(serversUrls, TeamsConst.SYNC.MEMBERS, clanId, {isDisbanded}, (response, serverUrl) => {
            if(!response){
                failedServersUrls.push(serverUrl);
            }
        });
        if(0 === failedServersUrls.length){
            return true;
        }
        if(TeamsConst.SYNC.MEMBERS_CHANGE_ATTEMPTS <= attempt + 1){
            Logger.error('Clan members change not answered after every attempt.', clanId, failedServersUrls);
            return false;
        }
        Logger.warning('Clan members change not answered, it is sent again.', clanId, failedServersUrls);
        setTimeout(
            async () => await this.sendMembersChange(clanId, failedServersUrls, isDisbanded, attempt + 1),
            TeamsConst.SYNC.MEMBERS_CHANGE_RETRY_MS
        ).unref();
        return false;
    }

    /**
     * @param {string} clanId
     * @param {boolean} isDisbanded
     * @returns {Promise<boolean>}
     */
    async receiveMembersChange(clanId, isDisbanded)
    {
        let clan = sc.get(this.teamsPlugin.clans, clanId, false);
        if(!clan){
            return true;
        }
        clan.members = isDisbanded ? {} : Clan.mapMembersFromModelArray(
            await this.teamsPlugin.dataServer.getEntity('clanMembers').loadByWithRelations(
                'clan_id',
                clan.id,
                ['related_players']
            )
        );
        for(let playerId of Object.keys(clan.players)){
            if(sc.hasOwn(clan.members, playerId)){
                continue;
            }
            let removedUpdate = {
                act: TeamsConst.ACTIONS.CLAN_REMOVED,
                id: String(clan.owner.player_id),
                listener: TeamsConst.CLAN_KEY
            };
            await this.teamsPlugin.events.emit('reldens.clanLeaveBeforeSendUpdate', {
                playerId,
                sendUpdate: removedUpdate,
                currentClan: clan,
                disbandClan: isDisbanded,
                singleRemoveId: playerId,
                playerSchema: clan.owner,
                teamsPlugin: this.teamsPlugin
            });
            await ClanLeave.removeOnlineMember(clan, playerId, removedUpdate);
        }
        for(let playerId of Object.keys(clan.remotePlayers)){
            if(!sc.hasOwn(clan.members, playerId)){
                this.dropRemotePlayer(clan, playerId);
            }
        }
        if(isDisbanded){
            delete this.teamsPlugin.clans[clanId];
            return true;
        }
        this.sendGroupPlayers(clan);
        return true;
    }

}

module.exports.ClanCrossServerStateSync = ClanCrossServerStateSync;
