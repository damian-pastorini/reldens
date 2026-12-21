/**
 *
 * Reldens - CreatePlayerClanHandler
 *
 * Handles clan membership restoration when players log in or change rooms.
 * Loads clan data, rejoins players to their clan, and broadcasts updates to clan members. The member row read before the
 * clan load is joined only when it is still the stored membership, checked one after the received members changes of
 * the clan (ClanCrossServerStateSync membersChangesLock): a clan no longer loaded, a membership kept as removed, or a
 * member the clan does not list with that row whose stored row is gone or another one, joins no clan and gets the clan
 * initialize message, so a member removed while it logged in never joins back with its deleted row.
 *
 */

const { ClanFactory } = require('../clan-factory');
const { ClanUpdatesHandler } = require('../clan-updates-handler');
const { KeyedOperationsLock } = require('../../../game/server/memory/keyed-operations-lock');
const { TeamsConst } = require('../../constants');
const { Logger, sc } = require('@reldens/utils');

/**
 * @typedef {import('../../../rooms/server/state').PlayerState} PlayerState
 * @typedef {import('../../../rooms/server/scene').RoomScene} RoomScene
 * @typedef {import('../plugin').TeamsPlugin} TeamsPlugin
 * @typedef {import('../../../config/server/manager').ConfigManager} ConfigManager
 * @typedef {import('@reldens/storage').BaseDriver} BaseDriver
 */
class CreatePlayerClanHandler
{

    /**
     * @param {ConfigManager} config
     * @param {TeamsPlugin} teamsPlugin
     */
    constructor(config, teamsPlugin)
    {
        /** @type {ConfigManager} */
        this.config = config;
        /** @type {Object} */
        this.sharedProperties = this.config.get('client/ui/clan/sharedProperties');
        /** @type {BaseDriver} */
        this.clanMembersRepository = teamsPlugin.dataServer.getEntity('clanMembers');
        /** @type {KeyedOperationsLock} */
        this.clansLoadsLock = new KeyedOperationsLock();
    }

    /**
     * @param {Object} client
     * @param {PlayerState} playerSchema
     * @param {RoomScene} room
     * @param {TeamsPlugin} teamsPlugin
     * @returns {Promise<boolean>}
     */
    async enrichPlayerWithClan(client, playerSchema, room, teamsPlugin)
    {
        let startEvent = {client, playerSchema, room, teamsPlugin, continueProcess: true};
        teamsPlugin.events.emit('reldens.beforeEnrichPlayerWithClan', startEvent);
        if(!startEvent.continueProcess){
            return false;
        }
        // @TODO - BETA - Improve login performance, avoid query by getting config from existent player schema.
        let clanMemberModel = await this.clanMembersRepository.loadOneByWithRelations(
            'player_id',
            playerSchema.player_id,
            ['related_players']
        );
        if(!clanMemberModel){
            client.send('*', {act: TeamsConst.ACTIONS.CLAN_INITIALIZE, listener: TeamsConst.CLAN_KEY});
            return true;
        }
        let clan = await this.loadClan(teamsPlugin, clanMemberModel.clan_id, playerSchema, client);
        if(!clan){
            Logger.error('Loading clan by ID "'+clanMemberModel.clan_id+'" not found.', clan);
            return false;
        }
        let isJoined = await clan.serversSync.membersChangesLock.queue(String(clan.id), async () => {
            try {
                let membershipId = String(sc.get(clanMemberModel, 'id', ''));
                let isStoredMembership = clan === teamsPlugin.clans[clan.id]
                    && !sc.hasOwn(clan.serversSync.removedMembershipIds, membershipId)
                    && (
                        membershipId === String(sc.get(clan.members[clanMemberModel.player_id], 'id', ''))
                        || membershipId === String(sc.get(
                            await this.clanMembersRepository.loadOneBy('player_id', clanMemberModel.player_id),
                            'id',
                            ''
                        ))
                    );
                if(!isStoredMembership){
                    Logger.info('Clan membership "'+clanMemberModel.id+'" ended while the player logged in.');
                    return false;
                }
                clan.join(playerSchema, client, clanMemberModel);
                playerSchema.setPrivate('clan', clanMemberModel.clan_id);
                return true;
            } catch (error) {
                Logger.error('Clan membership check error, no clan joined.', clanMemberModel.id, error.message);
                return false;
            }
        });
        if(!isJoined){
            client.send('*', {act: TeamsConst.ACTIONS.CLAN_INITIALIZE, listener: TeamsConst.CLAN_KEY});
            return true;
        }
        let endEvent = {client, playerSchema, room, teamsPlugin, continueProcess: true};
        teamsPlugin.events.emit('reldens.beforeEnrichPlayerWithClanUpdate', endEvent);
        if(!endEvent.continueProcess){
            return false;
        }
        let isUpdated = ClanUpdatesHandler.updateClanPlayers(clan);
        await clan.serversSync.sendUpdate(clan, clan.id);
        return isUpdated;
    }

    /**
     * @param {TeamsPlugin} teamsPlugin
     * @param {number|string} clanId
     * @param {PlayerState} playerSchema
     * @param {Object} client
     * @returns {Promise<Object|boolean>}
     */
    async loadClan(teamsPlugin, clanId, playerSchema, client)
    {
        let clan = sc.get(teamsPlugin.clans, clanId, false);
        if(clan){
            //Logger.debug('Loading clan from plugin with ID "'+clanId+'".');
            return clan;
        }
        //Logger.debug('Clan with ID "'+clanId+'" not loaded, creating it.');
        return await this.clansLoadsLock.share(
            clanId,
            () => ClanFactory.create(clanId, playerSchema, client, this.sharedProperties, teamsPlugin)
        );
    }
}

module.exports.CreatePlayerClanHandler = CreatePlayerClanHandler;
