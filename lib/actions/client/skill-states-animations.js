/**
 *
 * Reldens - SkillStatesAnimations
 *
 * Plays the animations of every skill state (cast, attack, effect, bullet and hit) and of the level up. Every state plays
 * two animations, each one only if it exists: the skill sprite ("<skill key>_cast", "_atk", "_eff" and "_hit", or their
 * "default" ones) over the character, and the one of the own sprite of the character for that same state (see
 * CharacterAnimations). Every direction compares the positions of the owner and the target, never the drawn player sprite
 * with an object one. The skills receiver creates one instance and keeps it.
 *
 */

const { CharacterSkillSprites } = require('./character-skill-sprites');
const { AnimationsDirection } = require('../../game/client/engine/animations-direction');
const { ActionsConst } = require('../constants');
const { Logger, sc } = require('@reldens/utils');

/**
 * @typedef {import('../../game/client/game-manager').GameManager} GameManager
 * @typedef {import('phaser').Scene} PhaserScene
 * @typedef {import('./receiver-wrapper').SkillMessage} SkillMessage
 *
 * @typedef {Object} SkillStatesAnimationsProps
 * @property {GameManager} gameManager
 */
class SkillStatesAnimations
{

    /**
     * @param {SkillStatesAnimationsProps} props
     */
    constructor(props)
    {
        /** @type {GameManager} */
        this.gameManager = props.gameManager;
        /** @type {CharacterSkillSprites} */
        this.characterSkillSprites = new CharacterSkillSprites();
        /** @type {AnimationsDirection} */
        this.animationsDirection = new AnimationsDirection();
    }

    /**
     * @param {SkillMessage} message
     * @param {PhaserScene} currentScene
     */
    playHitAnimation(message, currentScene)
    {
        if(-1 === message.act.indexOf('_hit')){
            return;
        }
        this.runHitAnimation(
            message.x,
            message.y,
            currentScene,
            message.act,
            this.characterSkillSprites.fetchCharacterSprite(currentScene, message.owner),
            this.characterSkillSprites.fetchCharacterSprite(currentScene, message.target)
        );
    }

    /**
     * @param {SkillMessage} message
     * @param {PhaserScene} currentScene
     * @param {string} actKey
     */
    playAttackOrEffectAnimation(message, currentScene, actKey)
    {
        let animKey = message.act.substring(0, message.act.indexOf(actKey));
        let defaultKey = 'default'+actKey;
        let ownerSprite = this.characterSkillSprites.fetchCharacterSprite(currentScene, message.owner);
        let targetSprite = this.characterSkillSprites.fetchCharacterSprite(currentScene, message.target);
        // @TODO - BETA - Refactor to use a single play animation method and make sure the animation is valid.
        if(ownerSprite){
            let actAnimation = this.fetchSkillAnimation(
                currentScene,
                message.act,
                defaultKey,
                ownerSprite,
                targetSprite || ownerSprite
            );
            if(actAnimation){
                this.characterSkillSprites.play(
                    currentScene,
                    actAnimation,
                    ownerSprite,
                    ActionsConst.SKILL_SPRITES_DEPTH.EXECUTION
                );
            }
            this.playCharacterExecution([message.act, defaultKey], ownerSprite, targetSprite);
        }
        if(targetSprite){
            this.runHitAnimation(
                targetSprite.x,
                targetSprite.y,
                currentScene,
                animKey + '_hit',
                ownerSprite,
                targetSprite
            );
        }
    }

    /**
     * @param {Array<string>} statesKeys
     * @param {Object} ownerSprite
     * @param {Object|boolean} targetSprite
     * @returns {boolean}
     */
    playCharacterExecution(statesKeys, ownerSprite, targetSprite)
    {
        let characterAnimations = ownerSprite.characterAnimations;
        return characterAnimations.playState(statesKeys, this.fetchTargetDirection(ownerSprite, targetSprite))
            || characterAnimations.endCast();
    }

