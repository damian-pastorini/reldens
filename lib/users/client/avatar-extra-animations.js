/**
 *
 * Reldens - AvatarExtraAnimations
 *
 * Creates the players animations configured besides the four walk directions. Every other key in the avatar frames
 * config ("client/players/animations/<avatar key>Frames", or "defaultFrames" for an avatar without its own frames) is
 * an animation of that avatar, created with the key "<avatar key>_<config key>": "idle", "idle_left",
 * "fireball_cast_left", "default_atk" or any other, with the same values of the objects animations: "start", "end",
 * "frameRate", "repeat", "destroyTime", and "asset_key" for the frames of another image. That image is loaded from the
 * custom sprites folder with the players frame size or the "frameWidth" and "frameHeight" of the animation. An
 * animation plays one time unless "repeat" is set, and the idle ones repeat. A wrong value or a missing image only
 * discards that animation. The scene preloader creates one instance and keeps it.
 *
 */

const { UsersConst } = require('../constants');
const { GameConst } = require('../../game/constants');
const { Logger, sc } = require('@reldens/utils');

/**
 * @typedef {import('../../game/client/scene-preloader').ScenePreloader} ScenePreloader
 */
class AvatarExtraAnimations
{

    constructor()
    {
        /** @type {Array<string>} */
        this.walkKeys = [GameConst.LEFT, GameConst.RIGHT, GameConst.UP, GameConst.DOWN];
    }

    /**
     * @param {ScenePreloader} scenePreloader
     * @param {Object} playersAnimationsConfig
     * @returns {Array<string>}
     */
    preloadSheets(scenePreloader, playersAnimationsConfig)
    {
        let sheetsKeys = [];
        for(let configKey of Object.keys(playersAnimationsConfig)){
            if(!configKey.endsWith(GameConst.CHARACTER_ANIMATIONS.FRAMES_SUFFIX)){
                continue;
            }
            let avatarFrames = playersAnimationsConfig[configKey];
            for(let animationKey of this.fetchExtraKeys(avatarFrames)){
                let sheetKey = sc.get(avatarFrames[animationKey], 'asset_key', '');
                if('' === sheetKey || sheetsKeys.includes(sheetKey) || scenePreloader.textures.exists(sheetKey)){
                    continue;
                }
                sheetsKeys.push(sheetKey);
                scenePreloader.load.spritesheet(
                    sheetKey,
                    UsersConst.SKINS.SPRITES_BUCKET+sheetKey+GameConst.FILES.EXTENSIONS.PNG,
                    Object.assign({}, scenePreloader.playerSpriteSize, avatarFrames[animationKey])
                );
            }
        }
        return sheetsKeys;
    }

    /**
     * @param {ScenePreloader} scenePreloader
     * @param {string} avatarKey
     * @param {Object} avatarFrames
     * @returns {Array<string>}
     */
    create(scenePreloader, avatarKey, avatarFrames)
    {
        let createdKeys = [];
        for(let animationKey of this.fetchExtraKeys(avatarFrames)){
            let animationData = avatarFrames[animationKey];
            let createKey = avatarKey+'_'+animationKey;
            if(!sc.isObject(animationData)){
                Logger.error('Invalid animation data for "'+createKey+'".', animationData);
                continue;
            }
            let imageKey = sc.get(animationData, 'asset_key', avatarKey);
            if(!scenePreloader.textures.exists(imageKey)){
                Logger.error('Image "'+imageKey+'" not found for the animation "'+createKey+'".');
                continue;
            }
            let isIdle = 0 === animationKey.indexOf(GameConst.CHARACTER_ANIMATIONS.IDLE_KEY);
            let createData = Object.assign({start: 0, end: -1}, animationData, {
                k: createKey,
                'img': imageKey,
                repeat: sc.get(animationData, 'repeat', isIdle ? GameConst.CHARACTER_ANIMATIONS.INFINITE_REPEAT : 0),
                hide: false
            });
            let animation = scenePreloader.createAnimationWith(createData);
            if(!animation){
                continue;
            }
            animation.destroyTime = sc.get(animationData, 'destroyTime', 0);
            createdKeys.push(createKey);
        }
        return createdKeys;
    }

    /**
     * @param {Object} avatarFrames
     * @returns {Array<string>}
     */
    fetchExtraKeys(avatarFrames)
    {
        if(!sc.isObject(avatarFrames)){
            return [];
        }
        return Object.keys(avatarFrames).filter(animationKey => !this.walkKeys.includes(animationKey));
    }

}

module.exports.AvatarExtraAnimations = AvatarExtraAnimations;
