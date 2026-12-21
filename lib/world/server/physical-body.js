/**
 *
 * Reldens - PhysicalBody
 *
 * Extends P2 physics Body with game-specific movement, pathfinding, collision management, and state synchronization.
 * A path body that makes no progress (blocked by a body out of the path grid, like an NPC or an object) finds its path
 * again around that step, and a body off the step line toward a blocked tile walks to the line center first. On a top
 * down world with stopOnWallSurface a player walking by keys stops on the surface of the walls (WallsStepLimiter), and
 * its state position is rounded away from the wall, so a surface in the middle of a pixel never leaves it inside. The
 * walkingAxes are the axes the body moves on by its own movement, until it stops on them, and not by another body push.
 * While the body moves on an axis its state position has worldPositionPrecision decimals (the whole pixels make the
 * speed seen by the clients change with every step), and it is always a whole pixel when the body is stopped.
 *
 */

const { Body, vec2 } = require('p2');
const { WallsStepLimiter } = require('./walls-step-limiter');
const { WorldPositionCalculator } = require('../world-position-calculator');
const { WorldConst } = require('../constants');
const { GameConst } = require('../../game/constants');
const { Logger, sc } = require('@reldens/utils');

class PhysicalBody extends Body
{
    // @TODO - BETA - Using defined properties seems to be better for catching up the types.
    currentCol = false;
    currentRow = false;

    /**
     * @param {Object} options
     */
    constructor(options)
    {
        super(options);
        /** @type {Object|null} */
        this.bodyState = null;
        /** @type {boolean} */
        this.animationBasedOnPress = options.animationBasedOnPress;
        /** @type {boolean} */
        this.diagonalHorizontal = options.diagonalHorizontal;
        /** @type {Array<Array<number>>|boolean} */
        this.autoMoving = false;
        /** @type {Object|false} */
        this.autoMovingGrid = false;
        /** @type {number|false} */
        this.movementAreaTiles = false;
        /** @type {Object|boolean} */
        this.pathFinder = false;
        /** @type {boolean} */
        this.isChangingScene = false;
        /** @type {number|boolean} */
        this.originalCol = false;
        /** @type {number|boolean} */
        this.originalRow = false;
        /** @type {number} */
        this.jumpSpeed = sc.get(options, 'jumpSpeed', 540);
        /** @type {number} */
        this.jumpTimeMs = sc.get(options, 'jumpTimeMs', 180);
        /** @type {number} */
        this.movementSpeed = sc.get(options, 'movementSpeed', 180);
        /** @type {number} */
        this.speedThreshold = sc.get(options, 'speedThreshold', 0.1);
        /** @type {boolean} */
        this.applySpeedThresholdOnBullets = sc.get(options, 'applySpeedThresholdOnBullets', true);
        /** @type {number} */
        this.worldPositionPrecision = sc.get(options, 'worldPositionPrecision', 0);
        /** @type {number} */
        this.worldSpeedPrecision = sc.get(options, 'worldSpeedPrecision', 0);
        /** @type {number} */
        this.autoMovingResetMaxRetries = sc.get(options, 'autoMovingResetMaxRetries', 5);
        /** @type {number} */
        this.autoMovingResetRetries = 0;
        /** @type {number} */
        this.moveToOriginalPointWithDelay = sc.get(options, 'moveToOriginalPointWithDelay', 100);
        /** @type {number|boolean} */
        this.moveToOriginalPointTimer = false;
        /** @type {Object} */
        this.originalSpeed = {x: 0, y: 0};
        /** @type {number} */
        this.speedToNextMaxRetries = sc.get(options, 'speedToNextMaxRetries', 3);
        /** @type {Object} */
        this.speedToNextRetryCounter = {col: 0, row: 0, retries: 0};
        /** @type {number} */
        this.speedToNextMinimumProgress = sc.get(options, 'speedToNextMinimumProgress', 0.5);
        /** @type {number|boolean} */
        this.lastSetCollisionGroup = false;
        /** @type {Array<number>} */
        this.blockBodyStates = sc.get(options, 'blockBodyStates', [GameConst.STATUS.DISABLED, GameConst.STATUS.DEATH]);
        /** @type {Array<number>} */
        this.wallsContact = [0, 0];
        /** @type {Array<boolean>} */
        this.walkingAxes = [false, false];
    }