    /**
     * @param {Object} ownerSprite
     * @param {Object|boolean} targetSprite
     * @returns {string}
     */
    fetchTargetDirection(ownerSprite, targetSprite)
    {
        let currentScene = this.gameManager.getActiveScene();
        return this.animationsDirection.fetchDirection(
            this.characterSkillSprites.fetchCharacterPosition(currentScene, ownerSprite),
            this.characterSkillSprites.fetchCharacterPosition(currentScene, targetSprite || ownerSprite),
            ownerSprite.characterAnimations.direction
        );
    }

    /**
     * @param {PhaserScene} currentScene
     * @param {string} animationKey
     * @param {string} defaultKey
     * @param {Object} origin
     * @param {Object} target
     * @returns {Object|boolean}
     */
    fetchSkillAnimation(currentScene, animationKey, defaultKey, origin, target)
    {
        return this.fetchDirectionalAnimation(
            currentScene,
            sc.hasOwn(this.gameManager.config.client.skills.animations, animationKey) ? animationKey : defaultKey,
            origin,
            target
        );
    }

    /**
     * @param {PhaserScene} currentScene
     * @param {string} animationKey
     * @param {Object} origin
     * @param {Object} target
     * @returns {Object|boolean}
     */
    fetchDirectionalAnimation(currentScene, animationKey, origin, target)
    {
        return currentScene.getAnimationByKey(this.animationsDirection.fetchAnimationKey(
            this.gameManager.gameEngine.uiScene.directionalAnimations,
            animationKey,
            this.characterSkillSprites.fetchCharacterPosition(currentScene, origin),
            this.characterSkillSprites.fetchCharacterPosition(currentScene, target),
            origin.characterAnimations?.direction
        ));
    }

    /**
     * @param {number} x
     * @param {number} y
     * @param {PhaserScene} currentScene
     * @param {string} hitKey
     * @param {Object|boolean} ownerSprite
     * @param {Object|boolean} targetSprite
     * @returns {boolean}
     */
    runHitAnimation(x, y, currentScene, hitKey, ownerSprite, targetSprite)
    {
        // @TODO - BETA - Refactor.
        let hitPoint = targetSprite || {x, y};
        let hitAnimation = this.fetchSkillAnimation(
            currentScene,
            hitKey,
            ActionsConst.DEFAULT_HIT_ANIMATION_KEY,
            ownerSprite || hitPoint,
            hitPoint
        );
        if(targetSprite){
            targetSprite.characterAnimations.playHit([hitKey, ActionsConst.DEFAULT_HIT_ANIMATION_KEY]);
        }
        if(!hitAnimation){
            return false;
        }
        if(!targetSprite){
            this.characterSkillSprites.play(
                currentScene,
                hitAnimation,
                hitPoint,
                ActionsConst.SKILL_SPRITES_DEPTH.HIT_POINT
            );
            return true;
        }
        this.characterSkillSprites.playOverCharacter(currentScene, hitAnimation, targetSprite);
        return true;
    }

    /**
     * @param {number} level
     */
    playLevelUpAnimations(level)
    {
        let currentPlayer = this.gameManager.getCurrentPlayer();
        let levelUpAnimKey = this.getLevelUpAnimationKey(level);
        if(levelUpAnimKey){
            this.playSkillPlayerAnimation(currentPlayer.playerId, levelUpAnimKey);
        }
        currentPlayer.players[currentPlayer.playerId]?.characterAnimations.playState(['level_'+level, 'level_default']);
    }

    /**
     * @param {number} level
     * @returns {string|boolean}
     */
    getLevelUpAnimationKey(level)
    {
        let animationsListObj = this.gameManager.config.client.levels.animations;
        let exactKey = 'level_'+this.gameManager.playerData.avatarKey+'_'+level;
        if(sc.hasOwn(animationsListObj, exactKey)){
            return exactKey;
        }
        let avatarKey = 'level_'+this.gameManager.playerData.avatarKey;
        if(sc.hasOwn(animationsListObj, avatarKey)){
            return avatarKey;
        }
        let levelKey = 'level_'+level;
        if(sc.hasOwn(animationsListObj, levelKey)){
            return levelKey;
        }
        if(sc.hasOwn(animationsListObj, 'level_default')){
            return 'level_default';
        }
        return false;
    }

