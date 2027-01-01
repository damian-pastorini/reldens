/**
 *
 * Reldens - ObjectBattleAnimation
 *
 * Plays the death of a player or an object when its battle ends: the death sprite of the last skill ("<skill key>_death"
 * or "default_death") on its position, and the death of its own sprite for that same skill if it has one. A character
 * with its own death is hidden when that animation ends, the others are hidden right away. The death sprite is drawn at
 * the depth of the dead character, or of the bottom of its body when the character sprite is already gone.
 *
 */

const { CharacterSkillSprites } = require('../../actions/client/character-skill-sprites');
const { AnimationsDirection } = require('../../game/client/engine/animations-direction');
const { ActionsConst } = require('../../actions/constants');
const { Logger, sc } = require('@reldens/utils');

class ObjectBattleAnimation
{

    constructor(props)
    {
        this.missingSpritesTimeOut = sc.get(props, 'missingSpritesTimeOut', 200);
        this.missingSpritesMaxRetries = sc.get(props, 'missingSpritesMaxRetries', 5);
        this.changeBodyVisibilityOnInactiveState = sc.get(props, 'changeBodyVisibilityOnInactiveState', true);
        this.characterSkillSprites = new CharacterSkillSprites();
        this.animationsDirection = new AnimationsDirection();
    }

    objectBattleEndAnimation(message, gameManager)
    {
        if(message.act !== ActionsConst.BATTLE_ENDED){
            return false;
        }
        // @TODO - BETA - Replace all defaults by constants.
        let skillDeathKey = message.k+'_death';
        let deathKey = sc.hasOwn(gameManager.config.client.skills.animations, skillDeathKey)
            ? skillDeathKey
            : 'default_death';
        let currentScene = gameManager.activeRoomEvents.getActiveScene();
        let targetKey = sc.get(message, ActionsConst.DATA_OBJECT_KEY_TARGET, '');
        let targetSprite = this.characterSkillSprites.fetchCharacterSprite(currentScene, targetKey);
        try {
            let deathPoint = targetSprite || message;
            this.playDeathAnimation(
                this.animationsDirection.fetchAnimationKey(
                    gameManager.gameEngine.uiScene.directionalAnimations,
                    deathKey,
                    deathPoint,
                    deathPoint,
                    deathPoint.characterAnimations?.direction
                ),
                currentScene,
                message
            );
        } catch (error) {
            Logger.warning('Error on sprite "'+deathKey+'" not available.', error.message);
        }
        if(!sc.hasOwn(message, ActionsConst.DATA_OBJECT_KEY_TARGET)){
            return false;
        }
        if(targetKey === currentScene.player.currentTarget?.id){
            gameManager.gameEngine.clearTarget();
        }
        if(!targetSprite){
            return false;
        }
        let isPlayer = sc.hasOwn(currentScene.player.players, targetKey);
        let isPlayingDeath = targetSprite.characterAnimations.playDeath(
            [skillDeathKey, 'default_death'],
            () => this.hideDeadCharacter(targetSprite, isPlayer)
        );
        if(!isPlayingDeath && isPlayer){
            this.hideDeadCharacter(targetSprite, isPlayer);
        }
        return true;
    }

    hideDeadCharacter(targetSprite, isPlayer)
    {
        if(!isPlayer && !this.changeBodyVisibilityOnInactiveState){
            return false;
        }
        targetSprite.visible = false;
        if(sc.hasOwn(targetSprite, 'nameSprite') && targetSprite.nameSprite){
            targetSprite.nameSprite.visible = false;
        }
        return true;
    }

    playDeathAnimation(deathKey, currentScene, message, retriesCount = 0)
    {
        if(!currentScene.getAnimationByKey(deathKey)){
            if(this.missingSpritesMaxRetries <= retriesCount){
                Logger.debug('Sprite "'+deathKey+'" not available.', deathKey);
                return false;
            }
            setTimeout(
                () => this.playDeathAnimation(deathKey, currentScene, message, retriesCount + 1),
                this.missingSpritesTimeOut
            );
            return false;
        }
        let skeletonSprite = currentScene.physics.add.sprite(message.x, message.y, deathKey);
        let deadSprite = this.characterSkillSprites.fetchCharacterSprite(
            currentScene,
            sc.get(message, ActionsConst.DATA_OBJECT_KEY_TARGET, '')
        );
        skeletonSprite.setDepth(
            deadSprite
                ? deadSprite.depth
                : currentScene.fetchCharacterDepth(
                    message.x,
                    message.y + currentScene.map.tileHeight / 2,
                    skeletonSprite
                )
        );
        skeletonSprite.anims.play(deathKey, true).on('animationcomplete', () => {
            skeletonSprite.destroy();
        });
        return true;
    }

}

module.exports.ObjectBattleAnimation = ObjectBattleAnimation;
