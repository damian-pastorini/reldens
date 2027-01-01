/**
 *
 * Reldens - ScenePreloader
 *
 * Phaser preloader scene for loading game assets and creating the UI layer.
 * Manages asset loading for maps, images, sprites, and HTML templates, displays loading progress,
 * initializes UI elements (minimap, instructions, settings, joystick), creates animations,
 * and coordinates with the dynamic scene for game start. The loading elements are placed for the current game size and
 * again on every resize until the load completes, the optional background image is loaded before any other asset. The
 * UI scene releases the held arrow button, the dragged joystick and the held keys when the window loses the focus.
 *
 */

const { Scene, Geom, Display, Core } = require('phaser');
const { FullScreenHandler } = require('./handlers/full-screen-handler');
const { MinimapUi } = require('./minimap-ui');
const { InstructionsUi } = require('./instructions-ui');
const { SettingsUi } = require('./settings-ui');
const { Joystick } = require('./joystick');
const { AvatarExtraAnimations } = require('../../users/client/avatar-extra-animations');
const { GameConst } = require('../constants');
const { ActionsConst } = require('../../actions/constants');
const { Logger, sc } = require('@reldens/utils');

/**
 * @typedef {import('./game-manager').GameManager} GameManager
 *
 * @typedef {Object} ScenePreloaderProps
 * @property {string} name
 * @property {string} map
 * @property {Object} images
 * @property {boolean} uiScene
 * @property {GameManager} gameManager
 * @property {Object} preloadAssets
 * @property {Object} objectsAnimationsData
 */
class ScenePreloader extends Scene
{

    /**
     * @param {ScenePreloaderProps} props
     */
    constructor(props)
    {
        super({key: props.name});
        this.relatedSceneKey = props.name.replace(GameConst.SCENE_PRELOADER, '');
        this.progressBar = null;
        this.progressCompleteRect = null;
        this.progressRect = null;
        this.loadingBackground = null;
        this.userInterfaces = {};
        this.preloadMapKey = props.map;
        this.preloadImages = props.images;
        this.uiScene = props.uiScene;
        this.avatarExtraAnimations = new AvatarExtraAnimations();
        this.elementsUi = {};
        this.gameManager = props.gameManager;
        this.eventsManager = props.gameManager.events;
        this.preloadAssets = props.preloadAssets || {};
        this.directionalAnimations = {};
        this.objectsAnimations = {};
        /** @type {HTMLElement|null} */
        this.heldButton = null;
        if(!this.gameManager.createdAnimations){
            this.gameManager.createdAnimations = {};
        }
        let currentScene = this.gameManager.activeRoomEvents.getActiveScene();
        currentScene.objectsAnimationsData = props.objectsAnimationsData;
        this.playerSpriteSize = {
            frameWidth: this.gameManager.config.get('client/players/size/width', GameConst.PLAYER_SIZE.WIDTH),
            frameHeight: this.gameManager.config.get('client/players/size/height', GameConst.PLAYER_SIZE.HEIGHT)
        };
        this.useJoystick = this.gameManager.config.getWithoutLogs(
            'client/ui/controls/useJoystick',
            true
        );
        this.useJoystickOnLowResolutions = this.gameManager.config.getWithoutLogs(
            'client/ui/controls/useJoystickOnLowResolutions',
            true
        );
        this.joystick = new Joystick({scenePreloader: this});
    }

    preload()
    {
        // @NOTE: this event runs ONLY ONE TIME for each scene.
        let eventUiScene = this.uiScene ? this : this.gameManager.gameEngine.uiScene;
        this.eventsManager.emitSync('reldens.beforePreload', this, eventUiScene);
        this.showLoadingProgressBar();
        this.preloadUiScene();
        this.preloadMapJson();
        // @TODO - BETA - CHECK - Test a multiple tiles images case.
        this.preloadMapImages();
        this.preloadValidAssets();
        this.preloadPlayerDefaultSprite();
        this.preloadArrowPointer();
        // @TODO - BETA - Move everything related to player stats into the users pack or create a new pack.
        this.load.image(
            GameConst.ICON_STATS,
            this.gameManager.config.get('client/general/assets/statsIconPath', '/assets/icons/book.png')
        );
        this.load.once('complete', this.onLoadComplete, this);
        this.configuredFrameRate = this.gameManager.config.get(
            'client/general/animations/frameRate',
            GameConst.GRAPHICS.FRAME_RATE
        );
    }