    /**
     * @param {SkillMessage} message
     * @returns {boolean}
     */
    playCastAnimations(message)
    {
        let ownerKey = message.data.extraData[ActionsConst.DATA_OWNER_KEY];
        let targetKey = message.data.extraData[ActionsConst.DATA_TARGET_KEY];
        this.playSkillPlayerAnimation(ownerKey, this.determineCastKey(message), targetKey);
        let currentScene = this.gameManager.getActiveScene();
        let ownerSprite = this.characterSkillSprites.fetchCharacterSprite(currentScene, ownerKey);
        if(!ownerSprite){
            return false;
        }
        return ownerSprite.characterAnimations.playState(
            [message.data.skillKey+ActionsConst.ACTIONS.SUFFIX.CAST, 'default'+ActionsConst.ACTIONS.SUFFIX.CAST],
            this.fetchTargetDirection(
                ownerSprite,
                this.characterSkillSprites.fetchCharacterSprite(currentScene, targetKey)
            ),
            true
        );
    }

    /**
     * @param {SkillMessage} message
     * @returns {string}
     */
    determineCastKey(message)
    {
        let castKey = message.data.skillKey + '_cast';
        if(sc.hasOwn(this.gameManager.config.client.skills.animations, castKey)){
            return castKey;
        }
        return 'default_cast';
    }

    /**
     * @param {string|number} ownerId
     * @param {string} animationKey
     * @param {string|number} [targetId]
     * @returns {boolean}
     */
    playSkillPlayerAnimation(ownerId, animationKey, targetId = ownerId)
    {
        let currentScene = this.gameManager.getActiveScene();
        let ownerSprite = this.characterSkillSprites.fetchCharacterSprite(currentScene, ownerId);
        if(!ownerSprite){
            return false;
        }
        let sceneAnimation = this.fetchDirectionalAnimation(
            currentScene,
            animationKey,
            ownerSprite,
            this.characterSkillSprites.fetchCharacterSprite(currentScene, targetId) || ownerSprite
        );
        if(!sceneAnimation){
            if(-1 === animationKey.indexOf('default')){
                Logger.error(
                    'Animation sprite not found for "'+animationKey+'".',
                    this.gameManager.config.client.skills.animations
                );
            }
            return false;
        }
        this.characterSkillSprites.playOverCharacter(
            currentScene,
            sceneAnimation,
            ownerSprite,
            !sceneAnimation.blockMovement
        );
        return true;
    }

    /**
     * @param {SkillMessage} message
     * @returns {boolean}
     */
    playAfterCastAnimations(message)
    {
        let currentScene = this.gameManager.getActiveScene();
        let extraData = message.data.extraData;
        let ownerSprite = this.characterSkillSprites.fetchCharacterSprite(
            currentScene,
            sc.get(extraData, ActionsConst.DATA_OWNER_KEY, '')
        );
        if(!ownerSprite){
            return false;
        }
        let targetSprite = this.characterSkillSprites.fetchCharacterSprite(
            currentScene,
            sc.get(extraData, ActionsConst.DATA_TARGET_KEY, '')
        );
        let bulletSuffix = ActionsConst.ACTIONS.SUFFIX.BULLET;
        this.playCharacterExecution(
            [message.data.skillKey+bulletSuffix, 'default'+bulletSuffix],
            ownerSprite,
            targetSprite
        );
        if(!targetSprite || ActionsConst.DATA_TYPE_VALUE_PLAYER !== extraData[ActionsConst.DATA_OWNER_TYPE]){
            return false;
        }
        return ownerSprite.characterAnimations.turnTo(this.fetchTargetDirection(ownerSprite, targetSprite));
    }

}

module.exports.SkillStatesAnimations = SkillStatesAnimations;
