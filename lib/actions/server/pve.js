/**
 *
 * Reldens - Pve
 *
 * Handles player versus environment (NPC/enemy) combat logic. Every hit between the enemy and a player keeps the time
 * of that hit: every startBattleWith call (the player skills, physical included, and the bodies hit) and every enemy
 * attack, while the enemy own battle loop (continueBattleWith) keeps none; the battle start counts as the first hit and
 * the hits of a player the enemy is not fighting (busy with another player) are ignored. With a chase time out
 * ("actions/pve/chaseTimeOut", read on every chase) the enemy that has to chase a player leaves the battle and goes back
 * to its origin once that time passed since the last hit, so a player that runs far enough escapes. A battle keeps one
 * pending turn per player, and a turn whose action is still waiting waits for it instead of chasing.
 *
 */

const { Battle } = require('./battle');
const { BattleTurnTimers } = require('./battle-turn-timers');
const { BattleEndAction } = require('./battle-end-action');
const { BattleEndedEvent } = require('./events/battle-ended-event');
const { ActionsConst } = require('../constants');
const { GameConst } = require('../../game/constants');
const { Logger, sc } = require('@reldens/utils');

/**
 * @typedef {import('../../users/server/player').Player} Player
 * @typedef {import('../../rooms/server/scene').RoomScene} RoomScene
 */
class Pve extends Battle
{

    /**
     * @param {Object} props
     */
    constructor(props)
    {
        super(props);
        /** @type {boolean} */
        this.chaseMultiple = sc.get(props, 'chaseMultiple', false);
        /** @type {Function} */
        this.fetchChaseTimeOut = sc.get(props, 'fetchChaseTimeOut', () => ActionsConst.PVE.DEFAULTS.CHASE_TIME_OUT);
        /** @type {Object<string, boolean>} */
        this.inBattleWithPlayers = {};
        /** @type {Object<string, number>} */
        this.lastHitAt = {};
        /** @type {BattleTurnTimers} */
        this.battleTurnTimers = new BattleTurnTimers();
        /** @type {boolean} */
        this.isBattleEndProcessing = false;
        /** @type {string} */
        this.uid = sc.randomChars(8)+'-'+(new Date()).getTime();
    }

    /**
     * @param {Object} targetObject
     */
    setTargetObject(targetObject)
    {
        this.targetObject = targetObject;
    }

    /**
     * @param {Player} playerSchema
     * @param {Object} target
     * @param {RoomScene} roomScene
     * @returns {Promise<boolean>}
     */
    async runBattle(playerSchema, target, roomScene)
    {
        //Logger.debug('Running Battle between "'+playerSchema.sessionId+'" and "'+target.id+'".', this.uid);
        if(GameConst.STATUS.ACTIVE !== playerSchema.state.inState){
            //Logger.debug('PvE inactive player.', playerSchema.state.inState);
            delete this.inBattleWith[target.id];
            return false;
        }
        if(!this.targetObject){
            // @NOTE: this will be the expected case when the player was killed in between different NPCs attacks.
            // Logger.debug('Target Object reference removed.');
            return false;
        }
        let affectedProperty = roomScene.config.get('client/actions/skills/affectedProperty');
        // @TODO - BETA - Target affected property could be passed on the target object.
        if(!affectedProperty){
            Logger.error('Affected property configuration is missing');
            return false;
        }
        //Logger.debug('Run Battle - Object:', this.targetObject?.uid, this.targetObject.stats[affectedProperty]);
        if(0 >= this.targetObject.stats[affectedProperty]){
            // Logger.debug('Target object affected property is zero.');
            await this.battleEnded(playerSchema, roomScene);
            return false;
        }
        // @TODO - BETA - Make PvP available by configuration.
        // @NOTE: run battle method is for when the player attacks any target. PVE can be started in different ways,
        // depending on how the current enemy-object was implemented, for example the PVE can start when the player just
        // collides with the enemy (instead of attack it) an aggressive enemy could start the battle automatically.
        let attackResult = await super.runBattle(playerSchema, target, roomScene);
        await this.events.emit('reldens.runBattlePveAfter', {playerSchema, target, roomScene, attackResult});
        if(!attackResult){
            // @NOTE: the attack result can be false because different reasons, for example it could be a physical
            // attack for which matter we won't start the battle until the physical body hits the target.
            return false;
        }
        if(!sc.hasOwn(target.stats, affectedProperty)){
            Logger.error('Affected property is not present on target stats.', Object.keys(target.stats));
            return false;
        }
        let affectedPropertyTargetValue = Number(sc.get(target.stats, affectedProperty, 0));
        if(0 < affectedPropertyTargetValue){
            return await this.startBattleWith(playerSchema, roomScene);
        }
        // physical attacks or effects will run the battleEnded, normal attacks or effects will hit this case:
        return await this.battleEnded(playerSchema, roomScene);
    }

