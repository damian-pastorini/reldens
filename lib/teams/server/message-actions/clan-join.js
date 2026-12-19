/**
 *
 * Reldens - ClanJoin
 *
 * Handles player joining a clan after accepting an invitation.
 * Creates clan membership record, manages previous clan membership, and broadcasts updates to clan members. The invite
 * is reserved while the member is created and restored when the creation fails, is rejected or a listener cancels it.
 * The joined player data is saved (which sends the clan update through the stats save) only after the
 * reldens.beforeClanUpdatePlayers listeners let the join update continue. The joined event carries the player that sent
 * the used invite, so the accepted line reaches it. The join stores a new member row, so Clan.join counts it as a
 * members write of the clan sync and a received members change whose load started before that row loads the members
 * again. The previous clan leave and "reldens.beforeClanJoin" run first, then the member row insert, the member load
 * and Clan.join wait for the clan member rows writes running before them (ClanCrossServerStateSync
 * membersRowsWritesLock, shared with ClanLeave), so a disband running meanwhile either removes the joined member or
 * leaves the clan gone, and a join that finds the clan gone is refused; an error there is logged and refuses the join,
 * so the next writes of the clan still run. The members change is sent to the other servers after the lock is released,
 * so a slow server never holds the next member rows writes of the clan.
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
            memberCreated = await ClanJoin.createMember(clanToJoin, client, playerSchema, teamsPlugin);
        } catch (error) {
            Logger.error('Clan member creation error.', playerSchema.player_id, clanToJoin.id, error.message);
        }
        clanToJoin.releaseInvite(playerSchema.player_id, memberCreated);
        if(!memberCreated){
            return false;
        }
        await clanToJoin.serversSync.sendMembersChange(clanToJoin.id, clanToJoin.serversSync.otherServersUrls, false, 0);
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
     * @param {Object} client
     * @param {PlayerState} playerSchema
     * @param {TeamsPlugin} teamsPlugin
     * @returns {Promise<boolean>}
     */
    static async createMember(clanToJoin, client, playerSchema, teamsPlugin)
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
        return await clanToJoin.serversSync.membersRowsWritesLock.queue(String(clanToJoin.id), async () => {
            try {
                if(clanToJoin !== teamsPlugin.clans[clanToJoin.id]){
                    Logger.info(
                        'Clan join refused, the clan "'+clanToJoin.id+'" was disbanded.',
                        playerSchema.player_id
                    );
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
                let newMemberModel = await teamsPlugin.dataServer.getEntity('clanMembers').loadOneWithRelations(
                    {player_id: playerSchema.player_id, clan_id: clanToJoin.id},
                    ['related_players']
                );
                clanToJoin.join(playerSchema, client, newMemberModel);
                playerSchema.setPrivate('clan', clanToJoin.id);
                return true;
            } catch (error) {
                Logger.error('Clan member store error.', playerSchema.player_id, clanToJoin.id, error.message);
                return false;
            }
        });
    }

}

module.exports.ClanJoin = ClanJoin;
