/**
 *
 * Reldens - TimingObject
 *
 * A player interaction starts a timing that is cancelled by the configured causes and gives the reward when it ends.
 * The move cause (cancelOnMove) needs the player one whole pixel away from its start position: the rounding of the state
 * position when a walking player stops is not a move.
 * A player that leaves the room stops the timing without a reward, and a failed reward ends it, so the object can always
 * be used again. A player that dies during the timing gets it cancelled with no reward, whatever the cancel rules are,
 * and a death right before the end is checked again at the completion. The object stays busy until the completion settles, so no other timing starts while the reward is
 * added and a failed completion never frees the object of a newer timing. A dead or disabled player starts no timing,
 * and a player runs one timing at a time: the key of its running timing object is kept in the player private data
 * until that timing ends, so a second object in range starts nothing. An object disabled by its body state (like a
 * depleted rock waiting its respawn) starts no timing, and an object with a "timingCooldown" private param (milliseconds,
 * 0 by default) rests that long after every timing that reached its end (the completion settled, a reward or not), so it
 * starts no timing until then; a cancelled or stopped timing starts no cooldown. A click on an object in use, disabled
 * or resting, or of a player
 * already running another timing, is answered with "timingBusy" (never to the player running this timing), so the
 * client can click the object again. With server/objects/timing/lockPlayer enabled the player is stopped and can not
 * move until the timing ends (the move cancel rule does not apply, a push never cancels it), the timing start tells the
 * client it is locked, and the player running it ends it with the timing cancel request (the Esc key or the cancel
 * button over the object).
 *
 */

const { NpcObject } = require('./npc-object');
const { ObjectsConst } = require('../../../constants');
const { GameConst } = require('../../../../game/constants');
const { Logger, sc } = require('@reldens/utils');

class TimingObject extends NpcObject
{

    constructor(props)
    {
        super(props);
        this.isActive = false;
        this.timingTimer = null;
        this.timingCheckInterval = null;
        this.timingPlayer = null;
        /** @type {number} */
        this.timingCooldown = Number(sc.get(this, 'timingCooldown', 0));
        /** @type {number} */
        this.cooldownEndTime = 0;
        this.lockPlayer = this.config.getWithoutLogs('server/objects/timing/lockPlayer', false);
        this.affectedProperty = this.config.get('client/actions/skills/affectedProperty');
    }

    async executeMessageActions(client, data, room, playerSchema)
    {
        if(
            ObjectsConst.TIMING_CANCEL_REQUEST === sc.get(data, 'act', '')
            && this.timingPlayer === playerSchema
            && this.isValidId(data)
        ){
            this.cancelTiming(client);
            return true;
        }
        if(false === this.isValidPlayerInteraction(client, data, playerSchema)){
            return false;
        }
        if(
            this.isActive
            || this.isDisabledObject()
            || Date.now() < this.cooldownEndTime
            || playerSchema.getPrivate(ObjectsConst.ACTIVE_TIMING_KEY)
        ){
            return this.answerBusy(client, playerSchema);
        }
        this.startTiming(client, room, playerSchema);
    }

    /**
     * @returns {boolean}
     */
    isDisabledObject()
    {
        return GameConst.STATUS.DISABLED === this.objectBody?.bodyState?.inState;
    }

    /**
     * @param {Object} client
     * @param {Object} playerSchema
     * @returns {boolean}
     */
    answerBusy(client, playerSchema)
    {
        if(this.timingPlayer === playerSchema){
            return false;
        }
        client.send('*', {act: 'timingBusy', id: this.id, key: this.key});
        return false;
    }

    onHit(props)
    {
        super.onHit(props);
        if(!this.runOnHit){
            return;
        }
        if(this.isActive || this.isDisabledObject() || Date.now() < this.cooldownEndTime){
            return;
        }
        if(!props.room){
            return;
        }
        let playerBody = sc.hasOwn(props.bodyA, 'playerId') ? props.bodyA : props.bodyB;
        if(!playerBody){
            return;
        }
        let client = props.room.getClientById(playerBody.playerId);
        let playerSchema = props.room.playerBySessionIdFromState(playerBody.playerId);
        if(!client){
            return;
        }
        if(
            !playerSchema
            || playerSchema.isDeath()
            || playerSchema.isDisabled()
            || playerSchema.getPrivate(ObjectsConst.ACTIVE_TIMING_KEY)
        ){
            return;
        }
        this.startTiming(client, props.room, playerSchema);
    }