    /**
     * @param {Player} playerSchema
     * @param {RoomScene} room
     * @returns {Promise<boolean>}
     */
    async startBattleWith(playerSchema, room)
    {
        this.registerPlayerHit(playerSchema?.player_id);
        return await this.continueBattleWith(playerSchema, room);
    }

    /**
     * @param {Player} playerSchema
     * @param {RoomScene} room
     * @returns {Promise<boolean>}
     */
    async continueBattleWith(playerSchema, room)
    {
        //Logger.debug('Starts PvE', playerSchema?.player_id, this.targetObject?.uid);
        if(!this.targetObject){
            // @NOTE: this will be the expected case when the player was killed in between different NPCs attacks.
            // Logger.debug('Target Object reference removed.');
            return false;
        }
        let affectedProperty = room.config.get('client/actions/skills/affectedProperty');
        // Logger.debug('Start Battle - Object:', this.targetObject?.uid, this.targetObject.stats[affectedProperty]);
        if(0 >= this.targetObject.stats[affectedProperty]){
            // Logger.debug('Target object affected property is zero.');
            return false;
        }
        if(0 === (this.targetObject.actionsKeys?.length ?? 0)){
            Logger.warning('Target Object does not have any actions assigned.');
            this.leaveBattle(playerSchema);
            return false;
        }
        let targetObjectWorld = this.targetObject.objectBody?.world;
        let objectWorldKey = targetObjectWorld?.worldKey;
        let playerWorld = playerSchema?.physicalBody?.world;
        let playerWorldKey = playerWorld?.worldKey;
        if(!objectWorldKey || !playerWorldKey || objectWorldKey !== playerWorldKey){
            if(playerWorldKey){
                Logger.debug('World keys check failed:', playerWorld.sceneName, {objectWorldKey, playerWorldKey});
            }
            // playerWorldKey will be null while the player is dead because the removeBody
            // Logger.debug('Leaving battle, world keys check failed.', playerSchema.player_id);
            this.leaveBattle(playerSchema);
            return false;
        }
        if(
            !room?.roomWorld
            || !room?.state
            || !playerSchema
            || !room.playerBySessionIdFromState(playerSchema.sessionId)
        ){
            //Logger.debug('Room or player missing references.');
            // @NOTE: leaveBattle is used for when the player can't be reached anymore or disconnected.
            this.leaveBattle(playerSchema);
            return false;
        }
        if(!playerSchema.stats){
            Logger.debug('Player not ready yet to be attacked.');
            this.leaveBattle(playerSchema);
            return false;
        }
        // if target (npc) is already in battle with another player then ignore the current attack:
        if(this.isBusyWithAnotherPlayer(playerSchema.player_id)){
            Logger.debug('Object already in battle with player "'+playerSchema.player_id+'".');
            return false;
        }
        this.inBattleWithPlayers[playerSchema.player_id] = true;
        if(!sc.hasOwn(this.lastHitAt, playerSchema.player_id)){
            this.lastHitAt[playerSchema.player_id] = Date.now();
        }
        let objectAction = this.pickRandomActionFromObject();
        objectAction.room = room;
        objectAction.currentBattle = this;
        if(!objectAction.validate()){
            // @NOTE: none logs here because it will create a (useless) log entry everytime an NPC tries to attack.
            // expected when for example the action is out of range or has a skill delay, then we restart the battle:
            if(!objectAction.canActivate || objectAction.owner.isCasting){
                return this.waitForBattleTurn(playerSchema, room, objectAction);
            }
            return this.chasePlayer(playerSchema, room, objectAction);
        }
        let ownerPos = {x: this.targetObject.state.x, y: this.targetObject.state.y};
        let targetPos = {x: playerSchema.state.x, y: playerSchema.state.y};
        let inRange = objectAction.isInRange(ownerPos, targetPos);
        if(inRange){
            this.isBattleEndProcessing = false;
            return await this.attackInRange(objectAction, playerSchema, room);
        }
        return this.chasePlayer(playerSchema, room, objectAction);
    }

