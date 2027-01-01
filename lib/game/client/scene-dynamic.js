/**
 *
 * Reldens - SceneDynamic
 *
 * Main game scene class extending Phaser Scene for rendering the game world.
 * Manages map creation, tileset animations, minimap, player movement, object interpolation,
 * and input handling. Coordinates with GameManager for scene lifecycle and state management. A player position is
 * reached when its sprite is on the state position minus the player size offsets (the same target the interpolation
 * moves it to), so a new state exactly one offset away from the resting sprite is never dropped as reached, and every
 * player state runs its position and animation update before its entry is dropped (reached or stopped), so the stop
 * of a sprite already on its target still stops its animation. With an interpolationTime the players and objects sprites
 * cover the distance to every received position in that time, at a constant speed and whatever the frame rate is, and
 * keep the walk animation until they arrive; farther than interpolationMaxDistance they are placed directly. Without it,
 * and always for the bullets, they cover the interpolationSpeed share of the pending distance on every frame.
 * The received positions time is replaced by an even one (SteadyPatchesTime) on the next frame: the server sends the
 * patches every worldConfig.patchTime, but they arrive some milliseconds before or after, and the sprites speed changed
 * with each one.
 * Phaser draws the sprites and the map layers ordered by their depth, which is a vertical position of the map: the bottom
 * of its body for a character, and the bottom of its own column of tiles for each tile of the "over-player" layers (the
 * leaves of a tree, a roof). A Phaser layer has a single depth, so each of these layers is hidden and its same tiles are
 * drawn by one layer for every depth. The picture of a character is wider than a tile and the columns of a round tree end
 * on different rows, so the leaves beside the ones of its own column are always on the same side of it: over the
 * character while its feet are on one of these tiles and under it when they are not.
 *
 */

const { Scene, Input, Math: { Linear }, Tilemaps: { TilemapLayer, Components: { CullBounds } } } = require('phaser');
const { TileSetAnimation } = require('./tileset-animation');
const { Minimap } = require('./minimap');
const { SteadyPatchesTime } = require('./engine/steady-patches-time');
const { GameConst } = require('../constants');
const { ActionsConst } = require('../../actions/constants');
const { Logger, sc } = require('@reldens/utils');

/**
 * @typedef {import('./game-manager').GameManager} GameManager
 */
class SceneDynamic extends Scene
{

    /**
     * @param {string} key
     * @param {Object} data
     * @param {GameManager} gameManager
     */
    constructor(key, data, gameManager)
    {
        super({key});
        this.key = key;
        this.params = data;
        this.gameManager = gameManager;
        this.eventsManager = gameManager.events;
        this.configManager = gameManager.config;
        this.layers = {};
        this.overPlayerEndRows = {};
        this.transition = true;
        this.useTsAnimation = false;
        this.arrowSprite = false;
        this.objectsAnimationsData = false;
        this.objectsAnimations = {};
        this.setPropertiesFromConfig();
        this.minimap = this.createMinimapInstance(this.minimapConfig);
        this.player = false;
        this.interpolatePlayersPosition = {};
        this.interpolateObjectsPositions = {};
        this.lastPositionsTime = 0;
        this.positionsSteadyTime = new SteadyPatchesTime({
            patchTime: sc.get(data?.worldConfig, 'patchTime', 0),
            earlyShare: GameConst.STEADY_TIME.PATCHES_EARLY_SHARE,
            lateShare: GameConst.STEADY_TIME.PATCHES_LATE_SHARE,
            samplesLimit: GameConst.STEADY_TIME.SAMPLES_LIMIT
        });
        this.interpolationFrameTime = 0;
        this.interpolationFrameDelta = 0;
        this.generatedTilesets = [];
        this.tilesetAnimations = [];
        this.stopOnDeathOrDisabledSent = false;
    }