    startTiming(client, room, playerSchema)
    {
        this.isActive = true;
        this.timingPlayer = playerSchema;
        playerSchema.setPrivate(ObjectsConst.ACTIVE_TIMING_KEY, this.key);
        if(this.lockPlayer){
            room.clearMovementIntervals(playerSchema.player_id);
            playerSchema.physicalBody.stopMove();
            playerSchema.physicalBody.resetAuto();
            playerSchema.setPrivate(ObjectsConst.TIMING_MOVEMENT_LOCKED, true);
        }
        let startX = playerSchema.state.x;
        let startY = playerSchema.state.y;
        let cancelOnMove = this.cancelOnMove && !this.lockPlayer;
        let lastAffectedValue = sc.get(playerSchema.stats, this.affectedProperty, 0);
        client.send('*', {act: 'timingStart', id: this.id, key: this.key, locked: this.lockPlayer});
        let timingCheckIntervalMs = 100;
        this.timingCheckInterval = setInterval(() => {
            if(playerSchema !== room.playerBySessionIdFromState(client.sessionId)){
                this.stopTiming();
                return;
            }
            if(
                playerSchema.isDeath()
                || (
                    cancelOnMove
                    && (
                        ObjectsConst.TIMING_CANCEL_MOVE_DISTANCE <= Math.abs(playerSchema.state.x - startX)
                        || ObjectsConst.TIMING_CANCEL_MOVE_DISTANCE <= Math.abs(playerSchema.state.y - startY)
                    )
                )
            ){
                this.cancelTiming(client);
                return;
            }
            let currentAffectedValue = sc.get(playerSchema.stats, this.affectedProperty, 0);
            if(this.cancelOnHit && currentAffectedValue < lastAffectedValue){
                this.cancelTiming(client);
                return;
            }
            lastAffectedValue = currentAffectedValue;
            if(this.cancelOnOutOfRange && false === this.isValidInteraction(playerSchema.state.x, playerSchema.state.y)){
                this.cancelTiming(client);
            }
        }, timingCheckIntervalMs);
        this.timingTimer = setTimeout(async () => {
            clearInterval(this.timingCheckInterval);
            try {
                await this.completeTiming(client, room, playerSchema);
            } catch(error) {
                Logger.error('Timing object "'+this.key+'" completion error: '+error.message);
            }
            this.cooldownEndTime = Date.now() + this.timingCooldown;
            this.releaseTiming();
        }, this.clientParams.timingDuration);
    }

    stopTiming()
    {
        clearInterval(this.timingCheckInterval);
        clearTimeout(this.timingTimer);
        this.releaseTiming();
    }

    releaseTiming()
    {
        this.isActive = false;
        if(this.timingPlayer && this.key === this.timingPlayer.getPrivate(ObjectsConst.ACTIVE_TIMING_KEY)){
            this.timingPlayer.setPrivate(ObjectsConst.ACTIVE_TIMING_KEY, false);
            this.timingPlayer.setPrivate(ObjectsConst.TIMING_MOVEMENT_LOCKED, false);
        }
        this.timingPlayer = null;
    }

    cancelTiming(client)
    {
        this.stopTiming();
        client.send('*', {act: 'timingCancel', id: this.id, key: this.key});
    }

    async completeTiming(client, room, playerSchema)
    {
        if(playerSchema !== room.playerBySessionIdFromState(client.sessionId)){
            return;
        }
        if(playerSchema.isDeath()){
            this.cancelTiming(client);
            return;
        }
        let reward = this.rollReward();
        if(!reward){
            client.send('*', {act: 'timingComplete', id: this.id, key: this.key, rewarded: false});
            return;
        }
        let newItem = playerSchema.inventory.manager.createItemInstance(reward.key);
        let addResult = await playerSchema.inventory.manager.addItem(newItem);
        if(false === addResult){
            this.cancelTiming(client);
            return;
        }
        client.send('*', {act: 'timingComplete', id: this.id, key: this.key, rewarded: true, itemKey: reward.key});
    }

    rollReward()
    {
        if(!this.rewards){
            return null;
        }
        if(0 === this.rewards.length){
            return null;
        }
        let roll = Math.floor(Math.random() * 100);
        let accumulated = 0;
        for(let i = 0; i < this.rewards.length; i++){
            accumulated += this.rewards[i].rate;
            if(roll < accumulated){
                return this.rewards[i];
            }
        }
        return null;
    }

}

module.exports.TimingObject = TimingObject;