    /**
     * @param {number} dt
     * @returns {void}
     */
    integrate(dt)
    {
        if(-1 !== this.blockBodyStates.indexOf(this.bodyState?.inState)){
            // Logger.debug('Body blocked by state.', {key: this.bodyState?.key, state: this.bodyState?.inState});
            return;
        }
        let minv = this.invMass,
            f = this.force,
            pos = this.position,
            velocity = this.velocity;
        // save old position
        vec2.copy(this.previousPosition, this.position);
        this.previousAngle = this.angle;
        // velocity update
        if(!this.fixedRotation){
            this.angularVelocity += this.angularForce * this.invInertia * dt;
        }
        let integrateFhMinv = vec2.create();
        vec2.scale(integrateFhMinv, f, dt * minv);
        vec2.multiply(integrateFhMinv, this.massMultiplier, integrateFhMinv);
        vec2.add(velocity, integrateFhMinv, velocity);
        // CCD
        if(!this.integrateToTimeOfImpact(dt)){
            let integrateVelodt = vec2.create();
            // regular position update
            vec2.scale(integrateVelodt, velocity, dt);
            if(this.playerId && this.world?.stopOnWallSurface && !this.world.applyGravity){
                WallsStepLimiter.limitStep(this, integrateVelodt);
            }
            vec2.add(pos, pos, integrateVelodt);
            if(!this.fixedRotation){
                this.angle += this.angularVelocity * dt;
            }
        }
        this.speedToNext(dt);
        this.aabbNeedsUpdate = true;
        this.velocity[0] = Math.abs(this.velocity[0]) < 0.0001 ? 0 : sc.roundToPrecision(this.velocity[0], 4);
        this.velocity[1] = Math.abs(this.velocity[1]) < 0.0001 ? 0 : sc.roundToPrecision(this.velocity[1], 4);
        if(Math.abs(this.velocity[0]) < 1e-3){
            this.stopX();
        }
        if(Math.abs(this.velocity[1]) < 1e-3){
            this.stopY();
        }
        this.updateBodyState();
    }