    /**
     * @returns {boolean}
     */
    setPropertiesFromConfig()
    {
        if(!this.configManager){
            this.configuredFrameRate = GameConst.GRAPHICS.FRAME_RATE;
            this.clientInterpolation = GameConst.INTERPOLATION.ENABLED;
            this.interpolationSpeed = GameConst.INTERPOLATION.SPEED;
            this.interpolationTime = 0;
            this.interpolationMaxDistance = GameConst.INTERPOLATION.MAX_DISTANCE;
            this.minimapConfig = {};
            return false;
        }
        this.configuredFrameRate = this.configManager.getWithoutLogs(
            'client/general/animations/frameRate',
            GameConst.GRAPHICS.FRAME_RATE
        );
        this.clientInterpolation = this.configManager.getWithoutLogs(
            'client/general/engine/clientInterpolation',
            GameConst.INTERPOLATION.ENABLED
        );
        this.interpolationSpeed = this.configManager.getWithoutLogs(
            'client/general/engine/interpolationSpeed',
            GameConst.INTERPOLATION.SPEED
        );
        this.interpolationTime = this.configManager.getWithoutLogs(
            'client/general/engine/interpolationTime',
            GameConst.INTERPOLATION.TIME
        );
        this.interpolationMaxDistance = this.configManager.getWithoutLogs(
            'client/general/engine/interpolationMaxDistance',
            GameConst.INTERPOLATION.MAX_DISTANCE
        );
        this.minimapConfig = this.configManager.getWithoutLogs('client/ui/minimap', {});
        return true;
    }

    /**
     * @param {Object} config
     * @returns {Minimap|false}
     */
    createMinimapInstance(config)
    {
        if(!this.minimapConfig.enabled){
            return false;
        }
        return new Minimap({config, events: this.eventsManager});
    }

    init()
    {
        this.scene.setVisible(false, this.key);
        this.input.keyboard.removeAllListeners();
    }

    async create()
    {
        this.eventsManager.emitSync('reldens.beforeSceneDynamicCreate', this);
        this.disableContextMenu();
        this.createControllerKeys();
        this.setupKeyboardAndPointerEvents();
        await this.createSceneMap();
        this.cameras.main.on('camerafadeincomplete', () => {
            this.transition = false;
            this.gameManager.gameDom.activeElement().blur();
            this.gameManager.setChangingScene(false);
            if(this.minimap){
                this.minimap.createMap(this, this.gameManager.getCurrentPlayerAnimation());
            }
        });
        this.eventsManager.emitSync('reldens.afterSceneDynamicCreate', this);
    }

    update()
    {
        this.interpolationFrameDelta = this.game.frameTime - this.interpolationFrameTime;
        this.interpolationFrameTime = this.game.frameTime;
        if(this.lastPositionsTime !== this.positionsSteadyTime.time){
            this.lastPositionsTime = this.positionsSteadyTime.fetchTime(this.lastPositionsTime);
        }
        this.interpolatePositions();
        this.movePlayerByPressedButtons();
    }

    /**
     * @returns {boolean}
     */
    disableContextMenu()
    {
        if(!this.gameManager.config.get('client/ui/controls/disableContextMenu')){
            return false;
        }
        this.gameManager.gameDom.getDocument().addEventListener('contextmenu', (event) => {
            event.preventDefault();
            event.stopPropagation();
        });
        return true;
    }

    setupKeyboardAndPointerEvents()
    {
        this.input.keyboard.on('keydown', (event) => {
            return this.executeKeyDownBehavior(event);
        });
        this.input.keyboard.on('keyup', (event) => {
            this.executeKeyUpBehavior(event);
        });
        this.input.on('pointerdown', (pointer, currentlyOver) => {
            return this.executePointerDownAction(pointer, currentlyOver);
        });
    }

    async createSceneMap()
    {
        let mapKey = sc.get(this.params, 'roomMap', this.params.roomName);
        this.map = this.make.tilemap({key: mapKey});
        this.overPlayerEndRows = this.mapOverPlayerEndRows();
        let loadMapImagesData = this.processMissingImagesFromTilesets(mapKey);
        await this.addTilesetImages(loadMapImagesData);
        this.registerLayers();
        this.registerTilesetAnimation();
    }

