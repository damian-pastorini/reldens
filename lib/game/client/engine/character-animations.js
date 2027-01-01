/**
 *
 * Reldens - CharacterAnimations
 *
 * Plays the animations of the own sprite of one character: a player, an enemy, an NPC or any other object. Besides the
 * walk, a character can have an animation for every state, and the existence of the animation is what enables it: the
 * key is the character key, the state key and optionally the direction, like "journeyman_fireball_cast_left" or
 * "journeyman_fireball_cast", and the "idle" state plays while the character stands still. The states are dynamic, the
 * caller gives their keys in order (the one of the skill first, the default one after), so every skill can have its own
 * animation for each one of its states.
 *
 * - A state plays to its end even if the character walks, unless the walk interrupts it by configuration. It ends when
 * its animation completes or at its "destroyTime". An animation with an infinite repeat and no "destroyTime" plays one
 * time, except the cast, which repeats until the skill runs.
 * - A hit never replaces another state that is still playing.
 * - A dead character only plays its death, and nothing else until it is revived.
 * - When a state ends the character continues walking, or plays its idle, or goes back to its still image.
 * - Any other code playing or stopping an animation on the sprite takes it over: the state playing is released.
 *
 */

const { GameConst } = require('../../constants');
const { sc } = require('@reldens/utils');

/**
 * @typedef {Object} CharacterAnimationsProps
 * @property {Object} sprite
 * @property {string} direction
 * @property {Function} fetchCharacterKeys
 * @property {Function} fetchAnimation
 * @property {Function} playStill
 * @property {boolean} walkInterrupts
 */
class CharacterAnimations
{

    /**
     * @param {CharacterAnimationsProps} props
     */
    constructor(props)
    {
        this.sprite = props.sprite;
        /** @type {string} */
        this.direction = props.direction;
        /** @type {Function} */
        this.fetchCharacterKeys = props.fetchCharacterKeys;
        /** @type {Function} */
        this.fetchAnimation = props.fetchAnimation;
        /** @type {Function} */
        this.playStill = props.playStill;
        /** @type {boolean} */
        this.walkInterrupts = props.walkInterrupts;
        /** @type {Object|string} */
        this.walkAnimation = '';
        /** @type {string} */
        this.stateKey = '';
        /** @type {boolean} */
        this.isCasting = false;
        /** @type {boolean} */
        this.isDead = false;
        /** @type {Function|boolean} */
        this.onDeathEnd = false;
        /** @type {number|boolean} */
        this.stateTimer = false;
    }

    listenSprite()
    {
        this.sprite.on('animationcomplete', (animation) => this.endState(animation.key));
        this.sprite.on('animationstop', (animation) => this.releaseState(animation.key));
        this.sprite.on('destroy', () => this.clearState());
    }

    /**
     * @param {Array<string>} statesKeys
     * @param {string} direction
     * @returns {Object|boolean}
     */
    findAnimation(statesKeys, direction)
    {
        let charactersKeys = this.fetchCharacterKeys();
        for(let stateKey of statesKeys){
            for(let characterKey of charactersKeys){
                let animationKey = characterKey+'_'+stateKey;
                let animation = this.fetchAnimation(animationKey+'_'+direction) || this.fetchAnimation(animationKey);
                if(animation && 0 !== animation.frames?.length){
                    return animation;
                }
            }
        }
        return false;
    }

    /**
     * @param {Object|string} walkAnimation
     * @param {string} direction
     * @returns {boolean}
     */
    walk(walkAnimation, direction)
    {
        this.walkAnimation = walkAnimation;
        this.direction = direction;
        if(this.isDead || ('' !== this.stateKey && !this.walkInterrupts)){
            return false;
        }
        this.clearState();
        this.sprite.anims.play(walkAnimation, true);
        return true;
    }

    /**
     * @param {string} [direction]
     * @returns {boolean}
     */
    stand(direction = this.direction)
    {
        this.walkAnimation = '';
        if(this.isDead || '' !== this.stateKey){
            return true;
        }
        this.direction = direction;
        return this.playIdle();
    }