    /**
     * @param {number} [dt]
     * @returns {void}
     */
    speedToNext(dt)
    {
        if(!this.autoMoving || 0 === this.autoMoving.length){
            // Logger.debug('Body "'+this.bodyLogKey()+'" is not autoMoving.');
            this.setShapesCollisionGroup(this.originalCollisionGroup);
            return;
        }
        if(!this.autoMoving[0]){
            Logger.error('Missing autoMoving first index.');
            this.setShapesCollisionGroup(this.originalCollisionGroup);
            return;
        }
        let autoMovingCurrentCol = this.autoMoving[0][0];
        let autoMovingCurrentRow = this.autoMoving[0][1];
        if(
            0 !== this.speedToNextRetryCounter.col && this.speedToNextRetryCounter.col === autoMovingCurrentCol
            && 0!== this.speedToNextRetryCounter.row && this.speedToNextRetryCounter.row === autoMovingCurrentRow
            && (0 !== this.velocity[0] || 0 !== this.velocity[1])
            && this.speedToNextMinimumProgress > vec2.distance(this.position, this.previousPosition)
        ){
            this.speedToNextRetryCounter.retries++;
        }
        if(this.speedToNextMaxRetries === this.speedToNextRetryCounter.retries){
            /*
            Logger.debug(
                'Body "'+this.bodyLogKey()+'" speed to next max retries reached: '
                +this.speedToNextRetryCounter.retries+' / '+this.speedToNextMaxRetries
            );
            */
            this.speedToNextRetryCounter.col = 0;
            this.speedToNextRetryCounter.row = 0;
            let fromPoint = this.autoMoving.shift();
            let toPoint = this.autoMoving.pop();
            this.stopFull(true);
            this.alignToTile();
            this.updateCurrentPoints();
            let pathFinder = this.getPathFinder();
            this.autoMoving = pathFinder && sc.isArray(toPoint)
                ? pathFinder.findPathAround(
                    [this.currentCol, this.currentRow],
                    toPoint,
                    fromPoint,
                    this.autoMovingGrid || pathFinder.grid
                )
                : false;
            this.speedToNextRetryCounter.retries = 0;
            return;
        }
        this.speedToNextRetryCounter.col = autoMovingCurrentCol;
        this.speedToNextRetryCounter.row = autoMovingCurrentRow;
        /*
        Logger.debug(
            'Body "'+this.bodyLogKey()+'" speed to next point from > to: '
            +this.currentCol+' / '+this.currentRow+' > '+autoMovingCurrentCol+' / '+ autoMovingCurrentRow
            +' - Counters col / row: '+this.speedToNextRetryCounter.col+' / '+this.speedToNextRetryCounter.row
            +' - Retry: '+this.speedToNextRetryCounter.retries+' / '+this.speedToNextMaxRetries
        );
        */
        if(this.currentCol === autoMovingCurrentCol && this.currentRow === autoMovingCurrentRow){
            // if the point was reach then remove it to process the next one:
            this.autoMoving.shift();
            this.speedToNextRetryCounter.retries = 0;
            if(0 === this.autoMoving.length){
                // if there are no more points to process then stop the body and reset the path:
                this.stopAutoMoving();
            }
            return;
        }
        if(this.isCenteringOnStepLine(autoMovingCurrentCol, autoMovingCurrentRow, dt)){
            this.updateCurrentPoints();
            return;
        }
        if(this.currentCol === autoMovingCurrentCol && 0 !== this.velocity[0]){
            this.stopX();
            // Logger.debug('Body "'+this.bodyLogKey()+'" speed to next stop X.');
            this.alignToTile();
        }
        if(this.currentCol > autoMovingCurrentCol){
            this.initMove(GameConst.LEFT, true);
        }
        if(this.currentCol < autoMovingCurrentCol){
            this.initMove(GameConst.RIGHT, true);
        }
        if(this.currentRow === autoMovingCurrentRow && 0 !== this.velocity[1]){
            this.stopY();
            // Logger.debug('Body "'+this.bodyLogKey()+'" speed to next stop Y.');
            this.alignToTile();
        }
        if(this.currentRow > autoMovingCurrentRow){
            this.initMove(GameConst.UP, true);
        }
        if(this.currentRow < autoMovingCurrentRow){
            this.initMove(GameConst.DOWN, true);
        }
        this.updateCurrentPoints();
    }

    /**
     * @param {number} stepCol
     * @param {number} stepRow
     * @param {number} [dt]
     * @returns {boolean}
     */
    isCenteringOnStepLine(stepCol, stepRow, dt)
    {
        if(this.world?.applyGravity || !this.worldTileWidth || !this.worldTileHeight){
            return false;
        }
        let isRowStep = this.currentRow === stepRow && this.currentCol !== stepCol;
        let isColumnStep = this.currentCol === stepCol && this.currentRow !== stepRow;
        if(!isRowStep && !isColumnStep){
            return false;
        }
        let stepCenter = WorldPositionCalculator.forNode(
            {x: stepCol, y: stepRow},
            this.worldTileWidth,
            this.worldTileHeight
        );
        let axis = isRowStep ? WorldConst.AXIS.Y : WorldConst.AXIS.X;
        let center = isRowStep ? stepCenter.y : stepCenter.x;
        return this.isOffsetTowardBlockedTile(axis, center, stepCol, stepRow) && this.moveAxisToCenter(axis, center, dt);
    }