    /**
     * @returns {Array<Object>}
     */
    processMissingImagesFromTilesets(mapKey)
    {
        let mapFromCache = this.cache?.tilemap?.entries?.entries[mapKey]?.data;
        let loadMapImages = this.params.sceneImages;
        let loadingTilesetImageData = [];
        let loadMapImagesData = [];
        for(let tileset of mapFromCache.tilesets){
            if(!sc.inArray(tileset.image, loadMapImages)){
                this.load.image(tileset.image, `/assets/maps/${tileset.image}`).on('loaderror', (event) => {
                    Logger.error('Load map image error: ' + tileset.image, event);
                });
                loadingTilesetImageData.push({tilesetName: tileset.name, imageKey: tileset.image});
                continue;
            }
            loadMapImagesData.push({tilesetName: tileset.name, imageKey: tileset.image});
        }
        if(0 < loadingTilesetImageData.length){
            this.load.on('complete', async () => {
                for(let data of loadingTilesetImageData){
                    Logger.debug('Adding tileset "'+data.tilesetName+'" with image key "'+data.imageKey+'".');
                    let tileset = this.map.addTilesetImage(data.tilesetName, data.imageKey);
                    this.generatedTilesets.push(tileset);
                }
            });
            this.load.start();
        }
        return loadMapImagesData;
    }

    /**
     * @param {Array<Object>} loadMapImages
     */
    async addTilesetImages(loadMapImages)
    {
        for(let data of loadMapImages){
            let tilesetName = data.tilesetName;
            Logger.debug('Adding missing image to tileset "'+tilesetName+'" with image key "'+data.imageKey+'".');
            let tileset = this.map.addTilesetImage(tilesetName, data.imageKey);
            if(!tileset){
                Logger.critical(
                    'Tileset creation error. Check if the tileset name equals the imageKey without the extension.',
                    {
                        roomName: this.params.roomName,
                        imageKeys: loadMapImages,
                        createdTileset: tileset
                    }
                );
            }
            this.generatedTilesets.push(tileset);
        }
    }

    registerTilesetAnimation()
    {
        for(let tileset of this.generatedTilesets){
            if(!this.hasTilesetAnimations(tileset)){
                continue;
            }
            this.useTsAnimation = true;
            for(let i of Object.keys(this.layers)){
                let layer = this.layers[i];
                let tilesetAnimation = new TileSetAnimation();
                tilesetAnimation.register(layer, tileset);
                if(0 === tilesetAnimation.animations.length){
                    continue;
                }
                tilesetAnimation.start();
                this.tilesetAnimations.push(tilesetAnimation);
            }
        }
    }

    /**
     * @param {Object} tileset
     * @returns {boolean}
     */
    hasTilesetAnimations(tileset)
    {
        let tilesData = tileset?.tileData || {};
        let dataKeys = Object.keys(tilesData);
        if(0 === dataKeys.length){
            return false;
        }
        for(let i of dataKeys){
            if(tilesData[i].animation){
                return true;
            }
        }
        return false;
    }

    /**
     * @param {KeyboardEvent} event
     * @returns {boolean|void}
     */
    executeKeyDownBehavior(event)
    {
        if(this.gameManager.gameDom.insideInput()){
            return false;
        }
        // @TODO - BETA - Make configurable the keys related to the actions and skills.
        if(Input.Keyboard.KeyCodes.SPACE === event.keyCode && !this.gameManager.gameDom.insideInput()){
            if(!this.player){
                return false;
            }
            this.player.runActions();
        }
        if(Input.Keyboard.KeyCodes.ESC === event.keyCode){
            this.gameManager.gameEngine.clearTarget();
        }
        if(Input.Keyboard.KeyCodes.F5 === event.keyCode){
            this.gameManager.forcedDisconnection = true;
        }
        return true;
    }

    /**
     * @param {KeyboardEvent} event
     */
    executeKeyUpBehavior(event)
    {
        if(!this.player){
            return;
        }
        // stop all directional keys (arrows and wasd):
        let keys = this.availableControllersKeyCodes();
        if(-1 !== keys.indexOf(event.keyCode)){
            // @NOTE: all keyup events has to be sent.
            this.player.releaseKey(this.controllerKeyDirection(event.keyCode));
        }
    }

    /**
     * @param {number} keyCode
     * @returns {string}
     */
    controllerKeyDirection(keyCode)
    {
        return sc.get({
            [Input.Keyboard.KeyCodes.LEFT]: GameConst.LEFT,
            [Input.Keyboard.KeyCodes.A]: GameConst.LEFT,
            [Input.Keyboard.KeyCodes.RIGHT]: GameConst.RIGHT,
            [Input.Keyboard.KeyCodes.D]: GameConst.RIGHT,
            [Input.Keyboard.KeyCodes.UP]: GameConst.UP,
            [Input.Keyboard.KeyCodes.W]: GameConst.UP,
            [Input.Keyboard.KeyCodes.DOWN]: GameConst.DOWN,
            [Input.Keyboard.KeyCodes.S]: GameConst.DOWN
        }, keyCode, '');
    }