    preloadMapJson()
    {
        if(!this.preloadMapKey){
            return;
        }
        // @TODO - BETA - Refactor to pass the map_filename from the server as a parameter.
        this.load.tilemapTiledJSON(this.preloadMapKey, '/assets/maps/'+this.preloadMapKey+'.json');
    }

    preloadArrowPointer()
    {
        if(!this.gameManager.config.get('client/ui/pointer/show')){
            return;
        }
        let pointerData = {
            frameWidth: this.gameManager.config.getWithoutLogs('client/general/assets/arrowDownFrameWidth', 32),
            frameHeight: this.gameManager.config.getWithoutLogs('client/general/assets/arrowDownFrameHeight', 32)
        };
        this.load.spritesheet(
            GameConst.ARROW_DOWN,
            this.gameManager.config.get('client/general/assets/arrowDownPath', '/assets/sprites/arrow-down.png'),
            pointerData
        );
    }

    preloadUiScene()
    {
        if(!this.uiScene){
            return;
        }
        // @NOTE: the events here run only once over all the game progress.
        this.eventsManager.emitSync('reldens.beforePreloadUiScene', this);
        if(this.gameManager.config.get('client/ui/playerBox/enabled')){
            this.load.html('playerBox', '/assets/html/ui-player-box.html');
        }
        if(this.gameManager.config.get('client/ui/controls/enabled')){
            this.load.html('controls', '/assets/html/ui-controls.html');
        }
        if(this.gameManager.config.get('client/ui/sceneLabel/enabled')){
            this.load.html('sceneLabel', '/assets/html/ui-scene-label.html');
        }
        if(this.gameManager.config.get('client/ui/instructions/enabled')){
            this.load.html('instructions', '/assets/html/ui-instructions.html');
        }
        if(this.gameManager.config.get('client/ui/minimap/enabled')){
            this.load.html('minimap', '/assets/html/ui-minimap.html');
        }
        if(this.gameManager.config.get('client/ui/settings/enabled')){
            this.load.html('settings', '/assets/html/ui-settings.html');
            this.load.html('settings-content', '/assets/html/ui-settings-content.html');
        }
        if(this.gameManager.config.getWithoutLogs('client/ui/preloadTarget/enabled', true)){
            this.load.html('uiTarget', '/assets/html/ui-target.html');
        }
        if(this.gameManager.config.getWithoutLogs('client/ui/fullScreenButton/enabled', true)){
            this.load.html('fullScreenButton', '/assets/html/ui-full-screen-button.html');
        }
        if(this.gameManager.config.getWithoutLogs('client/ui/preloadOptionsTemplates/enabled', true)){
            this.load.html('uiOptionButton', '/assets/html/ui-option-button.html');
            this.load.html('uiOptionIcon', '/assets/html/ui-option-icon.html');
            this.load.html('uiOptionsContainer', '/assets/html/ui-options-container.html');
        }
        if(this.gameManager.config.getWithoutLogs('client/ui/preloadLoading/enabled', true)){
            this.load.html('uiLoading', '/assets/html/ui-loading.html');
        }
        this.eventsManager.emitSync('reldens.preloadUiScene', this);
    }

    preloadMapImages()
    {
        if(!this.preloadImages){
            return;
        }
        for(let imageFile of this.preloadImages){
            this.load.image(imageFile, `/assets/maps/${imageFile}`);
            //Logger.debug('Preload map image: "'+imageFile+'".');
        }
    }

    preloadValidAssets()
    {
        if(!sc.isObject(this.preloadAssets)){
            Logger.info('None assets available for preload.');
            return;
        }
        // @TODO - BETA - Remove the hardcoded file extensions.
        let preloadAssetsKeys = Object.keys(this.preloadAssets);
        for(let i of preloadAssetsKeys){
            let asset = this.preloadAssets[i];
            if('spritesheet' !== asset.asset_type){
                continue;
            }
            let assetParams = sc.toJson(asset.extra_params);
            if(!assetParams){
                Logger.error('Missing spritesheet params.', asset);
                continue;
            }
            this.load.spritesheet(asset.asset_key, `/assets/custom/sprites/${asset.asset_file}`, assetParams);
        }
    }

