/**
 *
 * Reldens - ClanLeave
 *
 * Handles player leaving or being removed from a clan.
 * Manages clan disbanding when owner leaves, removes clan membership records, and broadcasts updates. The owner leaving
 * or removing its own id (as a string or a number) disbands the clan, the owner removing another id removes only that
 * member, and only a disband is sent as a disband to the leave listeners. The stored member row is deleted before the
 * member leaves here: a failed delete (logged) keeps that player in the clan, so a disband with a member left stays a
 * clan and the stored and loaded members never differ. A removed member playing on another server is dropped here too,
 * and the membership (its stored member row ID) of every removed member is kept as removed, also when an unanswered
 * update already dropped its entry, so a members list its server sent before the removal never adds it again. Each
 * removal is counted as a members write of the clan sync, so a received members change whose load started before the
 * row delete loads the members again.
 *
 */

const { ClanUpdatesHandler } = require('../clan-updates-handler');
const { TeamsConst } = require('../../constants');
const { Logger, sc } = require('@reldens/utils');

/**
 * @typedef {import('../../../rooms/server/state').PlayerState} PlayerState
 * @typedef {import('../plugin').TeamsPlugin} TeamsPlugin
 */
class ClanLeave
{

    /**
     * @param {Object} message
     * @param {PlayerState} playerSchema
     * @param {TeamsPlugin} teamsPlugin
     * @returns {Promise<boolean>}
     */
    static async fromMessage(message, playerSchema, teamsPlugin)
    {
        await teamsPlugin.events.emit('reldens.clanLeave', {message, playerSchema, teamsPlugin});
        let currentClan = this.fetchCurrentClan(
            playerSchema,
            teamsPlugin,
            'From message, clan ID not found in current player for "leave".'
        );
        if(!currentClan){
            return false;
        }
        let playerSchemaId = playerSchema.player_id.toString();
        let isPlayerFromClan = message.id === playerSchema.getPrivate('clan');
        let isClanOwner = currentClan.owner.player_id.toString() === playerSchemaId;
        if(TeamsConst.ACTIONS.CLAN_REMOVE === message.act && (!isPlayerFromClan || !isClanOwner)){
            Logger.error('Clan remove failed, player "'+playerSchema.playerName+'" not allowed.');
            return false;
        }
        return await this.execute(playerSchema, teamsPlugin, sc.get(message, 'remove', playerSchema.player_id));
    }