    createControllerKeys()
    {
        // @TODO - BETA - Controllers will be part of the configuration in the database.
        this.keyLeft = this.input.keyboard.addKey(Input.Keyboard.KeyCodes.LEFT);
        this.keyA = this.input.keyboard.addKey(Input.Keyboard.KeyCodes.A);
        this.keyRight = this.input.keyboard.addKey(Input.Keyboard.KeyCodes.RIGHT);
        this.keyD = this.input.keyboard.addKey(Input.Keyboard.KeyCodes.D);
        this.keyUp = this.input.keyboard.addKey(Input.Keyboard.KeyCodes.UP);
        this.keyW = this.input.keyboard.addKey(Input.Keyboard.KeyCodes.W);
        this.keyDown = this.input.keyboard.addKey(Input.Keyboard.KeyCodes.DOWN);
        this.keyS = this.input.keyboard.addKey(Input.Keyboard.KeyCodes.S);
        let keys = this.availableControllersKeyCodes();
        let inputElements = this.gameManager.gameDom.getElements('input');
        for(let inputElement of inputElements){
            this.addAndRemoveCapture(keys, inputElement);
        }
    }

    /**
     * @param {Array<number>} keys
     * @param {HTMLElement} inputElement
     */
    addAndRemoveCapture(keys, inputElement)
    {
        this.loopKeysAddListenerToElement(keys, inputElement, 'focusin', 'removeCapture');
        this.loopKeysAddListenerToElement(keys, inputElement, 'click', 'removeCapture');
        this.loopKeysAddListenerToElement(keys, inputElement, 'focusout', 'addCapture');
        this.loopKeysAddListenerToElement(keys, inputElement, 'blur', 'addCapture');
    }

    /**
     * @returns {Array<number>}
     */
    availableControllersKeyCodes()
    {
        return [
            Input.Keyboard.KeyCodes.LEFT,
            Input.Keyboard.KeyCodes.A,
            Input.Keyboard.KeyCodes.RIGHT,
            Input.Keyboard.KeyCodes.D,
            Input.Keyboard.KeyCodes.UP,
            Input.Keyboard.KeyCodes.W,
            Input.Keyboard.KeyCodes.DOWN,
            Input.Keyboard.KeyCodes.S
        ];
    }

    /**
     * @param {Phaser.Input.Pointer} pointer
     * @param {Array} currentlyOver
     * @returns {boolean}
     */
    executePointerDownAction(pointer, currentlyOver)
    {
        if(0 < currentlyOver.length){
            return false;
        }
        if(!this.gameManager.config.get('client/players/tapMovement/enabled')){
            return false;
        }
        if(this.gameManager.activeRoomEvents.roomData?.worldConfig?.applyGravity){
            return false;
        }
        let primaryMove = this.gameManager.config.get('client/ui/controls/primaryMove');
        let primaryTouch = this.gameManager.config.get('client/ui/controls/allowPrimaryTouch');
        if(
            (!pointer.wasTouch && !pointer.primaryDown && primaryMove)
            || (!pointer.wasTouch && pointer.primaryDown && !primaryMove)
            || (pointer.wasTouch && !primaryTouch)
        ){
            return false;
        }
        // @TODO - BETA - Temporal avoid double actions, if you target something you will not be moved to the
        //   pointer, in a future release this will be configurable, so you can walk to objects and they get
        //   activated, for example: click on and NPC, automatically walk close and automatically get a dialog
        //   opened.
        if(this.gameManager.gameDom.insideInput()){
            this.gameManager.gameDom.activeElement().blur();
        }
        if(!this.appendRowAndColumn(pointer)){
            return false;
        }
        this.player.moveToPointer(pointer);
        this.updatePointerObject(pointer);
        return true;
    }