    /**
     * @param {number} axis
     * @param {number} center
     * @param {number} stepCol
     * @param {number} stepRow
     * @returns {boolean}
     */
    isOffsetTowardBlockedTile(axis, center, stepCol, stepRow)
    {
        let offset = this.position[axis] - center;
        if(0 === offset){
            return false;
        }
        let grid = this.autoMovingGrid || this.getPathFinder()?.grid;
        if(!grid){
            return true;
        }
        return WorldConst.AXIS.X === axis
            ? !grid.isWalkableAt(stepCol + Math.sign(offset), stepRow)
            : !grid.isWalkableAt(stepCol, stepRow + Math.sign(offset));
    }

    /**
     * @param {number} axis
     * @param {number} center
     * @param {number} [dt]
     * @returns {boolean}
     */
    moveAxisToCenter(axis, center, dt)
    {
        let distance = center - this.position[axis];
        let stepSeconds = dt || this.world?.timeStep;
        if(!stepSeconds || Math.abs(distance) <= this.movementSpeed * stepSeconds){
            this.position[axis] = center;
            if(WorldConst.AXIS.X === axis){
                this.stopX();
                return false;
            }
            this.stopY();
            return false;
        }
        if(WorldConst.AXIS.X === axis){
            this.stopY();
            this.initMove(0 < distance ? GameConst.RIGHT : GameConst.LEFT, true);
            return true;
        }
        this.stopX();
        this.initMove(0 < distance ? GameConst.DOWN : GameConst.UP, true);
        return true;
    }

    stopAutoMoving()
    {
        this.stopFull();
        this.resetAuto();
        this.alignToTile();
        this.setShapesCollisionGroup(this.originalCollisionGroup);
        // Logger.debug('Body "' + this.bodyLogKey() + '" speed to next ended.');
    }

    alignToTile()
    {
        if(!this.currentCol || !this.currentRow){
            this.updateCurrentPoints();
        }
        let targetX = this.currentCol * this.worldTileWidth;
        let targetY = this.currentRow * this.worldTileHeight;
        let tolerance = 0.01;
        let distX = targetX - this.position[0];
        let distY = targetY - this.position[1];
        if(Math.abs(distX) <= tolerance && Math.abs(distY) <= tolerance){
            // Logger.debug('Aligning to tile col / row: '+this.currentCol+' / '+this.currentRow, {targetX, targetY});
            this.position[0] = targetX;
            this.position[1] = targetY;
        }
    }

    updateBodyState()
    {
        if(!sc.hasOwn(this.bodyState, 'x') || !sc.hasOwn(this.bodyState, 'y')){
            return;
        }
        // only update the body if it moves:
        if(this.isNotMoving()){
            // @NOTE: careful this will overload the logs.
            // Logger.debug('Body "'+this.bodyLogKey()+'" is not moving.');
            this.bodyState.mov = false;
            return;
        }
        let positionX = this.fetchStatePosition(WorldConst.AXIS.X);
        let positionY = this.fetchStatePosition(WorldConst.AXIS.Y);
        if(!positionX || !positionY){
            return;
        }
        // update position:
        if(this.bodyState.x !== positionX){
            // Logger.debug('Update body "'+this.bodyLogKey()+'" state X: '+this.bodyState.x +' / '+ positionX);
            this.bodyState.x = sc.roundToPrecision(positionX, this.worldPositionPrecision);
        }
        if(this.bodyState.y !== positionY){
            // Logger.debug('Update body "'+this.bodyLogKey()+'" state Y: '+this.bodyState.y +' / '+ positionY);
            this.bodyState.y = sc.roundToPrecision(positionY, this.worldPositionPrecision);
        }
        // start or stop animation:
        let speedX = sc.roundToPrecision(this.velocity[0], this.worldSpeedPrecision);
        let speedY = sc.roundToPrecision(this.velocity[1], this.worldSpeedPrecision);
        // Logger.debug('Body "'+this.bodyLogKey()+'" speed X / Y: '+speedX+' / '+speedY);
        this.bodyState.mov = 0 !== speedX || 0 !== speedY;
        // @NOTE: with the key word "bullet" we will refer to bodies that will be created, moved, and  destroyed on
        // hit or that reach the world boundaries.
        this.removeInvalidStateBulletBody();
    }