    /**
     * @param {number} playerId
     * @returns {boolean}
     */
    registerPlayerHit(playerId)
    {
        if(!playerId || this.isBusyWithAnotherPlayer(playerId)){
            return false;
        }
        this.lastHitAt[playerId] = Date.now();
        return true;
    }

    /**
     * @param {number} playerId
     * @returns {boolean}
     */
    isBusyWithAnotherPlayer(playerId)
    {
        return !this.chaseMultiple
            && 0 < Object.keys(this.inBattleWithPlayers).length
            && !this.inBattleWithPlayers[playerId];
    }

    /**
     * @returns {Object}
     */
    pickRandomActionFromObject()
    {
        let actionsKeys = this.targetObject.actionsKeys;
        return this.targetObject.actions[actionsKeys[Math.floor(Math.random() * actionsKeys.length)]];
    }

    /**
     * @param {Player} playerSchema
     * @param {RoomScene} room
     * @param {Object} objectAction
     * @returns {boolean|Promise<void>}
     */
    chasePlayer(playerSchema, room, objectAction)
    {
        if(this.isChaseTimedOut(playerSchema.player_id)){
            Logger.debug('Leave battle, chase time out.', playerSchema.player_id);
            return this.leaveBattle(playerSchema);
        }
        let chaseResult = this.targetObject.chaseBody(playerSchema.physicalBody);
        if(chaseResult && 0 < chaseResult.length){
            return this.startBattleWithDelay(playerSchema, room, objectAction);
        }
        Logger.debug('Leave battle, chase result failed.');
        return this.leaveBattle(playerSchema);
    }

    /**
     * @param {number} playerId
     * @returns {boolean}
     */
    isChaseTimedOut(playerId)
    {
        let chaseTimeOut = Number(this.fetchChaseTimeOut());
        let lastHitAt = this.lastHitAt[playerId];
        if(!(0 < chaseTimeOut) || !lastHitAt){
            return false;
        }
        return Date.now() - lastHitAt >= chaseTimeOut;
    }

    /**
     * @param {Object} objectAction
     * @param {Player} playerSchema
     * @param {RoomScene} room
     * @returns {Promise<boolean|Promise<void>>}
     */
    async attackInRange(objectAction, playerSchema, room)
    {
        if(this.targetObject.objectBody){
            // reset the pathfinder in case the object was moving:
            this.targetObject.objectBody.resetAuto();
            this.targetObject.objectBody.velocity = [0, 0];
        }
        // execute and apply the attack:
        await objectAction.execute(playerSchema);
        this.lastHitAt[playerSchema.player_id] = Date.now();
        Logger.debug('Executed action "'+objectAction.key+'" on player "'+playerSchema.player_id+'".');
        let targetClient = room.getClientById(playerSchema.sessionId);
        if(!targetClient){
            Logger.debug('Leave battle, missing target client.');
            return this.leaveBattle(playerSchema);
        }
        let targetObjectId = this.targetObject?.id;
        if(!targetObjectId){
            Logger.debug('Leave battle, missing target object ID.');
            return this.leaveBattle(playerSchema);
        }
        let update = false;
        try {
            update = await this.updateTargetClient(targetClient, playerSchema, room);
        } catch(error) {
            Logger.error('Leave battle, update target client catch error.', error);
            return this.leaveBattle(playerSchema);
        }
        if(update){
            return await this.startBattleWithDelay(playerSchema, room, objectAction);
        }
        Logger.debug('Leave battle, target client update failed.');
        return this.leaveBattle(playerSchema);
    }