    movePlayerByPressedButtons()
    {
        if(this.transition || this.gameManager.isChangingScene){
            return;
        }
        if(this.player.isDeath() || this.player.isDisabled()){
            if(!this.stopOnDeathOrDisabledSent){
                this.player.fullStop();
            }
            this.stopOnDeathOrDisabledSent = true;
            return;
        }
        this.stopOnDeathOrDisabledSent = false;
        // if player is writing there's no movement:
        if(this.gameManager.gameDom.insideInput()){
            return;
        }
        // @TODO - BETA - Controllers will be part of the configuration in the database.
        if(this.keyRight.isDown || this.keyD.isDown){
            this.player.right();
        }
        if(this.keyLeft.isDown || this.keyA.isDown){
            this.player.left();
        }
        if(this.keyDown.isDown || this.keyS.isDown){
            this.player.down();
        }
        if(this.keyUp.isDown || this.keyW.isDown){
            this.player.up();
        }
    }

    interpolatePositions()
    {
        if(!this.clientInterpolation){
            return;
        }
        this.processPlayersPositionInterpolation();
        this.processObjectsPositionInterpolation();
    }

    /**
     * @returns {boolean}
     */
    processPlayersPositionInterpolation()
    {
        let playerKeys = Object.keys(this.interpolatePlayersPosition);
        if(0 === playerKeys.length){
            return false;
        }
        if(!sc.get(this.player, 'players')){
            return false;
        }
        for(let i of playerKeys){
            let entityState = this.interpolatePlayersPosition[i];
            if(!entityState){
                continue;
            }
            let entity = this.player.players[i];
            if(!entity){
                continue;
            }
            let target = {x: entityState.x - this.player.leftOff, y: entityState.y - this.player.topOff};
            let isReached = !this.interpolationTime && this.isCurrentPosition(entity, target);
            let share = this.fetchInterpolationShare(entity, target, entityState.mov, this.interpolationTime);
            let newX = this.interpolateValue(entity.x, target.x, share, GameConst.INTERPOLATION.POSITION_DECIMALS);
            let newY = this.interpolateValue(entity.y, target.y, share, GameConst.INTERPOLATION.POSITION_DECIMALS);
            //Logger.debug('Player interpolation update.', newX, newY);
            this.player.processPlayerPositionAnimationUpdate(entity, entityState, i, newX, newY);
            if(isReached || 1 === share){
                delete this.interpolatePlayersPosition[i];
            }
        }
        return true;
    }

    /**
     * @returns {boolean}
     */
    processObjectsPositionInterpolation()
    {
        let objectsKeys = Object.keys(this.interpolateObjectsPositions);
        if(0 === objectsKeys.length){
            return false;
        }
        let objectsPlugin = this.gameManager.getFeature('objects');
        for(let i of objectsKeys){
            this.interpolateBulletPosition(i, objectsPlugin);
            this.interpolateObjectAnimationPosition(i, objectsPlugin);
        }
        return true;
    }

    /**
     * @param {string} i
     * @param {Object} objectsPlugin
     * @returns {boolean}
     */
    interpolateBulletPosition(i, objectsPlugin)
    {
        if(!this.isBullet(i)){
            return false;
        }
        let nextPosition = this.nextObjectPosition(i, sc.get(objectsPlugin.bullets, i));
        if(!nextPosition){
            return false;
        }
        objectsPlugin.updateBulletBodyPosition(i, {x: nextPosition.x, y: nextPosition.y});
        return true;
    }

    /**
     * @param {string} i
     * @param {Object} entity
     * @returns {Object|boolean}
     */
    nextObjectPosition(i, entity)
    {
        if(!entity){
            return false;
        }
        let entityState = this.interpolateObjectsPositions[i];
        if(!entityState){
            return false;
        }
        let interpolationTime = this.isBullet(i) ? 0 : this.interpolationTime;
        let isUpdatePending = interpolationTime
            && entity.interpolationTarget
            && entity.interpolationTarget.mov !== entityState.mov;
        if(this.isCurrentPosition(entity, entityState) && !isUpdatePending){
            delete this.interpolateObjectsPositions[i];
            return false;
        }
        let share = this.fetchInterpolationShare(entity, entityState, entityState.mov, interpolationTime);
        if(1 === share){
            delete this.interpolateObjectsPositions[i];
        }
        let positionDecimals = interpolationTime
            ? GameConst.INTERPOLATION.POSITION_DECIMALS
            : GameConst.INTERPOLATION.WHOLE_PIXEL_DECIMALS;
        return {
            x: this.interpolateValue(entity.x, entityState.x, share, positionDecimals),
            y: this.interpolateValue(entity.y, entityState.y, share, positionDecimals),
            mov: 1 !== share || entityState.mov,
            entityState
        };
    }

