/**
 *
 * Reldens - Team
 *
 * Represents a team of players with shared modifiers and properties.
 * Manages team membership, modifier application/reversion, and client tracking. The owner joining again (after a
 * scene change) replaces the owner player and client of the team, so the owner messages reach its current client.
 * The members playing on another server are kept as remote players (their server URL and their mapped team data, with
 * no client and no modifiers here), the owner can be one of them, and a remote member joining on this server becomes a
 * local member. Each join keeps the membership ID it is given: a new one for an accepted invite, the same one for the
 * scene changes and the moves between servers of that membership.
 *
 */

const { SharedModifiersGroup } = require('./shared-modifiers-group');
const { ErrorManager, sc } = require('@reldens/utils');

/**
 * @typedef {import('../../rooms/server/state').PlayerState} PlayerState
 */
class Team extends SharedModifiersGroup
{

    /**
     * @param {Object} props
     */
    constructor(props)
    {
        super(props);
        /** @type {PlayerState|boolean} */
        this.owner = sc.get(props, 'owner', false);
        if(false === this.owner){
            ErrorManager.error('Team owner undefined.', props);
        }
        /** @type {Object|boolean} */
        this.ownerClient = sc.get(props, 'ownerClient', false);
        if(false === this.ownerClient && !sc.hasOwn(this.remotePlayers, this.owner.player_id)){
            ErrorManager.error('Team owner client undefined.', props);
        }
        let players = {};
        let clients = {};
        players[this.owner.player_id] = this.owner;
        clients[this.owner.player_id] = this.ownerClient;
        /** @type {Object} */
        this.players = sc.get(props, 'players', players);
        /** @type {Object} */
        this.clients = sc.get(props, 'clients', clients);
    }

    /**
     * @param {PlayerState} playerSchema
     * @param {Object} client
     * @param {string} membershipId
     * @returns {boolean}
     */
    join(playerSchema, client, membershipId)
    {
        delete this.remotePlayers[playerSchema.player_id];
        this.players[playerSchema.player_id] = playerSchema;
        this.clients[playerSchema.player_id] = client;
        this.membershipIds[playerSchema.player_id] = String(membershipId);
        if(this.owner.player_id === playerSchema.player_id){
            this.owner = playerSchema;
            this.ownerClient = client;
        }
        return this.applyModifiers(playerSchema);
    }

    /**
     * @param {PlayerState} playerSchema
     * @returns {boolean}
     */
    leave(playerSchema)
    {
        this.revertModifiers(playerSchema);
        playerSchema.currentTeam = false;
        delete this.clients[playerSchema.player_id];
        delete this.players[playerSchema.player_id];
        return true;
    }

}

module.exports.Team = Team;