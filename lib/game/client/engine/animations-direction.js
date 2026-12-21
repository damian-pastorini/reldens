/**
 *
 * Reldens - AnimationsDirection
 *
 * Finds the direction of an animation from the position of its origin to the position of its target, for every skill
 * state (cast, attack, effect, bullet, hit and death) and the level up. The animation "dir" value sets the directions
 * it has (GameConst.CHARACTER_ANIMATIONS.DIR): 1 for the four of them (the longest distance wins), 2 for up and down,
 * and 3 for left and right. An animation without a target (or a character that is its own target) uses the current
 * direction of the character. The class that plays the animations creates one instance and keeps it.
 *
 */

const { GameConst } = require('../../constants');
const { sc } = require('@reldens/utils');

class AnimationsDirection
{

    /**
     * @param {{x: number, y: number}} origin
     * @param {{x: number, y: number}} target
     * @param {string} currentDirection
     * @param {number} [animationDir]
     * @returns {string}
     */
    fetchDirection(origin, target, currentDirection, animationDir = GameConst.CHARACTER_ANIMATIONS.DIR.ALL)
    {
        let distanceX = target.x - origin.x;
        let distanceY = target.y - origin.y;
        if(0 === distanceX && 0 === distanceY && this.hasDirection(animationDir, currentDirection)){
            return currentDirection;
        }
        let dirValues = GameConst.CHARACTER_ANIMATIONS.DIR;
        let isHorizontal = dirValues.HORIZONTAL === animationDir
            || (dirValues.ALL === animationDir && Math.abs(distanceX) >= Math.abs(distanceY));
        if(isHorizontal){
            return 0 <= distanceX ? GameConst.RIGHT : GameConst.LEFT;
        }
        return 0 <= distanceY ? GameConst.DOWN : GameConst.UP;
    }

    /**
     * @param {number} animationDir
     * @param {string} direction
     * @returns {boolean}
     */
    hasDirection(animationDir, direction)
    {
        return (
            (GameConst.UP === direction || GameConst.DOWN === direction)
            && GameConst.CHARACTER_ANIMATIONS.DIR.HORIZONTAL !== animationDir
        ) || (
            (GameConst.LEFT === direction || GameConst.RIGHT === direction)
            && GameConst.CHARACTER_ANIMATIONS.DIR.VERTICAL !== animationDir
        );
    }

    /**
     * @param {Object<string, number>} directionalAnimations
     * @param {string} animationKey
     * @param {{x: number, y: number}} origin
     * @param {{x: number, y: number}} target
     * @param {string} currentDirection
     * @returns {string}
     */
    fetchAnimationKey(directionalAnimations, animationKey, origin, target, currentDirection)
    {
        let animationDir = sc.get(directionalAnimations, animationKey, 0);
        if(0 === animationDir){
            return animationKey;
        }
        return animationKey+'_'+this.fetchDirection(origin, target, currentDirection, animationDir);
    }

}

module.exports.AnimationsDirection = AnimationsDirection;