    create()
    {
        // @NOTE: this event runs once for each scene.
        let eventUiScene = this.uiScene ? this : this.gameManager.gameEngine.uiScene;
        this.eventsManager.emitSync('reldens.createPreload', this, eventUiScene);
        if(this.uiScene){
            this.createUiScene();
        }
        let avatarKey = sc.get(this.gameManager.playerData, 'avatarKey', GameConst.IMAGE_PLAYER);
        this.createPlayerAnimations(sc.get(this.gameManager.mappedAvatars, avatarKey, avatarKey));
        this.createArrowAnimation();
    }

    createUiScene()
    {
        // @NOTE: the events here run only once over all the game progress.
        this.eventsManager.emitSync('reldens.beforeCreateUiScene', this);
        // @TODO - BETA - Replace all different DOM references and standardize with the game engine driver.
        this.createPlayerBox();
        this.createTargetUi();
        this.createSceneLabelBox();
        this.createControlsBox();
        this.createInstructionsBox();
        this.createMiniMap();
        this.createSettingsUi();
        this.createFullScreenButton();
        this.game.events.on(Core.Events.BLUR, this.releaseHeldControls, this);
        this.eventsManager.emitSync('reldens.createUiScene', this);
    }

    createFullScreenButton()
    {
        let fullScreenUi = this.getUiConfig('fullScreenButton');
        if(!fullScreenUi.enabled){
            return;
        }
        this.elementsUi['fullScreenButton'] = this.createUi('fullScreenButton', fullScreenUi);
        this.fullScreen = new FullScreenHandler(this.gameManager);
        this.fullScreen.activateFullScreen();
    }

    createSettingsUi() {
        let settingsConfig = this.getUiConfig('settings');
        if(!settingsConfig.enabled){
            return;
        }
        this.settingsUi = new SettingsUi();
        this.settingsUi.createSettings(settingsConfig, this);
    }

    createMiniMap()
    {
        let minimapConfig = this.getUiConfig('minimap');
        if(!minimapConfig.enabled){
            return;
        }
        this.minimapUi = new MinimapUi();
        this.minimapUi.createMinimap(minimapConfig, this);
    }

    createInstructionsBox()
    {
        let instConfig = this.getUiConfig('instructions');
        if(!instConfig.enabled){
            return;
        }
        this.instructionsUi = new InstructionsUi();
        this.instructionsUi.createInstructions(instConfig, this);
    }

    createControlsBox()
    {
        let controlsUi = this.getUiConfig('controls');
        if(!controlsUi.enabled){
            return;
        }
        this.elementsUi['controls'] = this.createUi('controls', controlsUi);
        let controlsBox = this.gameManager.gameDom.getElement('.ui-box-controls-main-container');
        if(this.useJoystick || this.useJoystickOnLowResolutions){
            controlsBox.classList.add('ui-box-joystick');
            this.joystick.registerJoystickController();
        }
        if(this.useJoystickOnLowResolutions && controlsBox){
            controlsBox.classList.add('joystick-small-resolutions-only');
        }
        this.registerControllers(this.elementsUi['controls']);
    }

    /**
     * @param {string} key
     * @param {Object} uiConfig
     * @returns {Phaser.GameObjects.DOMElement}
     */
    createUi(key, uiConfig)
    {
        Logger.debug('Creating UI "'+key+'".', uiConfig);
        return this.createContent(key, uiConfig.uiX, uiConfig.uiY);
    }

    /**
     * @param {string} key
     * @param {number} x
     * @param {number} y
     * @returns {Phaser.GameObjects.DOMElement}
     */
    createContent(key, x, y)
    {
        return this.add.dom(x, y).createFromCache(key);
    }

    createSceneLabelBox()
    {
        let sceneLabelUi = this.getUiConfig('sceneLabel');
        if(!sceneLabelUi.enabled){
            return;
        }
        this.elementsUi['sceneLabel'] = this.createUi('sceneLabel', sceneLabelUi);
    }

    createTargetUi()
    {
        let targetUi = this.getUiConfig('uiTarget');
        if(!targetUi.enabled){
            return;
        }
        this.uiTarget = this.createUi('uiTarget', targetUi);
        let closeButton = this.uiTarget.getChildByProperty('className', 'close-target');
        closeButton.addEventListener('click', () => {
            this.gameManager.gameEngine.clearTarget();
        });
    }