    /**
     * @returns {boolean}
     */
    playIdle()
    {
        let idleAnimation = this.findAnimation([GameConst.CHARACTER_ANIMATIONS.IDLE_KEY], this.direction);
        if(!idleAnimation){
            return false;
        }
        if(idleAnimation.key !== this.sprite.anims.getName()){
            this.sprite.anims.play(idleAnimation.key);
        }
        return true;
    }

    /**
     * @param {string} direction
     * @returns {boolean}
     */
    turnTo(direction)
    {
        if(this.isDead || '' !== this.stateKey || '' !== this.walkAnimation){
            return false;
        }
        this.direction = direction;
        this.continueAfterState();
        return true;
    }

    /**
     * @param {Array<string>} statesKeys
     * @param {string} [direction]
     * @param {boolean} [isCasting]
     * @returns {boolean}
     */
    playState(statesKeys, direction = this.direction, isCasting = false)
    {
        let stateAnimation = !this.isDead && this.findAnimation(statesKeys, direction);
        if(!stateAnimation){
            return false;
        }
        this.direction = direction;
        this.startState(stateAnimation, isCasting);
        return true;
    }

    /**
     * @returns {boolean}
     */
    endCast()
    {
        return this.isCasting && this.endState(this.stateKey);
    }

    /**
     * @param {Array<string>} statesKeys
     * @returns {boolean}
     */
    playHit(statesKeys)
    {
        return '' === this.stateKey && this.playState(statesKeys);
    }

    /**
     * @param {Array<string>} statesKeys
     * @param {Function} onDeathEnd
     * @returns {boolean}
     */
    playDeath(statesKeys, onDeathEnd)
    {
        let deathAnimation = !this.isDead && this.findAnimation(statesKeys, this.direction);
        this.isDead = true;
        if(!deathAnimation){
            return this.isPlayingDeath();
        }
        this.startState(deathAnimation, false);
        this.onDeathEnd = onDeathEnd;
        return true;
    }

    /**
     * @returns {boolean}
     */
    isPlayingDeath()
    {
        return this.isDead && false !== this.onDeathEnd;
    }

    /**
     * @returns {boolean}
     */
    revive()
    {
        if(!this.isDead){
            return false;
        }
        this.clearState();
        this.isDead = false;
        this.walkAnimation = '';
        this.continueAfterState();
        return true;
    }

    /**
     * @param {Object} animation
     * @param {boolean} isCasting
     */
    startState(animation, isCasting)
    {
        this.clearState();
        let destroyTime = sc.get(animation, 'destroyTime', 0);
        let playsOnce = !isCasting
            && 0 === destroyTime
            && GameConst.CHARACTER_ANIMATIONS.INFINITE_REPEAT === animation.repeat;
        this.sprite.anims.play(playsOnce ? {key: animation.key, repeat: 0} : animation.key);
        this.stateKey = animation.key;
        this.isCasting = isCasting;
        if(0 < destroyTime){
            this.stateTimer = setTimeout(() => this.endState(animation.key), destroyTime);
        }
    }

    clearState()
    {
        clearTimeout(this.stateTimer);
        this.stateKey = '';
        this.isCasting = false;
        this.onDeathEnd = false;
    }

    /**
     * @param {string} animationKey
     * @returns {boolean}
     */
    endState(animationKey)
    {
        if('' === this.stateKey || animationKey !== this.stateKey){
            return false;
        }
        let onDeathEnd = this.onDeathEnd;
        this.clearState();
        if(!this.isDead){
            this.continueAfterState();
            return true;
        }
        if(onDeathEnd){
            onDeathEnd();
        }
        return true;
    }

    /**
     * @param {string} animationKey
     */
    releaseState(animationKey)
    {
        if(this.isDead){
            this.endState(animationKey);
            return;
        }
        if(animationKey === this.stateKey){
            this.clearState();
        }
    }

    continueAfterState()
    {
        if('' !== this.walkAnimation){
            this.sprite.anims.play(this.walkAnimation, true);
            return;
        }
        if(!this.playIdle()){
            this.playStill(this.direction);
        }
    }

}

module.exports.CharacterAnimations = CharacterAnimations;
