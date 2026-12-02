/**
 *
 * Reldens - ClanJoin
 *
 * Handles player joining a clan after accepting an invitation.
 * Creates clan membership record, manages previous clan membership, and broadcasts updates to clan members. The invite
 * is reserved while the member is created and restored when the creation fails, is rejected or a listener cancels it.
 * The joined player data is saved (which sends the clan update through the stats save) only after the
 * reldens.beforeClanUpdatePlayers listeners let the join update continue. The joined event carries the player that sent
 * the used invite, so the accepted line reaches it. The join is counted as a members write of the clan sync, so a
 * received members change whose load started before the stored member row loads the members again.
 *
 */

const { ClanUpdatesHandler } = require('../clan-updates-handler');
const { ClanLeave } = require('./clan-leave');
const { TeamsConst } = require('../../constants');
const { Logger, sc } = require('@reldens/utils');

/**
 * @typedef {import('../../../rooms/server/state').PlayerState} PlayerState
 * @typedef {import('../../../rooms/server/scene').RoomScene} RoomScene
 * @typedef {import('../plugin').TeamsPlugin} TeamsPlugin
 */
class ClanJoin
{

    /**
     * @param {Object} client
     * @param {Object} data
     * @param {RoomScene} room
     * @param {PlayerState} playerSchema
     * @param {TeamsPlugin} teamsPlugin
     * @returns {Promise<boolean>}
     */
    static async execute(client, data, room, playerSchema, teamsPlugin)
    {
        let clanToJoin = teamsPlugin.clans[data.id];
        if(!clanToJoin?.reserveInvite(playerSchema.player_id)){
            Logger.error('Player trying to join a clan without invite.');
            return false;
        }
        let invitingPlayerId = sc.get(
            clanToJoin.invitesSenders,
            playerSchema.player_id,
            String(clanToJoin.owner.player_id)
        );
        let memberCreated = false;
        try {
            memberCreated = await ClanJoin.createMember(clanToJoin, playerSchema, teamsPlugin);
        } catch (error) {
            Logger.error('Clan member creation error.', playerSchema.player_id, clanToJoin.id, error.message);
        }
        clanToJoin.releaseInvite(playerSchema.player_id, memberCreated);
        if(!memberCreated){
            return false;
        }
        await clanToJoin.serversSync.sendMembersChange(clanToJoin.id, clanToJoin.serversSync.otherServersUrls, false, 0);
        let newMemberModel = await teamsPlugin.dataServer.getEntity('clanMembers').loadOneWithRelations(
            {player_id: playerSchema.player_id, clan_id: clanToJoin.id},
            ['related_players']
        );
        clanToJoin.join(playerSchema, client, newMemberModel);
        let membersWritesCounts = clanToJoin.serversSync.membersWritesCounts;
        membersWritesCounts[clanToJoin.id] = sc.get(membersWritesCounts, clanToJoin.id, 0) + 1;
        playerSchema.setPrivate('clan', clanToJoin.id);
        let eventBeforeJoinUpdate = {clanToJoin, teamsPlugin, continueBeforeJoinUpdate: true};
        await teamsPlugin.events.emit('reldens.beforeClanUpdatePlayers', eventBeforeJoinUpdate);
        if(!eventBeforeJoinUpdate.continueBeforeJoinUpdate){
            return false;
        }
        await playerSchema.persistData({act: TeamsConst.ACTIONS.CLAN_ACCEPTED});
        let updatedClan = ClanUpdatesHandler.updateClanPlayers(clanToJoin);
        await clanToJoin.serversSync.sendUpdate(clanToJoin, clanToJoin.id);
        if(updatedClan){
            await teamsPlugin.events.emit('reldens.afterPlayerJoinedClan', {
                playerJoining: playerSchema,
                clan: clanToJoin,
                invitingPlayerId
            });
        }
        return updatedClan;
    }

    /**
     * @param {Object} clanToJoin
     * @param {PlayerState} playerSchema
     * @param {TeamsPlugin} teamsPlugin
     * @returns {Promise<boolean>}
     */
    static async createMember(clanToJoin, playerSchema, teamsPlugin)
    {
        let previousClanId = playerSchema.getPrivate('clan');
        if(previousClanId){
            await ClanLeave.execute(playerSchema, teamsPlugin, playerSchema.player_id);
        }
        let eventBeforeJoin = {clanToJoin, teamsPlugin, continueBeforeJoin: true};
        await teamsPlugin.events.emit('reldens.beforeClanJoin', eventBeforeJoin);
        if(!eventBeforeJoin.continueBeforeJoin){
            return false;
        }
        let result = await teamsPlugin.dataServer.getEntity('clanMembers').create({
            player_id: playerSchema.player_id,
            clan_id: clanToJoin.id
        });
        if(!result){
            Logger.critical('Clan member could not be created.', playerSchema?.id, clanToJoin?.id);
            return false;
        }
        return true;
    }

}

module.exports.ClanJoin = ClanJoin;