    createPlayerBox()
    {
        let playerBox = this.getUiConfig('playerBox');
        if(!playerBox.enabled){
            return;
        }
        this.elementsUi['playerBox'] = this.createUi('playerBox', playerBox);
        let logoutButton = this.elementsUi['playerBox'].getChildByProperty('id', 'logout');
        logoutButton?.addEventListener('click', () => {
            this.gameManager.forcedDisconnection = true;
            // @TODO - BETA - Move this into an event on the firebase plugin.
            if(this.gameManager.firebase.isActive){
                this.gameManager.firebase.app.auth().signOut();
            }
            this.gameManager.gameDom.getWindow().location.reload();
        });
    }

    /**
     * @param {string} uiName
     * @param {number} [newWidth]
     * @param {number} [newHeight]
     * @returns {Object}
     */
    getUiConfig(uiName, newWidth, newHeight)
    {
        let {uiX, uiY} = this.getUiPosition(uiName, newWidth, newHeight);
        return {enabled: this.gameManager.config.getWithoutLogs('client/ui/'+uiName+'/enabled'), uiX, uiY}
    }

    /**
     * @param {string} uiName
     * @param {number} [newWidth]
     * @param {number} [newHeight]
     * @returns {Object}
     */
    getUiPosition(uiName, newWidth, newHeight)
    {
        if('' === uiName){
            uiName = 'default';
        }
        let uiConfig = this.gameManager.config.getWithoutLogs('client/ui/'+uiName, {});
        let uiX = sc.get(uiConfig, 'x', 0);
        let uiY = sc.get(uiConfig, 'y', 0);
        if(this.gameManager.config.get('client/ui/screen/responsive')){
            let rX = sc.get(uiConfig, 'responsiveX', false);
            let rY = sc.get(uiConfig, 'responsiveY', false);
            let gameContainer = this.gameManager.gameDom.getElement(GameConst.SELECTORS.GAME_CONTAINER);
            if(!newWidth){
                newWidth = gameContainer.offsetWidth;
            }
            if(!newHeight){
                newHeight = gameContainer.offsetHeight;
            }
            uiX = false !== rX ? rX * newWidth / 100 : 0;
            uiY = false !== rY ? rY * newHeight / 100 : 0;
        }
        return {uiX, uiY};
    }

    preloadPlayerDefaultSprite()
    {
        let fallbackImage = this.gameManager.config.get(
            'client/players/animations/fallbackImage',
            GameConst.IMAGE_PLAYER_BASE
        );
        this.load.spritesheet(GameConst.IMAGE_PLAYER, '/assets/custom/sprites/'+fallbackImage, this.playerSpriteSize);
        this.avatarExtraAnimations.preloadSheets(this, this.gameManager.config.get('client/players/animations', {}));
    }

    /**
     * @param {string} avatarKey
     */
    createPlayerAnimations(avatarKey)
    {
        let defaultFrames = this.gameManager.config.get('client/players/animations/defaultFrames');
        let avatarFrames = this.gameManager.config.getWithoutLogs(
            'client/players/animations/'+avatarKey+'Frames',
            defaultFrames
        );
        let walkFrames = Object.assign({}, defaultFrames, avatarFrames);
        let availableAnimations = [{
                k: avatarKey + '_' + GameConst.LEFT,
                img: avatarKey,
                start: walkFrames.left.start || 3,
                end: walkFrames.left.end || 5,
                repeat: -1,
                hide: false
            }, {
                k: avatarKey + '_' + GameConst.RIGHT,
                img: avatarKey,
                start: walkFrames.right.start || 6,
                end: walkFrames.right.end || 8,
                repeat: -1,
                hide: false
            }, {
                k: avatarKey + '_' + GameConst.UP,
                img: avatarKey,
                start: walkFrames.up.start || 9,
                end: walkFrames.up.end || 11,
                repeat: -1,
                hide: false
            }, {
                k: avatarKey + '_' + GameConst.DOWN,
                img: avatarKey,
                start: walkFrames.down.start || 0,
                end: walkFrames.down.end || 2,
                repeat: -1,
                hide: false
            }
        ];
        for(let anim of availableAnimations){
            this.createAnimationWith(anim);
        }
        this.avatarExtraAnimations.create(this, avatarKey, avatarFrames);
        this.eventsManager.emitSync('reldens.createPlayerAnimations', this, avatarKey);
    }