    /**
     * @returns {string}
     */
    bodyLogKey()
    {
        if(this.playerId){
            return 'PJ-'+this.playerId;
        }
        return this.bodyState?.key;
    }

    removeInvalidStateBulletBody()
    {
        if(!this.isBullet){
            return;
        }
        if(this.isOutOfWorldBounds() || this.hasInvalidSpeed()){
            this.world.removeBodies.push(this);
            if(this.bodyStateId){
                this.world.removeBulletsStateIds.push(this.bodyStateId);
            }
        }
    }

    /**
     * @returns {boolean}
     */
    hasInvalidSpeed()
    {
        if(!this.applySpeedThresholdOnBullets && this.isBullet){
            return false;
        }
        let bodySpeedX = this.isBullet ? Math.abs(this.originalSpeed.x) : this.movementSpeed;
        let bodySpeedY = this.isBullet ? Math.abs(this.originalSpeed.y) : this.movementSpeed;
        let minimumSpeedX = bodySpeedX * this.speedThreshold;
        let minimumSpeedY = bodySpeedY * this.speedThreshold;
        let speedX = Math.abs(this.velocity[0]);
        if(0 < speedX && speedX < minimumSpeedX){
            Logger.debug('Invalid speed, stopping X:', {speedX, minimumSpeedX});
            this.stopX(true);
        }
        let speedY = Math.abs(this.velocity[1]);
        if(0 < speedY && speedY < minimumSpeedY){
            Logger.debug('Invalid speed, stopping Y.', {speedY, minimumSpeedY});
            this.stopY(true);
        }
        return 0 === this.velocity[0] && 0 === this.velocity[1];
    }

    /**
     * @returns {boolean}
     */
    isOutOfWorldBounds()
    {
        return 0 > this.position[0]
            || this.position[0] > (this.worldWidth * this.worldTileWidth)
            || 0 > this.position[1]
            || this.position[1] > (this.worldHeight * this.worldTileHeight);
    }

    /**
     * @returns {boolean}
     */
    isNotMoving()
    {
        // @TODO - BETA - Refactor to replace the threshold and accurately consider the normalized speed.
        let minimumSpeed = this.movementSpeed * this.speedThreshold;
        let velocityX = sc.roundToPrecision(this.velocity[0]);
        let velocityY = sc.roundToPrecision(this.velocity[1]);
        if(this.velocity[0] !== 0 && Math.abs(velocityX) < minimumSpeed){
            this.position[0] = sc.roundToPrecision(this.position[0] + (0 < velocityX ? 1 : -1));
            this.stopX(true);
        }
        if(this.velocity[1] !== 0 && Math.abs(velocityY) < minimumSpeed && !this.world.applyGravity){
            this.position[1] = this.position[1] + (0 < velocityY ? 1 : -1);
            this.stopY(true);
        }
        return this.bodyState.x === this.fetchStatePosition(WorldConst.AXIS.X)
            && this.bodyState.y === this.fetchStatePosition(WorldConst.AXIS.Y)
            && 0 === velocityX
            && 0 === velocityY;
    }

    /**
     * @param {number} axis
     * @returns {number}
     */
    fetchStatePosition(axis)
    {
        if(0 === this.wallsContact[axis]){
            return sc.roundToPrecision(this.position[axis], 0 === this.velocity[axis] ? 0 : this.worldPositionPrecision);
        }
        return 0 < this.wallsContact[axis] ? Math.floor(this.position[axis]) : Math.ceil(this.position[axis]);
    }

    resetAuto()
    {
        this.autoMoving = false;
        this.autoMovingGrid = false;
    }

    /**
     * @param {string} direction
     * @param {boolean} [isAuto]
     * @returns {void|boolean}
     */
    initMove(direction, isAuto = false)
    {
        if(!isAuto){
            // if user moves the player then reset the auto move.
            this.resetAuto();
        }
        if(!this.world || this.isBlocked){
            return;
        }
        let isHorizontal = GameConst.LEFT === direction || GameConst.RIGHT === direction;
        this.walkingAxes[isHorizontal ? WorldConst.AXIS.X : WorldConst.AXIS.Y] = true;
        if(this.world.allowSimultaneous){
            this.simultaneousKeyPressMovement(direction);
            return;
        }
        return this.singleKeyPressMovement(direction);
    }

