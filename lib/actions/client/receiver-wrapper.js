/**
 *
 * Reldens - ReceiverWrapper
 *
 * Handles skill messages: updates the level, the experience and the skills of the player, shows the damage, and plays
 * the animations of every skill state and of the level up through SkillStatesAnimations.
 *
 */

const { SkillStatesAnimations } = require('./skill-states-animations');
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
        /** @type {SkillStatesAnimations} */
        this.skillStatesAnimations = new SkillStatesAnimations({gameManager: this.gameManager});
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
        this.skillStatesAnimations.playHitAnimation(message, currentScene);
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
        this.skillStatesAnimations.playAttackOrEffectAnimation(message, currentScene, isEffect ? '_eff' : '_atk');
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
        this.skillStatesAnimations.playLevelUpAnimations(message.data[ActionsConst.MESSAGE.DATA.LEVEL]);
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
     * @returns {boolean}
     */
    onSkillBeforeCast(message)
    {
        return this.skillStatesAnimations.playCastAnimations(message);
    }

    /**
     * @param {SkillMessage} message
     * @returns {boolean}
     */
    onSkillAfterCast(message)
    {
        return this.skillStatesAnimations.playAfterCastAnimations(message);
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