    /**
     * @param {Object} entity
     * @param {{x: number, y: number}} target
     * @param {boolean} isMoving
     * @param {number} interpolationTime
     * @returns {number}
     */
    fetchInterpolationShare(entity, target, isMoving, interpolationTime)
    {
        if(!interpolationTime){
            return isMoving ? this.interpolationSpeed : 1;
        }
        if(entity.interpolationTarget?.x !== target.x || entity.interpolationTarget?.y !== target.y){
            entity.interpolationTarget = {
                x: target.x,
                y: target.y,
                endTime: this.lastPositionsTime + interpolationTime,
                isReached: false
            };
        }
        let pendingTime = entity.interpolationTarget.endTime - this.interpolationFrameTime + this.interpolationFrameDelta;
        if(
            pendingTime > this.interpolationFrameDelta
            && Math.hypot(target.x - entity.x, target.y - entity.y) <= this.interpolationMaxDistance
        ){
            return this.interpolationFrameDelta / pendingTime;
        }
        entity.interpolationTarget.isReached = true;
        entity.interpolationTarget.mov = isMoving;
        return 1;
    }

    /**
     * @param {number} currentValue
     * @param {number} targetValue
     * @param {number} share
     * @param {number} precision
     * @returns {number}
     */
    interpolateValue(currentValue, targetValue, share, precision)
    {
        if(1 === share){
            return sc.roundToPrecision(targetValue, precision);
        }
        return sc.roundToPrecision(Linear(currentValue, targetValue, share), precision);
    }

    /**
     * @param {string} objectKey
     * @returns {boolean}
     */
    isBullet(objectKey)
    {
        return -1 !== objectKey.indexOf('bullet');
    }

    /**
     * @param {string} i
     * @param {Object} objectsPlugin
     * @returns {boolean}
     */
    interpolateObjectAnimationPosition(i, objectsPlugin)
    {
        let nextPosition = this.nextObjectPosition(i, this.objectsAnimations[i]);
        if(!nextPosition){
            return false;
        }
        objectsPlugin.animationFactory.updateObjectsAnimations(
            i,
            {
                x: nextPosition.x,
                y: nextPosition.y,
                inState: nextPosition.entityState.inState,
                mov: nextPosition.mov,
                dir: nextPosition.entityState.dir
            },
            this
        );
        return true;
    }

    /**
     * @param {Object} entity
     * @param {Object} entityState
     * @returns {boolean}
     */
    isCurrentPosition(entity, entityState)
    {
        if(!entity || !entityState){
            Logger.warning('None entity found to compare current entity position.');
            return false;
        }
        return Math.round(entity.x) === Math.round(entityState.x) && Math.round(entity.y) === Math.round(entityState.y);
    }

    async changeScene()
    {
        if(this.minimap){
            this.minimap.destroyMap();
        }
        this.eventsManager.emitSync('reldens.changeSceneDestroyPrevious', this);
        this.objectsAnimations = {};
        this.objectsAnimationsData = false;
        if(this.useTsAnimation){
            for(let tilesetAnimation of this.tilesetAnimations){
                tilesetAnimation.destroy();
            }
        }
    }

    /**
     * @return {boolean}
     */
    registerLayers()
    {
        if(0 === this.map.layers.length){
            return false;
        }
        let layerIndex = 0;
        // @TODO - BETA - Use single get(client/map).
        let depthBelowPlayer = this.configManager.get('client/map/layersDepth/belowPlayer');
        let depthForChangePoints = this.configManager.get('client/map/layersDepth/changePoints');
        for(let layer of this.map.layers){
            this.layers[layerIndex] = this.map.createLayer(layer.name, this.generatedTilesets);
            if(!this.layers[layerIndex]){
                Logger.critical('Map layer could not be created.', layer.name, this.key);
                continue;
            }
            if(-1 !== layer.name.indexOf('below-player')){
                this.layers[layerIndex].setDepth(depthBelowPlayer);
            }
            if(-1 !== layer.name.indexOf('over-player')){
                this.createTilesDepthLayers(this.layers[layerIndex]);
            }
            if(-1 !== layer.name.indexOf('change-points')){
                this.layers[layerIndex].setDepth(depthForChangePoints);
            }
            layerIndex++;
        }
        return true;
    }