    /**
     * @param {string} direction
     * @returns {void}
     */
    singleKeyPressMovement(direction)
    {
        // if body is moving then avoid multiple key press at the same time:
        if(direction === GameConst.RIGHT && 0 === this.velocity[1]){
            this.velocity[0] = this.movementSpeed;
        }
        if(direction === GameConst.LEFT && 0 === this.velocity[1]){
            this.velocity[0] = -this.movementSpeed;
        }
        if(direction === GameConst.UP && 0 === this.velocity[0]){
            this.moveUp(this.movementSpeed);
        }
        if(direction === GameConst.DOWN && 0 === this.velocity[0] && !this.world.applyGravity){
            this.velocity[1] = this.movementSpeed;
        }
    }

    /**
     * @param {string} direction
     * @returns {void}
     */
    simultaneousKeyPressMovement(direction)
    {
        if(!this.world.applyGravity){
            this.simultaneousMovementDiagonalSpeedFix(direction, this.movementSpeed);
            return;
        }
        if(direction === GameConst.RIGHT){
            this.validateAndSetDirection(direction, this.diagonalHorizontal, this.velocity[1]);
            this.velocity[0] = this.movementSpeed;
        }
        if(direction === GameConst.LEFT){
            this.validateAndSetDirection(direction, this.diagonalHorizontal, this.velocity[1]);
            this.velocity[0] = -this.movementSpeed;
        }
        if(direction === GameConst.UP){
            this.validateAndSetDirection(direction, !this.diagonalHorizontal, this.velocity[0]);
            this.moveUp(this.movementSpeed);
        }
    }

    /**
     * @param {string} direction
     * @param {number} speed
     * @returns {void}
     */
    simultaneousMovementDiagonalSpeedFix(direction, speed)
    {
        // @TODO - BETA - calculate normalized speed once and save it in the object to avoid recalculation.
        let dx = 0 === this.velocity[0] ? 0 : 0 > this.velocity[0] ? -1 : 1;
        let dy = 0 === this.velocity[1] ? 0 : 0 > this.velocity[1] ? -1 : 1;
        if(direction === GameConst.RIGHT){
            dx = 1;
        }
        if(direction === GameConst.LEFT){
            dx = -1;
        }
        if(direction === GameConst.UP){
            dy = -1;
        }
        if(direction === GameConst.DOWN){
            dy = 1;
        }
        let normalization = this.normalizeSpeed(dx, dy);
        this.velocity[0] = speed * dx * normalization;
        this.velocity[1] = speed * dy * normalization;
        if(direction === GameConst.RIGHT || direction === GameConst.LEFT){
            this.validateAndSetDirection(direction, this.diagonalHorizontal, this.velocity[1]);
        }
        if(direction === GameConst.UP || direction === GameConst.DOWN){
            this.validateAndSetDirection(direction, !this.diagonalHorizontal, this.velocity[0]);
        }
    }

    /**
     * @param {number} speed
     * @returns {void}
     */
    moveUp(speed)
    {
        if(!this.world.applyGravity){
            this.velocity[1] = -speed;
            return;
        }
        if(!this.canJump()){
            return;
        }
        this.velocity[1] = -this.jumpSpeed;
        setTimeout(() => {
            this.stopY();
        }, this.jumpTimeMs);
    }

    /**
     * @param {number} x
     * @param {number} y
     * @returns {number}
     */
    calculateMagnitude(x, y)
    {
        return Math.sqrt(Math.pow(x, 2) + Math.pow(y, 2));
    }