    createArrowAnimation()
    {
        if(!this.gameManager.config.get('client/ui/pointer/show')){
            return;
        }
        let arrowAnim = {
            k: GameConst.ARROW_DOWN,
            img: GameConst.ARROW_DOWN, // this is the loaded image key
            start: 0,
            end: 2,
            repeat: 3,
            rate: 6
        };
        this.createAnimationWith(arrowAnim);
    }

    /**
     * @param {Object} anim
     * @returns {Object}
     */
    createAnimationWith(anim)
    {
        if(this.gameManager.createdAnimations[anim.k]){
            return;
        }
        let animationConfig = {
            key: anim.k,
            frames: this.anims.generateFrameNumbers(anim.img, {start: anim.start, end: anim.end}),
            frameRate: sc.get(anim, 'frameRate', this.configuredFrameRate),
            repeat: anim.repeat,
            hideOnComplete: sc.get(anim, 'hide', true),
        };
        //Logger.debug('Creating animation: '+anim.k, animationConfig);
        this.gameManager.createdAnimations[anim.k] = this.anims.create(animationConfig);
        return this.gameManager.createdAnimations[anim.k];
    }

    /**
     * @param {Phaser.GameObjects.DOMElement} controllersBox
     */
    registerControllers(controllersBox)
    {
        // @TODO - BETA - Controllers will be part of the configuration in the database.
        this.setupDirButtonInBox(GameConst.UP, controllersBox);
        this.setupDirButtonInBox(GameConst.DOWN, controllersBox);
        this.setupDirButtonInBox(GameConst.LEFT, controllersBox);
        this.setupDirButtonInBox(GameConst.RIGHT, controllersBox);
        this.setupDefaultActionKey(controllersBox);
    }

    /**
     * @param {Phaser.GameObjects.DOMElement} controllersBox
     */
    setupDefaultActionKey(controllersBox)
    {
        // if the default action is not specified we won't show the button:
        let defaultActionKey = this.gameManager.config.get('client/ui/controls/defaultActionKey');
        if(!defaultActionKey){
            return;
        }
        let actionBox = this.createActionBox(defaultActionKey);
        this.gameManager.gameDom.appendToElement('.action-buttons', actionBox);
        this.setupActionButtonInBox(defaultActionKey, controllersBox);
    }

    /**
     * @param {string} actionKey
     * @returns {string}
     */
    createActionBox(actionKey)
    {
        return this.gameManager.gameEngine.parseTemplate(this.cache.html.get(ActionsConst.TEMPLATES.ACTION_BOX), {
            key: actionKey,
            actionName: actionKey
        });
    }

    /**
     * @param {string} dir
     * @param {Phaser.GameObjects.DOMElement} box
     */
    setupDirButtonInBox(dir, box)
    {
        let btn = box.getChildByProperty('id', dir);
        if(btn){
            this.hold(btn, {dir: dir});
        }
    }

    /**
     * @param {string} action
     * @param {Phaser.GameObjects.DOMElement} box
     */
    setupActionButtonInBox(action, box)
    {
        let actionButton = box.getChildByProperty('id', action);
        if(!actionButton){
            return;
        }
        if(this.gameManager.config.get('client/general/controls/action_button_hold')){
            this.hold(actionButton, action);
            return;
        }
        actionButton?.addEventListener('click', () => {
            let currentScene = this.gameManager.activeRoomEvents.getActiveScene();
            let dataSend = {
                act: ActionsConst.ACTION,
                target: currentScene.player.currentTarget,
                type: action
            };
            this.gameManager.activeRoomEvents.send(dataSend);
        });
    }

    /**
     * @param {HTMLElement} button
     * @param {Object|string} action
     */
    hold(button, action)
    {
        button.addEventListener('mousedown', (event) => {
            this.startHold(event, button, action);
        });
        button.addEventListener('mouseup', (event) => {
            this.endHold(event, button);
        });
        button.addEventListener('mouseout', (event) => {
            this.endHold(event, button);
        });
        button.addEventListener('touchstart', (event) => {
            this.startHold(event, button, action);
        });
        button.addEventListener('touchend', (event) => {
            this.endHold(event, button);
        });
        button.addEventListener('touchcancel', (event) => {
            this.endHold(event, button);
        });
    }

