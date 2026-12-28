/**
 *
 * Reldens - Joystick
 *
 * Client-side virtual joystick controller for touch and mouse-based player movement. Creates an on-screen
 * joystick UI with draggable thumb control, handles touch/mouse events, calculates a movement direction based
 * on thumb position, and sends directional commands to the player. Supports 8-directional movement with
 * a configurable threshold and positioning. A thumb that leaves a direction (like from right straight to up) stops the
 * player before the new directions are sent, so the left direction never keeps moving the player. The joystick follows
 * only the finger that touched its thumb: the other fingers (a tap on a skill, a menu button or the thumb itself while
 * that finger is still down) never move or stop it, and its own finger stops the player when it ends or the browser
 * cancels it.
 *
 */

const { GameConst } = require('../constants');
const { Logger, sc } = require('@reldens/utils');

/**
 * @typedef {import('./game-manager').GameManager} GameManager
 * @typedef {import('./game-dom').GameDom} GameDom
 * @typedef {import('./scene-preloader').ScenePreloader} ScenePreloader
 * @typedef {object} JoystickProps
 * @property {ScenePreloader} [scenePreloader]
 * @property {boolean} [useJoystickOnLowResolutions]
 */
class Joystick
{

    /** @param {JoystickProps} props */
    constructor(props)
    {
        /** @type {GameManager|undefined} */
        this.gameManager = props?.scenePreloader?.gameManager;
        /** @type {ScenePreloader|undefined} */
        this.scenePreloader = props?.scenePreloader;
        /** @type {GameDom|undefined} */
        this.gameDom = this.gameManager?.gameDom;
        /** @type {boolean} */
        this.isDragging = false;
        /** @type {number|boolean} */
        this.touchId = false;
        /** @type {number|boolean} */
        this.centerX = false;
        /** @type {number|boolean} */
        this.centerY = false;
        /** @type {number} */
        this.threshold = this.gameManager.config.getWithoutLogs('client/ui/controls/joystickThreshold', 20);
        /** @type {number} */
        this.joystickLeft = this.gameManager.config.getWithoutLogs('client/ui/controls/joystickLeft', 25);
        /** @type {number} */
        this.joystickTop = this.gameManager.config.getWithoutLogs('client/ui/controls/joystickTop', 25);
        /** @type {string} */
        this.positionSufix = 'px';
        /** @type {boolean} */
        this.useJoystickOnLowResolutions = sc.get(props, 'useJoystickOnLowResolutions', false);
        /** @type {Array<string>} */
        this.currentDirections = [];
    }

    /**
     * @returns {boolean}
     */
    registerJoystickController()
    {
        if(!this.gameManager){
            Logger.error('GameManager undefined on Joystick.');
            return false;
        }
        this.joystick = this.gameDom.getElement('#joystick');
        if(!this.joystick){
            Logger.error('Joystick element not found.');
            return false;
        }
        this.joystickThumb = this.gameDom.getElement('#joystick-thumb');
        this.joystickThumb.addEventListener('mousedown', (event) => {
            this.applyMovement(event.clientX, event.clientY);
        });
        this.joystickThumb.addEventListener('touchstart', (event) => {
            event.preventDefault();
            if(this.fetchJoystickTouch(event.touches)){
                return false;
            }
            if(!event.changedTouches || 0 === event.changedTouches.length){
                Logger.debug('None event touches.', event);
                return false;
            }
            let touch = event.changedTouches[0];
            this.touchId = touch.identifier;
            this.applyMovement(touch.clientX, touch.clientY);
        });
        this.gameDom.getDocument().addEventListener('mousemove', this.handleMouseMove.bind(this));
        this.gameDom.getDocument().addEventListener('mouseup', this.handleStop.bind(this));
        this.gameDom.getDocument().addEventListener('touchmove', this.handleTouchMove.bind(this));
        this.gameDom.getDocument().addEventListener('touchend', this.handleTouchStop.bind(this));
        this.gameDom.getDocument().addEventListener('touchcancel', this.handleTouchStop.bind(this));
    }

    /**
     * @param {TouchList} touches
     * @returns {Touch|undefined}
     */
    fetchJoystickTouch(touches)
    {
        return Array.from(touches || []).find((touch) => this.touchId === touch.identifier);
    }

    /**
     * @param {TouchEvent} event
     * @returns {boolean}
     */
    handleTouchStop(event)
    {
        if(!this.fetchJoystickTouch(event.changedTouches)){
            return false;
        }
        this.handleStop();
        return true;
    }