    /**
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    checkNonZeroComponents(x, y)
    {
        return Math.abs(x) > 0 || Math.abs(y) > 0;
    }

    /**
     * @param {number} x
     * @param {number} y
     * @returns {number}
     */
    normalizeSpeed(x, y)
    {
        return this.checkNonZeroComponents(x, y) ? 1 / this.calculateMagnitude(x, y) : 0;
    }

    /**
     * @param {string} direction
     * @param {boolean} diagonal
     * @param {number} velocity
     * @returns {void}
     */
    validateAndSetDirection(direction, diagonal, velocity)
    {
        if((this.animationBasedOnPress || this.bodyState.autoDirection) && (diagonal || 0 === velocity)){
            this.bodyState.dir = direction;
        }
    }

    stopMove()
    {
        this.world && this.world.applyGravity ? this.stopX() : this.stopFull();
    }

    /**
     * @param {boolean} [pStop]
     * @returns {void}
     */
    stopFull(pStop = false)
    {
        this.velocity[0] = 0;
        if(!this.world?.applyGravity){
            this.velocity[1] = 0;
        }
        this.walkingAxes = [false, false];
        this.angularVelocity = 0;
        this.angularForce = 0;
        this.pStop = pStop;
    }

    /**
     * @param {boolean} [pStop]
     * @returns {void}
     */
    stopX(pStop = false)
    {
        this.velocity[0] = 0;
        this.walkingAxes[WorldConst.AXIS.X] = false;
        this.angularVelocity = 0;
        this.angularForce = 0;
        this.pStop = pStop;
    }

    /**
     * @param {boolean} [pStop]
     * @returns {void}
     */
    stopY(pStop = false)
    {
        this.velocity[1] = 0;
        this.walkingAxes[WorldConst.AXIS.Y] = false;
        this.angularVelocity = 0;
        this.angularForce = 0;
        this.pStop = pStop;
    }

    /**
     * @param {Object} toPoint
     * @param {Object|false} [autoMovingGrid]
     * @returns {Array<Array<number>>|boolean}
     */
    moveToPoint(toPoint, autoMovingGrid = false)
    {
        this.resetAuto();
        this.autoMovingGrid = autoMovingGrid;
        this.updateCurrentPoints();
        let fromPoints = [this.currentCol, this.currentRow];
        let toPoints = [toPoint.column, toPoint.row];
        let pathFinder = this.getPathFinder();
        if(!pathFinder){
            // Logger.debug('Pathfinder not set in body.', {id: this.id, key: this.bodyState?.key});
            this.setShapesCollisionGroup(this.originalCollisionGroup);
            return false;
        }
        this.autoMoving = this.findAutoMovingPath(fromPoints, toPoints);
        if(!this.autoMoving){
            this.setShapesCollisionGroup(this.originalCollisionGroup);
            this.stopMove();
        }
        return this.autoMoving;
    }

    /**
     * @returns {PhysicalBody|void}
     */
    updateCurrentPoints()
    {
        // if the player disconnects, and it's the only one on the room the world would be destroyed at this point:
        if(!this.world){
            // Logger.debug('Missing world on physical body.', {id: this.id, key: this.bodyState?.key});
            return;
        }
        let {currentCol, currentRow} = this.positionToTiles(this.position[0], this.position[1]);
        if(!this.originalCol){
            // Logger.debug('Setting body ID "'+this.id+'" (key: "'+this.bodyState.key+'") original col: '+currentCol);
            this.originalCol = currentCol;
        }
        if(!this.originalRow){
            // Logger.debug('Setting body ID "'+this.id+'" (key: "'+this.bodyState.key+'") original row: '+currentRow);
            this.originalRow = currentRow;
        }
        this.currentCol = currentCol;
        this.currentRow = currentRow;
        return this;
    }

