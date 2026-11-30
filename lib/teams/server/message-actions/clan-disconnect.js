/**
 *
 * Reldens - ClanDisconnect
 *
 * Handles player disconnection from a clan when leaving the game.
 * Removes player from active clan members, sends disconnect updates, and manages clan cleanup. A scene change keeps the
 * clan connection, a server change disconnects it (disconnectPlayer). The other clan servers are updated before the
 * reldens.clanDisconnectAfterSendUpdate event, so a listener that stops the local update never keeps the member
 * listed online on the other servers.
 *
 */

const { ClanUpdatesHandler } = require('../clan-updates-handler');
const { TeamsConst } = require('../../constants');
const { Logger } = require('@reldens/utils');

/**
 * @typedef {import('../../../rooms/server/state').PlayerState} PlayerState
 * @typedef {import('../plugin').TeamsPlugin} TeamsPlugin
 */
class ClanDisconnect
{

    /**
     * @param {PlayerState} playerSchema
     * @param {TeamsPlugin} teamsPlugin
     * @returns {Promise<boolean>}
     */
    static async execute(playerSchema, teamsPlugin)
    {
        // @TODO - BETA - Consider extend TeamLeave.
        if(!playerSchema){
            //Logger.debug('Player already left, will not disconnect from clan.');
            return false;
        }
        if(playerSchema?.physicalBody?.isChangingScene){
            //Logger.debug('Player is changing scene, avoid disconnect clan update.');
            return false;
        }
        return await this.disconnectPlayer(playerSchema, teamsPlugin);
    }

    /**
     * @param {PlayerState} playerSchema
     * @param {TeamsPlugin} teamsPlugin
     * @returns {Promise<boolean>}
     */
    static async disconnectPlayer(playerSchema, teamsPlugin)
    {
        let clanId = playerSchema?.privateData?.clan;
        if(!clanId){
            Logger.debug('Clan ID not found in current player ID "'+playerSchema.player_id+'" for disconnection.');
            return false;
        }
        let clan = teamsPlugin.clans[clanId];
        if(!clan){
            Logger.error('Player "'+playerSchema.player_id+'" current clan "'+clanId+'" not found for disconnection.');
            return false;
        }
        // @NOTE: the way this works is by making the clients leave the clan and then updating the remaining players.
        let playerId = playerSchema.player_id;
        let client = clan.clients[playerId];
        if(1 === client?.ref?.readyState){
            let sendUpdate = {
                act: TeamsConst.ACTIONS.CLAN_LEFT,
                id: clan.owner.player_id,
                listener: TeamsConst.KEY
            };
            await teamsPlugin.events.emit('reldens.clanDisconnectBeforeSendUpdate', {
                playerId,
                sendUpdate,
                playerSchema,
                teamsPlugin
            });
            client.send('*', sendUpdate);
        }
        clan.disconnect(clan.players[playerId]);
        let afterDisconnectKeys = Object.keys(clan.players);
        if(0 === afterDisconnectKeys.length){
            Logger.info('Last player on clan disconnected.');
            delete teamsPlugin.clans[clanId];
            await clan.serversSync.sendUpdate(clan, clan.id);
            return true;
        }
        let isServersUpdated = await clan.serversSync.sendUpdate(clan, clan.id);
        let event = {playerSchema, teamsPlugin, continueLeave: true};
        await teamsPlugin.events.emit('reldens.clanDisconnectAfterSendUpdate', event);
        if(!event.continueLeave){
            Logger.info('Stopped event "clanDisconnectAfterSendUpdate", the other clan servers were updated.');
            return false;
        }
        ClanUpdatesHandler.updateClanPlayers(clan);
        return isServersUpdated;
    }

}

module.exports.ClanDisconnect = ClanDisconnect;
