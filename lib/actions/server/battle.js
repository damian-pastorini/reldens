/**
 *
 * Reldens - Battle
 *
 * Base battle system handling combat execution and player death/revive logic. A player revived in place whose death
 * position is taken (another player stands on it, the dead body left the world) is revived on the nearest free tile
 * (WorldWalkableNodesAroundProvider.fetchFreePlayerPosition), so it never pushes that player. The revived stats are
 * saved in their own try (saveRevivedPlayerStats): a rejected save is logged and the revive still broadcasts REVIVED,
 * so the client closes its game over box; the stats are stored on the next save.
 *
 */

const { BattleEndAction } = require('./battle-end-action');
const { PlayerDeathEvent } = require('./events/player-death-event');
const { WorldWalkableNodesAroundProvider } = require('../../world/server/world-walkable-nodes-around-provider');
const { ActionsConst } = require('../constants');
const { GameConst } = require('../../game/constants');
const { Logger, sc } = require('@reldens/utils');

/**
 * @typedef {import('@reldens/utils').EventsManager} EventsManager
 * @typedef {import('../../users/server/player').Player} Player
 * @typedef {import('../../rooms/server/scene').RoomScene} RoomScene
 * @typedef {import('./events/player-death-event').PlayerDeathEventProps} PlayerDeathEventProps
 *
 * @typedef {Object} BattleProps
 * @property {number|boolean} [battleTimeOff]
 * @property {string} [timerType]
 * @property {EventsManager} [events]
 * @property {number} [gameOverTimeOut]
 */
class Battle
{

    /**
     * @param {BattleProps} props
     */
    constructor(props)
    {
        /** @type {Object<string, Object>} */
        this.inBattleWith = {};
        /** @type {number|boolean} */
        this.battleTimeOff = props.battleTimeOff || false;
        /** @type {Object|false} */
        this.battleTimer = false;
        /** @type {number} */
        this.gameOverTimeOut = props.gameOverTimeOut;
        /** @type {string} */
        this.timerType = props.timerType || ActionsConst.BATTLE_TYPE_PER_TARGET;
        /** @type {number|boolean} */
        this.lastAttack = false;
        /** @type {string|boolean} */
        this.lastAttackKey = false;
        /** @type {EventsManager} */
        this.events = props.events;
    }

    /**
     * @param {Player} playerSchema
     * @param {Object} target
     * @returns {Promise<Object|boolean>}
     */
    async runBattle(playerSchema, target)
    {
        let playerState = playerSchema?.state?.inState;
        if(GameConst.STATUS.ACTIVE !== playerState){
            Logger.error('Battle inactive player with ID "'+playerSchema.player_id+'".', playerState);
            delete this.inBattleWith[target.id];
            return false;
        }
        let targetState = target?.state?.inState;
        if(targetState && GameConst.STATUS.ACTIVE.toString() !== targetState.toString()){
            //Logger.debug('Inactive target ID "'+(target.uid || target.player_id)+'" in state "'+targetState+'".');
            delete this.inBattleWith[target.id];
            return false;
        }
        // @NOTE: each attack will have different properties to validate like range, delay, etc.
        let currentAction = this.getCurrentAction(playerSchema);
        if(!currentAction){
            Logger.error('Actions not defined for this player with ID "'+playerSchema.player_id+'".');
            delete this.inBattleWith[target.id];
            return false;
        }
        currentAction.currentBattle = this;
        this.lastAttackKey = currentAction.key;
        let executeResult = await currentAction.execute(target);
        // include the target in the battle list:
        this.lastAttack = Date.now();
        this.inBattleWith[target.id] = {target: target, time: this.lastAttack, battleTimer: false};
        let useTimerObj = this;
        if(this.timerType === ActionsConst.BATTLE_TYPE_PER_TARGET){
            useTimerObj = this.inBattleWith[target.id];
        }
        this.setTimerOn(useTimerObj, target);
        playerSchema.currentAction = false; // reset action.
        return executeResult;
    }

    /**
     * @param {Player} playerSchema
     * @returns {Object}
     */
    getCurrentAction(playerSchema)
    {
        let currentAction = playerSchema.currentAction;
        return sc.get(
            playerSchema.actions,
            currentAction,
            playerSchema.skillsServer.classPath.currentSkills[currentAction]
        );
    }

    /**
     * @param {Object} useTimerObj
     * @param {Object} target
     */
    setTimerOn(useTimerObj, target)
    {
        if(useTimerObj.battleTimer){
            clearTimeout(useTimerObj.battleTimer);
            delete this.inBattleWith[target.id];
        }
        if(this.battleTimeOff){
            useTimerObj.battleTimer = setTimeout(() => {
                delete this.inBattleWith[target.id];
            }, this.battleTimeOff);
        }
    }