    /**
     * @param {Player} playerSchema
     * @param {RoomScene} room
     * @param {Object} objectAction
     * @returns {Promise<boolean>}
     */
    async startBattleWithDelay(playerSchema, room, objectAction)
    {
        if(0 < objectAction.skillDelay){
            return this.battleTurnTimers.schedule(
                playerSchema.player_id,
                objectAction.skillDelay,
                async () => await this.continueBattleWith(playerSchema, room)
            );
        }
        return await this.continueBattleWith(playerSchema, room);
    }

    /**
     * @param {Player} playerSchema
     * @param {RoomScene} room
     * @param {Object} objectAction
     * @returns {boolean}
     */
    waitForBattleTurn(playerSchema, room, objectAction)
    {
        return this.battleTurnTimers.scheduleWhenFree(
            playerSchema.player_id,
            Math.max(
                objectAction.canActivate ? 0 : objectAction.skillDelay,
                objectAction.owner.isCasting ? this.fetchLongestCastTime() : 0
            ),
            async () => await this.continueBattleWith(playerSchema, room)
        );
    }

    /**
     * @returns {number}
     */
    fetchLongestCastTime()
    {
        let longestCastTime = 0;
        for(let actionKey of this.targetObject.actionsKeys){
            longestCastTime = Math.max(longestCastTime, this.targetObject.actions[actionKey].castTime);
        }
        return longestCastTime;
    }

    /**
     * @param {Player} playerSchema
     * @returns {boolean}
     */
    leaveBattle(playerSchema)
    {
        Logger.debug('Leaving battle.', {player: playerSchema?.player_id, object: this.targetObject?.uid});
        if(playerSchema?.player_id){
            this.removeInBattlePlayer(playerSchema);
        }
        return this.moveObjectToOriginPoints();
    }

    /**
     * @returns {boolean}
     */
    moveObjectToOriginPoints()
    {
        if(!this.targetObject){
            // expected on client disconnection:
            // Logger.debug('Target Object reference not found.');
            return false;
        }
        if(GameConst.STATUS.ACTIVE !== this.targetObject.objectBody.bodyState.inState){
            return false;
        }
        Logger.debug('Move back to origin.', {
            uid: this.uid,
            object: this.targetObject.uid,
            state: this.targetObject.objectBody.bodyState.inState,
            column: this.targetObject.objectBody.originalCol,
            row: this.targetObject.objectBody.originalRow
        });
        this.targetObject.objectBody.moveToOriginalPoint();
        return true;
    }

    /**
     * @param {Player} playerSchema
     * @param {RoomScene} room
     * @returns {Promise<boolean>}
     */
    async battleEnded(playerSchema, room)
    {
        if(this.isBattleEndProcessing){
            Logger.debug('Battle end in progress.', this.uid);
            return false;
        }
        this.isBattleEndProcessing = true;
        // @TODO - BETA - Implement battle end in both PvE and PvP.
        this.targetObject.objectBody.bodyState.inState = GameConst.STATUS.DEATH;
        Logger.debug(
            'Battle end, player ID "'+playerSchema?.player_id+'", target ID "'+this.targetObject.uid+'".',
            this.uid
        );
        this.removeInBattlePlayer(playerSchema);
        let actionData = new BattleEndAction(
            this.targetObject.objectBody.position[0],
            this.targetObject.objectBody.position[1],
            this.targetObject.key,
            this.lastAttackKey
        );
        room.broadcast('*', actionData);
        if(sc.isObjectFunction(this.targetObject, 'respawn')){
            await this.targetObject.respawn(room);
        }
        let event = new BattleEndedEvent({playerSchema, pve: this, actionData, room});
        await this.events.emit(this.targetObject.getBattleEndEvent(), event);
        await this.events.emit('reldens.battleEnded', event);
        return true;
    }

    /**
     * @param {Player} playerSchema
     * @returns {boolean}
     */
    removeInBattlePlayer(playerSchema)
    {
        if(!playerSchema?.player_id){
            return false;
        }
        if(this.inBattleWithPlayers[playerSchema.player_id]){
            delete this.inBattleWithPlayers[playerSchema.player_id];
        }
        delete this.lastHitAt[playerSchema.player_id];
        this.battleTurnTimers.clear(playerSchema.player_id);
        return true;
    }

}

module.exports.Pve = Pve;