    /**
     * @param {Event} event
     * @param {HTMLElement} button
     * @param {Object|string} action
     */
    startHold(event, button, action)
    {
        event.preventDefault();
        this.heldButton = button;
        if(this.gameManager.config.get('client/ui/controls/opacityEffect')){
            button.classList.add('button-opacity-off');
        }
        let currentScene = this.gameManager.activeRoomEvents.getActiveScene();
        let dataSend = action;
        // @TODO - BETA - Controllers will be part of the configuration in the database.
        if(!sc.hasOwn(action, 'dir')){
            dataSend = {
                act: ActionsConst.ACTION,
                target: currentScene.player.currentTarget,
                type: action.type
            };
        }
        this.gameManager.activeRoomEvents.send(dataSend);
    }

    /**
     * @param {Event} event
     * @param {HTMLElement} button
     */
    endHold(event, button)
    {
        event.preventDefault();
        if(this.heldButton !== button){
            return;
        }
        this.releaseHeldButton(button);
    }

    /**
     * The window that loses the focus never gets the release of the held arrow button, of the dragged joystick or of the
     * held keys (Phaser resets its keys without a key up), so they are released here and the player stops.
     */
    releaseHeldControls()
    {
        if(this.heldButton){
            this.releaseHeldButton(this.heldButton);
        }
        if(this.joystick.isDragging){
            this.joystick.handleStop();
        }
        let player = this.gameManager.getCurrentPlayer();
        if(player){
            player.releaseHeldKeys();
        }
    }

    /**
     * @param {HTMLElement} button
     */
    releaseHeldButton(button)
    {
        this.heldButton = null;
        if(this.gameManager.config.get('client/ui/controls/opacityEffect')){
            button.classList.remove('button-opacity-off');
        }
        let player = this.gameManager.activeRoomEvents.getActiveScene()?.player;
        if(player){
            player.stop();
            return;
        }
        this.gameManager.activeRoomEvents.send({act: GameConst.STOP});
    }

    showLoadingProgressBar()
    {
        let loadingDefaults = GameConst.LOADING.DEFAULTS;
        if(!this.gameManager.config.getWithoutLogs('client/ui/loading/show', loadingDefaults.SHOW)){
            return;
        }
        this.progressBarWidthPercent = this.gameManager.config.getWithoutLogs(
            'client/ui/loading/barWidthPercent',
            loadingDefaults.BAR_WIDTH_PERCENT
        );
        this.progressBarColor = Display.Color.HexStringToColor(
            this.gameManager.config.getWithoutLogs('client/ui/loading/barColor', loadingDefaults.BAR_COLOR)
        ).color;
        this.progressBarBackgroundColor = Display.Color.HexStringToColor(
            this.gameManager.config.getWithoutLogs(
                'client/ui/loading/barBackgroundColor',
                loadingDefaults.BAR_BACKGROUND_COLOR
            )
        ).color;
        this.progressCompleteRect = new Geom.Rectangle(
            0,
            0,
            0,
            this.gameManager.config.getWithoutLogs('client/ui/loading/barHeight', loadingDefaults.BAR_HEIGHT)
        );
        this.progressRect = Geom.Rectangle.Clone(this.progressCompleteRect);
        this.progressBar = this.createGraphics();
        let fontFamily = this.gameManager.config.get('client/ui/loading/font');
        let loadingFontSize = this.gameManager.config.get('client/ui/loading/fontSize');
        let loadingAssetsSize = this.gameManager.config.get('client/ui/loading/assetsSize');
        this.loadingText = this.createText(
            0,
            0,
            this.gameManager.services.translator.t('game.loading.title'),
            {fontFamily, fontSize: loadingFontSize}
        );
        this.loadingText.setOrigin(0.5, 0.5);
        this.loadingText.setFill(this.gameManager.config.get('client/ui/loading/loadingColor'));
        this.percentText = this.createText(0, 0, '0%', {fontFamily, fontSize: loadingAssetsSize});
        this.percentText.setOrigin(0.5, 0.5);
        this.percentText.setFill(this.gameManager.config.get('client/ui/loading/percentColor'));
        this.assetText = this.createText(0, 0, '', {fontFamily, fontSize: loadingAssetsSize});
        this.assetText.setFill(this.gameManager.config.get('client/ui/loading/assetsColor'));
        this.assetText.setOrigin(0.5, 0.5);
        this.fitLoadingToScreen();
        this.preloadLoadingBackground();
        this.load.on('fileprogress', this.onFileProgress, this);
        this.load.on('progress', this.onLoadProgress, this);
        this.scale.on('resize', this.fitLoadingToScreen, this);
    }