    /**
     * @param {number} value
     * @returns {string}
     */
    position(value)
    {
        return value+this.positionSufix;
    }

    /**
     * @param {number} clientX
     * @param {number} clientY
     */
    applyMovement(clientX, clientY)
    {
        this.isDragging = true;
        let rect = this.joystick.getBoundingClientRect();
        this.centerX = rect.width / 2;
        this.centerY = rect.height / 2;
        this.updateThumbPosition(clientX - rect.left, clientY - rect.top);
    }

    handleStop()
    {
        this.isDragging = false;
        this.touchId = false;
        this.currentDirections = [];
        this.joystickThumb.style.left = this.position(this.joystickLeft);
        this.joystickThumb.style.top = this.position(this.joystickTop);
        this.gameManager.getCurrentPlayer().stop();
    }

    /**
     * @param {Array<string>} directions
     */
    applyDirections(directions)
    {
        let player = this.gameManager.getCurrentPlayer();
        if(this.currentDirections.some((direction) => -1 === directions.indexOf(direction))){
            player.stop();
        }
        this.currentDirections = directions;
        for(let dir of directions){
            try {
                player[dir]();
            } catch (error) {
                Logger.debug('Unknown direction on PlayerEngine.', dir, error.message);
            }
        }
    }

    /**
     * @param {number} x
     * @param {number} y
     * @returns {string}
     */
    updateDirection(x, y)
    {
        let dx = x - this.centerX;
        let dy = y - this.centerY;
        let direction = GameConst.STOP;
        if(Math.abs(dx) > Math.abs(dy)){
            if(Math.abs(dx) > this.threshold){
                direction = dx > 0
                    ? (Math.abs(dy) > this.threshold ? (dy > 0 ? 'right-down' : 'right-up') : 'right')
                    : (Math.abs(dy) > this.threshold ? (dy > 0 ? 'left-down' : 'left-up') : 'left');
                this.applyDirections(direction.split('-'));
                return direction;
            }
        }
        if(Math.abs(dy) > this.threshold){
            direction = dy > 0
                ? (Math.abs(dx) > this.threshold ? (dx > 0 ? 'down-right' : 'down-left') : 'down')
                : (Math.abs(dx) > this.threshold ? (dx > 0 ? 'up-right' : 'up-left') : 'up');
            this.applyDirections(direction.split('-'));
            return direction;
        }
        this.currentDirections = [];
        this.gameManager.getCurrentPlayer().stop();
        return direction;
    }

    /**
     * @param {number} x
     * @param {number} y
     */
    updateThumbPosition(x, y)
    {
        let dx = x - this.centerX;
        let dy = y - this.centerY;
        let distance = Math.sqrt(dx * dx + dy * dy);
        let maxDistance = Math.min(this.centerX, this.centerY);
        if(distance > maxDistance){
            let angle = Math.atan2(dy, dx);
            let joystickLeft = Math.cos(angle) * maxDistance + this.centerX - this.joystickThumb.offsetWidth / 2;
            this.joystickThumb.style.left = this.position(joystickLeft);
            let joystickTop = Math.sin(angle) * maxDistance + this.centerY - this.joystickThumb.offsetHeight / 2;
            this.joystickThumb.style.top = this.position(joystickTop);
            return;
        }
        let joystickLeft = x - this.joystickThumb.offsetWidth / 2;
        this.joystickThumb.style.left = this.position(joystickLeft);
        let joystickTop = y - this.joystickThumb.offsetHeight / 2;
        this.joystickThumb.style.top = this.position(joystickTop);
    }

    /**
     * @param {MouseEvent} event
     */
    handleMouseMove(event)
    {
        if(!this.isDragging){
            return;
        }
        let rect = this.joystick.getBoundingClientRect();
        let x = event.clientX - rect.left;
        let y = event.clientY - rect.top;
        this.updateThumbPosition(x, y);
        this.updateDirection(x, y);
    }

    /**
     * @param {TouchEvent} event
     * @returns {boolean}
     */
    handleTouchMove(event)
    {
        if(!this.isDragging){
            return;
        }
        let touch = this.fetchJoystickTouch(event.changedTouches);
        if(!touch){
            return false;
        }
        let rect = this.joystick.getBoundingClientRect();
        let x = touch.clientX - rect.left;
        let y = touch.clientY - rect.top;
        this.updateThumbPosition(x, y);
        this.updateDirection(x, y);
    }

}

module.exports.Joystick = Joystick;