    /**
     * @returns {Object}
     */
    mapOverPlayerEndRows()
    {
        let endRows = {};
        for(let i = this.map.width * this.map.height - 1; 0 <= i; i--){
            let column = i % this.map.width;
            let row = Math.floor(i / this.map.width);
            if(this.map.layers.some((layer, layerIndex) => {
                return -1 !== layer.name.indexOf('over-player') && this.map.hasTileAt(column, row, layerIndex);
            })){
                endRows[i] = sc.get(endRows, i + this.map.width, row + 1);
            }
        }
        return endRows;
    }

    /**
     * @param {number} x
     * @param {number} bodyBottom
     * @param {Phaser.GameObjects.Sprite} sprite
     * @returns {number}
     */
    fetchCharacterDepth(x, bodyBottom, sprite)
    {
        // @TODO - BETA - Fix the order of two overlapped characters, the one behind is drawn over the one in front when
        //   they are on different sides of the same "over-player" tiles.
        let bounds = sprite.getBounds();
        let firstColumn = Math.max(0, Math.floor(bounds.left / this.map.tileWidth));
        let columns = Math.min(this.map.width, Math.ceil(bounds.right / this.map.tileWidth)) - firstColumn;
        let firstRow = Math.max(0, Math.floor(bounds.top / this.map.tileHeight));
        let bodyRow = Math.floor((bodyBottom - 1) / this.map.tileHeight);
        let bodyColumn = Math.floor(x / this.map.tileWidth);
        let bodyEndRow = sc.get(this.overPlayerEndRows, bodyRow * this.map.width + bodyColumn, false);
        let bodyOrder = bodyBottom / this.map.heightInPixels;
        let depth = bodyBottom;
        for(let i = 0; i < columns * (bodyRow + 1 - firstRow); i++){
            let rowStart = (firstRow + Math.floor(i / columns)) * this.map.width;
            let endRow = sc.get(this.overPlayerEndRows, rowStart + firstColumn + i % columns, false);
            let ownEndRow = sc.get(this.overPlayerEndRows, rowStart + bodyColumn, false);
            if(!endRow || !ownEndRow || (bodyEndRow && bodyEndRow !== ownEndRow)){
                continue;
            }
            let endDepth = endRow * this.map.tileHeight + bodyOrder;
            depth = bodyEndRow ? Math.min(depth, endDepth - 1) : Math.max(depth, endDepth + 2);
        }
        return depth;
    }

    /**
     * @param {TilemapLayer} mapLayer
     */
    createTilesDepthLayers(mapLayer)
    {
        mapLayer.setVisible(false);
        let tilesByDepth = {};
        for(let tile of mapLayer.getTilesWithin(0, 0, this.map.width, this.map.height, {isNotEmpty: true})){
            let depth = this.overPlayerEndRows[tile.y * this.map.width + tile.x] * this.map.tileHeight + 1;
            tilesByDepth[depth] = sc.get(tilesByDepth, depth, []);
            tilesByDepth[depth].push(tile);
        }
        for(let depth of Object.keys(tilesByDepth)){
            let depthLayer = new TilemapLayer(
                this,
                this.map,
                mapLayer.layerIndex,
                this.generatedTilesets,
                mapLayer.x,
                mapLayer.y
            );
            depthLayer.cullCallback = (layerData, camera) => {
                let cameraTiles = CullBounds(layerData, camera);
                return tilesByDepth[depth].filter(
                    tile => cameraTiles.left <= tile.x && tile.x < cameraTiles.right
                        && cameraTiles.top <= tile.y && tile.y < cameraTiles.bottom
                );
            };
            this.add.existing(depthLayer).setDepth(Number(depth));
        }
    }