    preloadLoadingBackground()
    {
        let backgroundImage = this.gameManager.config.getWithoutLogs(
            'client/ui/loading/backgroundImage',
            GameConst.LOADING.DEFAULTS.BACKGROUND_IMAGE
        );
        if(!backgroundImage){
            return;
        }
        if(this.textures.exists(GameConst.LOADING_BACKGROUND)){
            this.createLoadingBackground();
            return;
        }
        this.load.once('filecomplete-image-'+GameConst.LOADING_BACKGROUND, this.createLoadingBackground, this);
        this.load.image(GameConst.LOADING_BACKGROUND, backgroundImage);
    }

    createLoadingBackground()
    {
        this.loadingBackground = this.add.image(0, 0, GameConst.LOADING_BACKGROUND).setDepth(-1);
        this.fitLoadingToScreen();
    }

    fitLoadingToScreen()
    {
        let centerX = this.scale.width / 2;
        let centerY = this.scale.height / 2;
        let barHeight = this.progressCompleteRect.height;
        this.progressCompleteRect.width = this.scale.width * this.progressBarWidthPercent / 100;
        Geom.Rectangle.CenterOn(this.progressCompleteRect, centerX, centerY);
        this.progressRect.setPosition(this.progressCompleteRect.x, this.progressCompleteRect.y);
        this.loadingText.setPosition(centerX, centerY - barHeight);
        this.percentText.setPosition(centerX, centerY - GameConst.LOADING.PERCENT_TEXT_OFFSET_Y);
        this.assetText.setPosition(centerX, centerY + barHeight);
        this.onLoadProgress(this.load.progress);
        if(!this.loadingBackground){
            return;
        }
        this.loadingBackground.setPosition(centerX, centerY);
        this.loadingBackground.setScale(Math.max(
            this.scale.width / this.loadingBackground.width,
            this.scale.height / this.loadingBackground.height
        ));
    }

    /**
     * @param {number} width
     * @param {number} height
     * @param {string} text
     * @param {Object} styles
     * @returns {Phaser.GameObjects.Text}
     */
    createText(width, height, text, styles)
    {
        return this.add.text(width, height, text, styles);
    }

    /**
     * @returns {Phaser.GameObjects.Graphics}
     */
    createGraphics()
    {
        return this.add.graphics();
    }

    onLoadComplete()
    {
        this.load.off('fileprogress', this.onFileProgress, this);
        this.load.off('progress', this.onLoadProgress, this);
        this.scale.off('resize', this.fitLoadingToScreen, this);
        for(let child of [...this.children.list]){
            child.destroy();
        }
        this.scene.shutdown();
    }

    /**
     * @param {Object} file
     */
    onFileProgress(file)
    {
        if(!this.gameManager.config.get('client/ui/loading/showAssets')){
            return;
        }
        this.assetText.setText(this.gameManager.services.translator.t('game.loading.asset', {assetKey: file.key}));
    }

    /**
     * @param {number} progress
     */
    onLoadProgress(progress)
    {
        let progressText = parseInt(progress * 100) + '%';
        this.percentText.setText(progressText);
        this.progressRect.width = progress * this.progressCompleteRect.width;
        this.progressBar
            .clear()
            .fillStyle(this.progressBarBackgroundColor)
            .fillRectShape(this.progressCompleteRect)
            .fillStyle(this.progressBarColor)
            .fillRectShape(this.progressRect);
    }

    /**
     * @param {string} uiName
     * @param {boolean} [logError=true]
     * @returns {Object|false}
     */
    getUiElement(uiName, logError = true)
    {
        if(sc.hasOwn(this.elementsUi, uiName)){
            return this.elementsUi[uiName];
        }
        if(logError){
            Logger.error('UI not found.', {uiName});
        }
        return false;
    }

}

module.exports.ScenePreloader = ScenePreloader;
