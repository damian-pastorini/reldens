/**
 *
 * Reldens - ReceiverWrapper
 *
 * Handles skill messages and plays animations for attacks, effects, and level progression. Every skill state plays two
 * animations, each one only if it exists: the skill sprite ("<skill key>_cast", "_atk", "_eff" and "_hit", or their
 * "default" ones) over the character, and the one of the own sprite of the character for that same state (see
 * CharacterAnimations).
 *
 */

const { CharacterSkillSprites } = require('./character-skill-sprites');
const { AnimationsDirection } = require('../../game/client/engine/animations-direction');
const { ActionsConst } = require('../constants');
const { Receiver } = require('@reldens/skills');
const { Logger, sc } = require('@reldens/utils');

/**
 * @typedef {import('../../game/client/game-manager').GameManager} GameManager
 * @typedef {import('@reldens/utils').EventsManager} EventsManager
 * @typedef {import('@colyseus/core').Room} ColyseusRoom
 * @typedef {import('phaser').Scene} PhaserScene
 *
 * @typedef {Object} ReceiverWrapperProps
 * @property {EventsManager} [events]
 * @property {Object} [roomEvents]
 * @property {GameManager} roomEvents.gameManager
 * @property {ColyseusRoom} roomEvents.room
 *
 * @typedef {Object} SkillMessage
 * @property {string} act
 * @property {number} [x]
 * @property {number} [y]
 * @property {string} [owner]
 * @property {string} [target]
 * @property {Object} [data]
 */
class ReceiverWrapper extends Receiver
{

    /**
     * @param {ReceiverWrapperProps} props
     */
    constructor(props)
    {
        super(props);
        /** @type {EventsManager|false} */
        this.events = sc.get(props, 'events', false);
        if(!this.events){
            Logger.error('EventsManager undefined in ReceiverWrapper.');
        }
        /** @type {GameManager|false} */
        this.gameManager = sc.get(props.roomEvents, 'gameManager', false);
        if(!this.gameManager){
            Logger.error('Game Manager undefined in ReceiverWrapper.');
        }
        // @TODO - BETA - Extract and replace Colyseus Room instances by a new communications room driver.
        /** @type {ColyseusRoom|false} */
        this.room = sc.get(props.roomEvents, 'room', false);
        if(!this.room){
            Logger.error('Room undefined in ReceiverWrapper.');
        }
        /** @type {Object|undefined} */
        this.translator = this.gameManager?.services?.translator;
        /** @type {CharacterSkillSprites} */
        this.characterSkillSprites = new CharacterSkillSprites();
        /** @type {AnimationsDirection} */
        this.animationsDirection = new AnimationsDirection();
    }

    /**
     * @param {SkillMessage} message
     * @returns {boolean|void}
     */
    processMessage(message)
    {
        if(!this.gameManager){
            return false;
        }
        let currentScene = this.gameManager.getActiveScene();
        if(!currentScene || !currentScene.player){
            return false;
        }
        super.processMessage(message);
        this.playAttackOrEffectAnimation(message, currentScene);
        this.playHitAnimation(message, currentScene);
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
     */
    playAttackOrEffectAnimation(message, currentScene)
    {
        let isEffect = -1 !== message.act.indexOf('_eff');
        let isAttack = -1 !== message.act.indexOf('_atk');
        if(!isAttack && !isEffect){
            return;
        }
        this.events.emitSync('reldens.playerAttack', message, this.room);
        let actKey = isEffect ? '_eff' : '_atk';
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
        return this.animationsDirection.fetchDirection(
            ownerSprite,
            targetSprite || ownerSprite,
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
            origin,
            target,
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
     * @param {SkillMessage} message
     */
    updateLevelAndExperience(message)
    {
        this.gameManager.gameDom.updateContent(
            ActionsConst.SELECTORS.LEVEL_LABEL,
            this.translator.t(
                ActionsConst.SNIPPETS.LEVEL,
                {currentLevel: message.data[ActionsConst.MESSAGE.DATA.LEVEL]}
            )
        );
        this.onLevelExperienceAdded(message);
        let classPathLabel = message.data[ActionsConst.MESSAGE.DATA.CLASS_PATH_LABEL];
        if(classPathLabel){
            this.gameManager.gameDom.updateContent(
                ActionsConst.SELECTORS.CLASS_PATH_LABEL,
                this.translator.t(ActionsConst.SNIPPETS.CLASS_PATH_LABEL, {classPathLabel})
            );
        }
        let nextLevelExperience = message.data[ActionsConst.MESSAGE.DATA.NEXT_LEVEL_EXPERIENCE];
        if(nextLevelExperience){
            this.gameManager.gameDom.updateContent(
                ActionsConst.SELECTORS.NEXT_LEVEL_EXPERIENCE,
                this.translator.t(ActionsConst.SNIPPETS.NEXT_LEVEL_EXPERIENCE, {nextLevelExperience})
            );
        }
    }

    /**
     * @param {SkillMessage} message
     * @returns {boolean|void}
     */
    onInitClassPathEnd(message)
    {
        // @NOTE: careful with messages received and double ui elements generation.
        if(this.gameManager.skills && this.gameManager.skills.uiCreated){
            return false;
        }
        this.gameManager.skills.uiCreated = true;
        this.updateLevelAndExperience(message);
        this.gameManager.skills.skills = message.data[ActionsConst.MESSAGE.DATA.SKILL_LEVEL];
        this.gameManager.getFeature('actions').uiManager.appendSkills(message.data.skl);
    }

    /**
     * @param {SkillMessage} message
     */
    onLevelUp(message)
    {
        this.updateLevelAndExperience(message);
        if(sc.hasOwn(message.data, 'skl')){
            Object.assign(this.gameManager.skills.skills, message.data.skl);
            this.gameManager.getFeature('actions').uiManager.appendSkills(message.data.skl);
        }
        let level = message.data[ActionsConst.MESSAGE.DATA.LEVEL];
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
     */
    onLevelExperienceAdded(message)
    {
        this.gameManager.gameDom.updateContent(
            ActionsConst.SELECTORS.CURRENT_EXPERIENCE,
            this.translator.t(
                ActionsConst.SNIPPETS.EXPERIENCE,
                {experience: message.data[ActionsConst.MESSAGE.DATA.EXPERIENCE]}
            )
        );
    }

    /**
     * @param {SkillMessage} message
     */
    onSkillBeforeCast(message)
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
     * @returns {boolean|void}
     */
    onSkillAfterCast(message)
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

    /**
     * @param {SkillMessage} message
     * @returns {boolean|void}
     */
    onSkillAttackApplyDamage(message)
    {
        let damageConfig = this.gameManager.config.get('client/actions/damage');
        if(!damageConfig.enabled){
            return false;
        }
        let currentPlayer = this.gameManager.getCurrentPlayer();
        if(!damageConfig.showAll && message.data.extraData[ActionsConst.DATA_OWNER_KEY] !== currentPlayer.playerId){
            return false;
        }
        let currentScene = this.gameManager.getActiveScene();
        let target = currentScene.getObjectFromExtraData(
            ActionsConst.DATA_OBJECT_KEY_TARGET,
            message.data.extraData,
            currentPlayer
        );
        if(!target){
            return false;
        }
        currentScene.createFloatingText(
            target.x,
            target.y,
            message.data.d,
            damageConfig.color,
            damageConfig.font,
            damageConfig.fontSize,
            damageConfig.duration,
            damageConfig.top,
            damageConfig.stroke,
            damageConfig.strokeThickness,
            damageConfig.shadowColor
        );
    }

}

module.exports.ReceiverWrapper = ReceiverWrapper;