    /**
     * @param {Phaser.Input.Pointer} pointer
     * @returns {Object|boolean}
     */
    appendRowAndColumn(pointer)
    {
        let worldToTileXY = this.map.worldToTileXY(pointer.worldX, pointer.worldY);
        let playerToTileXY = this.map.worldToTileXY(this.player.state.x, this.player.state.y);
        if(!worldToTileXY || !playerToTileXY){
            Logger.error('Move to pointer error.');
            return false;
        }
        pointer.worldColumn = worldToTileXY.x;
        pointer.worldRow = worldToTileXY.y;
        pointer.playerOriginCol = playerToTileXY.x;
        pointer.playerOriginRow = playerToTileXY.y;
        return pointer;
    }

    /**
     * @param {number} x
     * @param {number} y
     * @param {string} message
     * @param {string} color
     * @param {string} font
     * @param {number} [fontSize]
     * @param {number} [duration]
     * @param {number} [top]
     * @param {string} [stroke]
     * @param {number} [strokeThickness]
     * @param {string} [shadowColor]
     */
    createFloatingText(
        x,
        y,
        message,
        color,
        font,
        fontSize = 14,
        duration = 600,
        top = 50,
        stroke = '#000000',
        strokeThickness = 4,
        shadowColor = 'rgba(0,0,0,0.7)'
    ){
        let damageSprite = this.add.text(x, y, message, {fontFamily: font, fontSize: fontSize+'px'});
        damageSprite.style.setColor(color);
        damageSprite.style.setAlign('center');
        damageSprite.style.setStroke(stroke, strokeThickness);
        damageSprite.style.setShadow(5, 5, shadowColor, 5);
        damageSprite.setDepth(200000);
        this.add.tween({
            targets: damageSprite, duration, ease: 'Exponential.In', y: y - top,
            onComplete: () => {
                damageSprite.destroy();
            }
        });
    }

    /**
     * @param {Phaser.Input.Pointer} pointer
     */
    updatePointerObject(pointer)
    {
        if(!this.configManager.get('client/ui/pointer/show')){
            return;
        }
        if(this.arrowSprite){
            this.arrowSprite.destroy();
        }
        let topOffSet = this.configManager.get('client/ui/pointer/topOffSet', 16);
        this.arrowSprite = this.physics.add.sprite(pointer.worldX, pointer.worldY - topOffSet, GameConst.ARROW_DOWN);
        this.arrowSprite.setDepth(500000);
        this.arrowSprite.anims.play(GameConst.ARROW_DOWN, true).on('animationcomplete', () => {
            this.arrowSprite.destroy();
        });
    }

    /**
     * @param {string} key
     * @returns {Object|false}
     */
    getAnimationByKey(key)
    {
        if(!this.anims || !this.anims?.anims || !this.anims?.anims?.entries){
            Logger.error('Animations not loaded.', this.anims);
            return false;
        }
        return sc.get(this.anims.anims.entries, key, false);
    }

    /**
     * @param {string} objKey
     * @param {Object} extraData
     * @param {Object} currentPlayer
     * @returns {Object|false}
     */
    getObjectFromExtraData(objKey, extraData, currentPlayer)
    {
        // @TODO - BETA - Replace with constants.
        // objKey = t > target
        // objKey = o > owner
        let returnObj = false;
        let dataTargetType = objKey+'T'; // tT - oT === DATA_TARGET_TYPE - DATA_OWNER_TYPE
        let dataTargetKey = objKey+'K'; // tK - oK === DATA_TARGET_KEY - DATA_OWNER_KEY
        let isTargetPlayer = extraData[dataTargetType] === ActionsConst.DATA_TYPE_VALUE_PLAYER;
        if(!isTargetPlayer && sc.hasOwn(this.objectsAnimations, extraData[dataTargetKey])){
            returnObj = this.objectsAnimations[extraData[dataTargetKey]];
        }
        if(isTargetPlayer && sc.hasOwn(currentPlayer.players, extraData[dataTargetKey])){
            returnObj = currentPlayer.players[extraData[dataTargetKey]];
        }
        return returnObj;
    }

    /**
     * @param {Array<number>} keys
     * @param {HTMLElement} element
     * @param {string} eventName
     * @param {string} action
     */
    loopKeysAddListenerToElement(keys, element, eventName, action)
    {
        element.addEventListener(eventName, () => {
            for(let keyCode of keys){
                this.input.keyboard[action](keyCode);
            }
        });
    }

}

module.exports.SceneDynamic = SceneDynamic;
