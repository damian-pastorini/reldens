/**
 *
 * Reldens - Player
 *
 * Colyseus Schema representing a player in the game session. It keeps the stored login count of its session user
 * (loginCount), so a higher stored one tells a newer login of the account, and isOutdatedSession once the end of its
 * outdated session started, so a leave of its client while that end runs saves nothing either.
 *
 */

const { SyncSchemaDriver } = require('../../sync/shared/colyseus/sync-schema-driver');
const { Schema, type } = SyncSchemaDriver;
const { BodyState } = require('../../world/server/body-state');
const { GameConst } = require('../../game/constants');
const { sc } = require('@reldens/utils');

class Player extends Schema
{

    /**
     * @param {Object} data
     * @param {string} sessionId
     */
    constructor(data, sessionId)
    {
        super();
        let player = data.player;
        // @TODO - BETA - Replace "id" to be "player_id" and set the ID from the model as userId.
        this.userId = data.id.toString(); // this is the user_id from the storage
        // @TODO - BETA - Use camelCase on player_id.
        this.player_id = player.id.toString(); // this is the player_id from the storage
        this.sessionId = sessionId;
        this.broadcastKey = sessionId;
        this.roleId = data.role_id;
        this.status = data.status;
        this.username = data.username;
        this.playerName = player.name;
        this.physicalBody = false;
        this.eventsPrefix = 'p'+player.id+'.'+this.sessionId;
        // body state contains the scene and position data:
        this.state = new BodyState(player.state);
        // @NOTE: stats can't be a schema because is private data manually handled.
        this.stats = player.stats; // this is the current value
        this.statsBase = player.statsBase; // this is the base or max value
        this.avatarKey = GameConst.IMAGE_PLAYER;
        this.playedTime = data.played_time;
        this.loginCount = Number(sc.get(data, 'login_count', 0));
        this.isOutdatedSession = false;
        // @TODO - BETA - Look for references where we assign data on the player using dynamic properties and move
        //   the data inside this privateData property. For example: playerSchema.currentAction, actions, inventory,
        //   skillsServer, physicalBody, etc. should become playerSchema.privateData.currentAction.
        this.privateData = {};
        this.customData = {};
    }

    /**
     * @param {string} key
     * @returns {any}
     */
    getPrivate(key)
    {
        return this.privateData[key] || null;
    }

    /**
     * @param {string} key
     * @param {any} data
     * @returns {any}
     */
    setPrivate(key, data)
    {
        return this.privateData[key] = data;
    }

    /**
     * @param {string} key
     * @returns {any}
     */
    getCustom(key)
    {
        return this.customData[key] || null;
    }

    /**
     * @param {string} key
     * @param {any} data
     * @returns {any}
     */
    setCustom(key, data)
    {
        return this.customData[key] = data;
    }

    /**
     * @returns {string}
     */
    eventUniqueKey()
    {
        return this.eventsPrefix+'.'+(new Date()).getTime();
    }

    /**
     * @returns {Object}
     */
    getPosition()
    {
        return {
            x: this.state.x,
            y: this.state.y
        };
    }

    /**
     * @param {Object} playerSchema
     * @returns {void}
     */
    syncPlayer(playerSchema)
    {
        this.roleId = playerSchema.roleId;
        this.status = playerSchema.status;
        this.username = playerSchema.username;
        this.playerName = playerSchema.playerName;
        this.state.sync(playerSchema.state);
        this.stats = playerSchema.stats;
        this.statsBase = playerSchema.statsBase;
        this.avatarKey = playerSchema.avatarKey;
        this.playedTime = playerSchema.playedTime;
        this.privateData = playerSchema.privateData;
        this.customData = playerSchema.customData;
        return this;
    }

    inState(inStateValue)
    {
        return this.state.inState === inStateValue;
    }

    isDeath()
    {
        return GameConst.STATUS.DEATH === this.state.inState;
    }

    isDisabled()
    {
        return GameConst.STATUS.DISABLED === this.state.inState;
    }

}

type('string')(Player.prototype, 'sessionId');
type('string')(Player.prototype, 'player_id');
type('string')(Player.prototype, 'username');
type('string')(Player.prototype, 'playerName');
type('number')(Player.prototype, 'playedTime');
type('string')(Player.prototype, 'status');
type('string')(Player.prototype, 'avatarKey');
type('string')(Player.prototype, 'broadcastKey');
type(BodyState)(Player.prototype, 'state');

module.exports.Player = Player;