    /**
     * @param {PlayerState} playerSchema
     * @param {TeamsPlugin} teamsPlugin
     * @param {number|string} singleRemoveId
     * @returns {Promise<boolean>}
     */
    static async execute(playerSchema, teamsPlugin, singleRemoveId)
    {
        let currentClan = this.fetchCurrentClan(
            playerSchema,
            teamsPlugin,
            'Clan ID not found in current player for "leave".'
        );
        if(!currentClan){
            return false;
        }
        let clanId = currentClan.id;
        let playerSchemaId = playerSchema.player_id.toString();
        let clanOwnerPlayerId = currentClan.owner.player_id.toString();
        let isClanOwner = playerSchemaId === clanOwnerPlayerId;
        let disbandClan = isClanOwner && String(singleRemoveId) === clanOwnerPlayerId;
        let removeByKeys = [playerSchemaId];
        if(isClanOwner){
            removeByKeys = disbandClan ? Object.keys(currentClan.members) : [String(singleRemoveId)];
        }
        for(let playerId of removeByKeys){
            if(!sc.hasOwn(currentClan.members, playerId)){
                Logger.warning('Clan leave, player "'+playerId+'" is not a member of clan "'+clanId+'".');
                continue;
            }
            if(!await this.deleteMemberRow(teamsPlugin, playerId, clanId)){
                continue;
            }
            let sendUpdate = {
                act: TeamsConst.ACTIONS.CLAN_REMOVED,
                id: clanOwnerPlayerId,
                listener: TeamsConst.CLAN_KEY
            };
            await teamsPlugin.events.emit('reldens.clanLeaveBeforeSendUpdate', {
                playerId,
                sendUpdate,
                currentClan,
                disbandClan,
                singleRemoveId,
                playerSchema,
                teamsPlugin
            });
            await this.removeOnlineMember(currentClan, playerId, sendUpdate);
            currentClan.serversSync.dropRemotePlayer(currentClan, playerId);
            currentClan.serversSync.keepEndedMembership(String(sc.get(currentClan.members[playerId], 'id', '')));
            delete currentClan.members[playerId];
            let membersWritesCounts = currentClan.serversSync.membersWritesCounts;
            membersWritesCounts[clanId] = sc.get(membersWritesCounts, clanId, 0) + 1;
        }
        let serversSync = currentClan.serversSync;
        if(0 === Object.keys(currentClan.members).length){
            let event = {singleRemoveId, playerSchema, teamsPlugin, continueDisband: true};
            await teamsPlugin.events.emit('reldens.beforeClanDisband', event);
            if(event.continueDisband){
                delete teamsPlugin.clans[clanId];
                await teamsPlugin.dataServer.getEntity('clan').deleteById(clanId);
            }
            await serversSync.sendMembersChange(clanId, serversSync.otherServersUrls, event.continueDisband, 0);
            return event.continueDisband;
        }
        await serversSync.sendMembersChange(clanId, serversSync.otherServersUrls, false, 0);
        let event = {singleRemoveId, playerSchema, teamsPlugin, continueLeave: true};
        await teamsPlugin.events.emit('reldens.clanLeaveAfterSendUpdate', event);
        if(!event.continueLeave){
            return false;
        }
        return ClanUpdatesHandler.updateClanPlayers(currentClan);
    }

    /**
     * @param {TeamsPlugin} teamsPlugin
     * @param {string} playerId
     * @param {number|string} clanId
     * @returns {Promise<boolean>}
     */
    static async deleteMemberRow(teamsPlugin, playerId, clanId)
    {
        try {
            await teamsPlugin.dataServer.getEntity('clanMembers').delete({player_id: Number(playerId), clan_id: Number(clanId)});
            return true;
        } catch (error) {
            Logger.error('Clan member row not deleted, the player stays in the clan.', {playerId, clanId, error: error.message});
            return false;
        }
    }

    /**
     * @param {PlayerState} playerSchema
     * @param {TeamsPlugin} teamsPlugin
     * @param {string} missingClanIdMessage
     * @returns {Object|boolean}
     */
    static fetchCurrentClan(playerSchema, teamsPlugin, missingClanIdMessage)
    {
        let clanId = playerSchema?.privateData?.clan;
        if(!clanId){
            Logger.warning(missingClanIdMessage, playerSchema?.player_id);
            return false;
        }
        let currentClan = teamsPlugin.clans[clanId];
        if(!currentClan){
            Logger.error('Player "'+playerSchema.player_id+'" current clan "'+clanId+'" not found.');
            return false;
        }
        return currentClan;
    }

    /**
     * @param {Object} currentClan
     * @param {number|string} playerId
     * @param {Object} sendUpdate
     * @returns {Promise<boolean>}
     */
    static async removeOnlineMember(currentClan, playerId, sendUpdate)
    {
        if(!sc.hasOwn(currentClan.players, playerId)){
            return false;
        }
        let memberPlayerSchema = currentClan.players[playerId];
        currentClan.serversSync.endMembership(currentClan, playerId, sc.get(currentClan.membershipIds, playerId, ''));
        currentClan.clients[playerId].send('*', sendUpdate);
        currentClan.leave(memberPlayerSchema);
        await memberPlayerSchema.persistData({act: TeamsConst.ACTIONS.CLAN_REMOVED});
        return true;
    }

}

module.exports.ClanLeave = ClanLeave;