    /**
     * @param {Object} targetClient
     * @param {Player} targetSchema
     * @param {RoomScene} room
     * @param {Player} [attackerPlayer]
     * @returns {Promise<boolean>}
     */
    async updateTargetClient(targetClient, targetSchema, room, attackerPlayer)
    {
        if(!targetSchema.stats){
            Logger.warning('Target schema for player (ID: '+targetSchema?.player_id+') with undefined stats.');
            return false;
        }
        let affectedProperty = room.config.get('client/actions/skills/affectedProperty');
        if(0 === targetSchema.stats[affectedProperty]){
            return await this.clientDeathUpdate(targetSchema, room, targetClient, affectedProperty, attackerPlayer);
        }
        return await room.savePlayerStats(targetSchema, targetClient);
    }

    /**
     * @param {Player} targetSchema
     * @param {RoomScene} room
     * @param {Object} targetClient
     * @param {string} affectedProperty
     * @param {Player} [attackerPlayer]
     * @returns {Promise<boolean>}
     */
    async clientDeathUpdate(targetSchema, room, targetClient, affectedProperty, attackerPlayer)
    {
        if(!targetSchema.player_id){
            Logger.error('Target is not a player.', targetSchema.player_id);
            return false;
        }
        if(targetSchema.isDeath() || targetSchema.isDisabled()){
            //Logger.debug('Target is already death.', targetSchema.player_id);
            // expected when multiple enemies get the player life = 0 as response from the last hit in battle:
            return false;
        }
        //Logger.debug('Player with ID "'+targetSchema.player_id+'" is death.');
        await room.events.emit('reldens.playerDeath', await this.applyDeath({
            targetSchema,
            room,
            targetClient,
            affectedProperty,
            attackerPlayer,
            reviveDelayMs: this.gameOverTimeOut
        }));
        return false;
    }

    /**
     * @param {PlayerDeathEventProps} props
     * @returns {Promise<PlayerDeathEvent>}
     */
    async applyDeath(props)
    {
        let targetSchema = props.targetSchema;
        let room = props.room;
        room.deactivatePlayer(targetSchema, GameConst.STATUS.DEATH);
        let actionData = new BattleEndAction(
            targetSchema.state.x,
            targetSchema.state.y,
            targetSchema.sessionId,
            this.lastAttackKey
        );
        let body = targetSchema.physicalBody;
        room.roomWorld.removeBodies.push(body);
        room.broadcast('*', actionData);
        await room.savePlayerState(targetSchema.sessionId);
        props.targetClient.send('*', {act: GameConst.GAME_OVER});
        await room.savePlayerStats(targetSchema, props.targetClient);
        let revivePlayerCallback = async () => {
            return await this.revivePlayer(room, body, targetSchema, props.affectedProperty, props.targetClient);
        };
        targetSchema.setPrivate(
            ActionsConst.DEATH.PRIVATE_DATA.PLAYER_DEATH_TIMER,
            setTimeout(revivePlayerCallback, props.reviveDelayMs)
        );
        return new PlayerDeathEvent(Object.assign({revivePlayerCallback}, props));
    }

    /**
     * @param {RoomScene} room
     * @param {Object} body
     * @param {Player} targetSchema
     * @param {string} affectedProperty
     * @param {Object} targetClient
     * @returns {Promise<boolean>}
     */
    async revivePlayer(room, body, targetSchema, affectedProperty, targetClient)
    {
        if(!room.roomWorld){
            Logger.critical('Room world not available to set player death timer.');
            return false;
        }
        let sessionId = targetSchema.sessionId;
        if(!room.activePlayerBySessionId(sessionId, room.roomId)){
            // @NOTE: expected if the player disconnected while is death and timer keeps running after disconnection.
            return false;
        }
        try {
            room.roomWorld.removeBodies = room.roomWorld.removeBodies.filter(removeBody => removeBody !== body);
            let revivePosition = WorldWalkableNodesAroundProvider.fetchFreePlayerPosition(
                room,
                {x: body.position[0], y: body.position[1]},
                (worldBody) => worldBody === body
            );
            body.position[0] = revivePosition.x;
            body.position[1] = revivePosition.y;
            targetSchema.state.x = revivePosition.x;
            targetSchema.state.y = revivePosition.y;
            if(sc.isFunction(room.roomWorld.addBody)){
                room.roomWorld.addBody(body);
            }
            room.activatePlayer(targetSchema, GameConst.STATUS.ACTIVE);
            // player is dead! reinitialize the stats using its base value:
            targetSchema.stats[affectedProperty] = targetSchema.statsBase[affectedProperty];
            await this.saveRevivedPlayerStats(room, targetSchema, targetClient);
            room.broadcast('*', {act: GameConst.REVIVED, t: sessionId, x: targetSchema.state.x, y: targetSchema.state.y});
            //Logger.debug('Revived: '+targetSchema.player_id+' ('+ sessionId+' / '+targetSchema.state.inState+')');
            return true;
        } catch (error) {
            Logger.error('There was an error trying to revive the player.', error.message);
        }
        return false;
    }

    /**
     * @param {RoomScene} room
     * @param {Player} targetSchema
     * @param {Object} targetClient
     * @returns {Promise<void>}
     */
    async saveRevivedPlayerStats(room, targetSchema, targetClient)
    {
        try {
            await room.savePlayerStats(targetSchema, targetClient);
        } catch (error) {
            Logger.error('Revived player stats save error.', targetSchema.player_id, error.message);
        }
    }
}

module.exports.Battle = Battle;
