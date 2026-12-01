/**
 *
 * Reldens - SharedModifiersGroup
 *
 * Base class of the player groups (teams and clans) with their level and shared properties, that apply their shared
 * modifiers to the joined players and revert them when the players leave. Applying or reverting stops on the first
 * modifier that does not reach the expected state. The members playing on other servers are kept as remote players
 * (their server URL and their mapped data, with no client and no modifiers here), updated by the group servers sync,
 * which also keeps here the servers that did not answer the last group update (their members were dropped) and, for
 * each server, the newest group update ID whose answers are outdated. Every membership has its own ID (membershipIds of
 * the members playing here, membershipId of each remote member: a new one on each team join, the stored member row ID
 * for a clan), and the IDs of the remote memberships removed here are kept (removedMembershipIds), so an older members
 * list of another server never adds a removed member again, while a new membership of that player is applied.
 *
 */

const { ModifierConst } = require('@reldens/modifiers');
const { sc } = require('@reldens/utils');

/**
 * @typedef {import('../../rooms/server/state').PlayerState} PlayerState
 * @typedef {import('@reldens/modifiers').Modifier} Modifier
 * @typedef {import('./group-cross-server-state-sync').GroupCrossServerStateSync} GroupCrossServerStateSync
 */
class SharedModifiersGroup
{

    /**
     * @param {Object} props
     */
    constructor(props)
    {
        /** @type {number|Object} */
        this.level = sc.get(props, 'level', 1);
        /** @type {Object<string, Modifier>} */
        this.modifiers = sc.get(props, 'modifiers', {});
        /** @type {Object} */
        this.sharedProperties = sc.get(props, 'sharedProperties', {});
        /** @type {Object<string, {serverUrl: string, loginCount: number, membershipId: string, data: Object}>} */
        this.remotePlayers = sc.get(props, 'remotePlayers', {});
        /** @type {Object<string, string>} */
        this.membershipIds = sc.get(props, 'membershipIds', {});
        /** @type {Object<string, boolean>} */
        this.removedMembershipIds = {};
        /** @type {GroupCrossServerStateSync|boolean} */
        this.serversSync = sc.get(props, 'serversSync', false);
        /** @type {Array<string>} */
        this.unansweredServersUrls = [];
        /** @type {Object<string, number>} */
        this.outdatedUpdateIds = {};
    }

    /**
     * @param {PlayerState|Object} playerSchema
     * @returns {boolean}
     */
    applyModifiers(playerSchema)
    {
        return this.updateModifiers(playerSchema, 'apply', ModifierConst.MOD_APPLIED);
    }

    /**
     * @param {PlayerState|Object} playerSchema
     * @returns {boolean}
     */
    revertModifiers(playerSchema)
    {
        return this.updateModifiers(playerSchema, 'revert', ModifierConst.MOD_REVERTED);
    }

    /**
     * @param {PlayerState|Object} playerSchema
     * @param {string} modifierMethod
     * @param {number} expectedState
     * @returns {boolean}
     */
    updateModifiers(playerSchema, modifierMethod, expectedState)
    {
        for(let i of Object.keys(this.modifiers)){
            let modifier = this.modifiers[i];
            modifier[modifierMethod](playerSchema);
            if(expectedState !== modifier.state){
                return false;
            }
        }
        return true;
    }

}

module.exports.SharedModifiersGroup = SharedModifiersGroup;
