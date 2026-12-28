/**
 *
 * Reldens - CharacterSkillSprites
 *
 * Plays the skills sprites of the characters, players and objects use the same one. A sprite played over a character
 * moves with it, unless it is told to stay in its place, at its depth, above or below it by the "depthByPlayer" of the
 * animation. Every sprite is destroyed at its "destroyTime" or, without it, when its animation completes. The class
 * that plays the sprites creates one instance and keeps it, its counter gives every sprite that follows a character
 * its own key in the character moving sprites.
 *
 */

const { sc } = require('@reldens/utils');

/**
 * @typedef {import('phaser').Scene} PhaserScene
 */
class CharacterSkillSprites
{

    constructor()
    {
        /** @type {number} */
        this.attachedCounter = 0;
    }

    /**
     * @param {PhaserScene} currentScene
     * @param {string} characterKey
     * @returns {Object|boolean}
     */
    fetchCharacterSprite(currentScene, characterKey)
    {
        return sc.get(currentScene.player.players, characterKey, false)
            || sc.get(sc.get(currentScene.objectsAnimations, characterKey, false), 'sceneSprite', false);
    }

    /**
     * A player sprite is drawn at the player position minus the players size offsets (see PlayerEngine.addPlayer), an
     * object sprite at the object position moved by its positionFix (the object animation keeps the position), and a
     * point is already a position.
     *
     * @param {PhaserScene} currentScene
     * @param {{x: number, y: number}} character
     * @returns {{x: number, y: number}}
     */
    fetchCharacterPosition(currentScene, character)
    {
        let playerEngine = currentScene.player;
        let objectAnimation = Object.values(currentScene.objectsAnimations).find(
            (sceneObject) => character === sceneObject.sceneSprite
        );
        return character === sc.get(playerEngine.players, character.playerId, false)
            ? {x: character.x + playerEngine.leftOff, y: character.y + playerEngine.topOff}
            : objectAnimation || character;
    }

    /**
     * @param {PhaserScene} currentScene
     * @param {Object} animation
     * @param {{x: number, y: number}} position
     * @param {number} depth
     * @returns {Object}
     */
    play(currentScene, animation, position, depth)
    {
        let skillSprite = currentScene.physics.add.sprite(position.x, position.y, animation.key);
        skillSprite.setDepth(depth);
        let destroyTime = sc.get(animation, 'destroyTime', 0);
        if(0 < destroyTime){
            setTimeout(() => skillSprite.destroy(), destroyTime);
        }
        if(0 === destroyTime){
            skillSprite.on('animationcomplete', () => skillSprite.destroy());
        }
        skillSprite.anims.play(animation.key, true);
        return skillSprite;
    }

    /**
     * @param {PhaserScene} currentScene
     * @param {Object} animation
     * @param {Object} characterSprite
     * @param {boolean} [followsCharacter]
     * @returns {Object}
     */
    playOverCharacter(currentScene, animation, characterSprite, followsCharacter = true)
    {
        let skillSprite = this.play(
            currentScene,
            animation,
            characterSprite,
            characterSprite.depth+('above' === animation.depthByPlayer ? 1 : -0.1)
        );
        skillSprite.depthByPlayer = animation.depthByPlayer;
        if(!followsCharacter){
            return skillSprite;
        }
        let attachedKey = animation.key+'_'+(++this.attachedCounter);
        characterSprite.moveSprites[attachedKey] = skillSprite;
        skillSprite.on('destroy', () => delete characterSprite.moveSprites[attachedKey]);
        return skillSprite;
    }

}

module.exports.CharacterSkillSprites = CharacterSkillSprites;