    /**
     * @param {Object|false} [autoMovingGrid]
     */
    moveToOriginalPoint(autoMovingGrid = false)
    {
        if(!this.originalCol || !this.originalRow){
            this.updateCurrentPoints();
        }
        /*
        Logger.debug(
            'Moving body ID "'+this.id+'" (key? "'+this.bodyState.key+'") to: '+this.currentCol+' / '+this.currentRow
        );
        */
        if(this.disableObjectsCollisionsOnReturn){
            this.setShapesCollisionGroup(0);
        }
        // stop any current movement before starting a new one:
        this.stopFull();
        if(0 === this.moveToOriginalPointWithDelay){
            this.moveToPoint({column: this.originalCol, row: this.originalRow}, autoMovingGrid);
            return;
        }
        // introduce a small delay to ensure collision has resolved:
        this.moveToOriginalPointTimer = setTimeout(() => {
            this.moveToPoint({column: this.originalCol, row: this.originalRow}, autoMovingGrid);
        }, this.moveToOriginalPointWithDelay);
    }

    /**
     * @param {number} collisionGroup
     * @returns {void}
     */
    setShapesCollisionGroup(collisionGroup)
    {
        if(this.lastSetCollisionGroup === collisionGroup){
            return;
        }
        this.lastSetCollisionGroup = collisionGroup;
        for(let shape of this.shapes){
            // Logger.debug('Set collision group on "'+this.bodyLogKey()+'": '+collisionGroup);
            shape.collisionGroup = collisionGroup;
        }
    }

    /**
     * @returns {boolean}
     */
    canJump()
    {
        for(let c of this.world.narrowphase.contactEquations){
            let player = c.bodyA === this ? c.bodyA : c.bodyB;
            let wall = c.bodyA.isWall ? c.bodyA : c.bodyB;
            if(
                player.playerId && 0 <= Number(Number(player.velocity[1]).toFixed(2))
                && wall.isWall && !wall.isWorldWall
                && player.position[1] < wall.position[1]
            ){
                return true;
            }
        }
        return false;
    }

    /**
     * @param {number} x
     * @param {number} y
     * @returns {Object}
     */
    positionToTiles(x, y)
    {
        return WorldPositionCalculator.toTiles(x, y, this.world?.mapJson);
    }

    /**
     * @returns {Object|boolean}
     */
    getPathFinder()
    {
        // @NOTE: body pathfinder is for when the body has its own respawn area and grid, the world pathfinder is for
        // any object in the room that could be anywhere in the room.
        return (this.pathFinder ? this.pathFinder : this.world?.pathFinder);
    }

    /**
     * @param {Array<number>} from
     * @param {Array<number>} to
     * @returns {Array<Array<number>>|boolean}
     */
    findAutoMovingPath(from, to)
    {
        let pathFinder = this.getPathFinder();
        if(!pathFinder){
            return false;
        }
        if(!this.autoMovingGrid){
            return pathFinder.findPath(from, to);
        }
        if(!from || !to){
            return false;
        }
        let areaPath = pathFinder.finder.findPath(from[0], from[1], to[0], to[1], this.autoMovingGrid.clone());
        if(0 < areaPath.length){
            return areaPath;
        }
        if(to[0] !== this.originalCol){
            return areaPath;
        }
        if(to[1] !== this.originalRow){
            return areaPath;
        }
        if(this.isInsideMovementArea(from)){
            return areaPath;
        }
        return pathFinder.findPath(from, to);
    }

    /**
     * @param {Array<number>} tile
     * @returns {boolean}
     */
    isInsideMovementArea(tile)
    {
        if(false === this.movementAreaTiles){
            return false;
        }
        if(this.movementAreaTiles < Math.abs(tile[0] - this.originalCol)){
            return false;
        }
        return this.movementAreaTiles >= Math.abs(tile[1] - this.originalRow);
    }

    /**
     * @returns {number}
     */
    get worldTileWidth()
    {
        return this.world?.mapJson?.tilewidth;
    }

    /**
     * @returns {number}
     */
    get worldTileHeight()
    {
        return this.world?.mapJson?.tileheight;
    }

    /**
     * @returns {number}
     */
    get worldWidth()
    {
        return this.world?.mapJson?.width;
    }

    /**
     * @returns {number}
     */
    get worldHeight()
    {
        return this.world?.mapJson?.height;
    }

}

module.exports.PhysicalBody = PhysicalBody;
