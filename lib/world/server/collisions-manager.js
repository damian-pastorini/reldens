/**
 *
 * Reldens - CollisionsManager
 *
 * Manage physics collision events and interactions between players, objects, walls, and change points. A wall contact
 * end stops a pointer path or an idle player but never a walk with held direction keys, a player contact stops both
 * players paths, and an object with no collision response (its body or every shape of it, like the configured
 * "collisionResponse": false objects) never changes a walk.
 *
 */

const { PhysicalBody } = require('./physical-body');
const { ErrorManager, Logger, sc } = require('@reldens/utils');

/**
 * @typedef {import('../../rooms/server/scene').RoomScene} RoomScene
 */
class CollisionsManager
{

    /**
     * @param {RoomScene} room
     */
    constructor(room)
    {
        /** @type {RoomScene} */
        this.room = null;
        this.activateCollisions(room);
    }

    /**
     * @param {RoomScene} room
     * @returns {void}
     */
    activateCollisions(room)
    {
        if(!room){
            return;
        }
        this.room = room;
        if(!sc.hasOwn(this.room, 'roomWorld')){
            ErrorManager.error('Room world not found.');
        }
        // @TODO - BETA - Refactor to extract p2js as driver.
        // @NOTE: postBroadphase will be used to check pairs and test overlap instead of collision, for example, a spell
        // will overlap the player but not collide with it, if the spell collides with the player it will push it in
        // the opposite direction because the physics engine.
        this.room.roomWorld.on('postBroadphase', this.onWorldStepStart.bind(this));
        this.room.roomWorld.on('preSolve', this.beforeResolveCollision.bind(this));
        this.room.roomWorld.on('beginContact', this.onCollisionsBegin.bind(this));
        // @NOTE: "endContact"  will trigger when the contact ends and not when the collision step ends.
        this.room.roomWorld.on('endContact', this.onCollisionsEnd.bind(this));
    }

    /**
     * @param {Object} postBroadphaseEvent
     * @returns {void}
     */
    onWorldStepStart(postBroadphaseEvent)
    {
        let pairs = postBroadphaseEvent.pairs;
        // @NOTE: pairs can be a lot more than 2, these are not related to collisions pairs.
        if(1 >= pairs.length){
            return;
        }
        let bulletA = false;
        let bulletB = false;
        let player = false;
        let roomObject = false;
        for(let body of pairs){
            if(body.playerId && body.pStop){
                body.stopFull();
            }
            if(body.roomObject && body.pStop){
                body.stopFull();
            }
            if(body.playerId){
                player = body;
            }
            if(body.isBullet){
                if(bulletA && !bulletB){
                    bulletB = body;
                }
                if(!bulletA){
                    bulletA = body;
                }
                body.removeInvalidStateBulletBody();
            }
            if(body.isRoomObject && !body.isBullet){
                roomObject = body;
            }
        }
        if(this.room.roomWorld.bulletsStopOnPlayer && player && bulletA){
            player.stopFull();
        }
        if(this.room.roomWorld.bulletsStopOnObject && roomObject && bulletA){
            roomObject.stopFull();
        }
        this.removeIdleBullets();
    }

    removeIdleBullets()
    {
        if(0 === this.room.roomWorld.removeBulletsStateIds.length){
            return;
        }
        for(let stateId of this.room.roomWorld.removeBulletsStateIds){
            this.room.state.removeBody(stateId);
            this.room.roomWorld.removeBulletsStateIds.splice(
                this.room.roomWorld.removeBulletsStateIds.indexOf(stateId),
                1
            );
        }
    }

    /**
     * @param {Object} preSolveEvent
     * @returns {void}
     */
    beforeResolveCollision(preSolveEvent)
    {
        if(!this.room.roomWorld.allowPassWallsFromBelow){
            return;
        }
        for(let contact of preSolveEvent.contactEquations){
            let playerBody = this.getPlayerBody(contact);
            let wallBody = this.getWallBody(contact);
            if(playerBody && wallBody && !wallBody.isWorldWall && playerBody.position[1] > wallBody.position[1]){
                contact.enabled = false;
            }
        }
    }

    /**
     * @param {Object} beginContactEvent
     * @returns {Object|boolean|void}
     */
    onCollisionsBegin(beginContactEvent)
    {
        let bodyA = beginContactEvent.bodyA,
            bodyB = beginContactEvent.bodyB,
            playerBody = false,
            otherBody = false,
            roomObjectBody = false;
        if(bodyA.playerId && bodyB.playerId){
            return this.playerHitPlayerBegin(bodyA, bodyB);
        }
        let playerPair = this.sortContactPair(bodyA, bodyB, 'playerId');
        playerBody = playerPair.matchedBody;
        otherBody = playerPair.otherBody;
        if(playerBody && otherBody.isRoomObject){
            return this.playerHitObjectBegin(playerBody, otherBody);
        }
        if(playerBody && otherBody.changeScenePoint){
            return this.playerHitChangePointBegin(playerBody, otherBody);
        }
        if(playerBody && otherBody.isWall){
            return this.playerHitWallBegin(playerBody, otherBody);
        }
        if(bodyA.isRoomObject && bodyB.isRoomObject){
            return this.objectHitObjectBegin(bodyA, bodyB);
        }
        let roomObjectPair = this.sortContactPair(bodyA, bodyB, 'isRoomObject');
        roomObjectBody = roomObjectPair.matchedBody;
        otherBody = roomObjectPair.otherBody;
        if(roomObjectBody && otherBody.isWall){
            this.objectHitWallBegin(roomObjectBody, otherBody);
        }
    }

    /**
     * @param {Object} endContactEvent
     * @returns {void}
     */
    onCollisionsEnd(endContactEvent)
    {
        let bodyA = endContactEvent.bodyA,
            bodyB = endContactEvent.bodyB,
            playerBody = false,
            otherBody = false,
            roomObjectBody = false;
        if(bodyA.playerId && bodyB.playerId){
            this.playerHitPlayerEnd(bodyA, bodyB);
        }
        let playerPair = this.sortContactPair(bodyA, bodyB, 'playerId');
        playerBody = playerPair.matchedBody;
        otherBody = playerPair.otherBody;
        if(playerBody && otherBody.isRoomObject){
            return this.playerHitObjectEnd(playerBody, otherBody);
        }
        if(playerBody && otherBody.isWall){
            return this.playerHitWallEnd(playerBody, otherBody);
        }
        if(bodyA.isRoomObject && bodyB.isRoomObject){
            this.objectHitObjectEnd(bodyA, bodyB);
        }
        let roomObjectPair = this.sortContactPair(bodyA, bodyB, 'isRoomObject');
        roomObjectBody = roomObjectPair.matchedBody;
        otherBody = roomObjectPair.otherBody;
        if(roomObjectBody && otherBody.isWall){
            return this.objectHitWallEnd(roomObjectBody, otherBody);
        }
    }

    /**
     * @param {Object} bodyA
     * @param {Object} bodyB
     * @param {string} bodyProperty
     * @returns {{matchedBody: Object|boolean, otherBody: Object|boolean}}
     */
    sortContactPair(bodyA, bodyB, bodyProperty)
    {
        let contactPair = {matchedBody: false, otherBody: false};
        if(bodyA[bodyProperty]){
            contactPair = {matchedBody: bodyA, otherBody: bodyB};
        }
        if(bodyB[bodyProperty]){
            contactPair = {matchedBody: bodyB, otherBody: bodyA};
        }
        return contactPair;
    }

    /**
     * @param {Object} bodyA
     * @param {Object} bodyB
     * @returns {void}
     */
    playerHitPlayerBegin(bodyA, bodyB)
    {
        // @NOTE: we could run specific events when a player collides with another player.
        // Logger.debug('Player hit player begin.', bodyA.playerId, bodyB.playerId);
        if(sc.isNotEmptyArray(bodyA.autoMoving)){
            bodyA.stopAutoMoving();
        }
        if(sc.isNotEmptyArray(bodyB.autoMoving)){
            bodyB.stopAutoMoving();
        }
        this.room.events.emit('reldens.playerHitPlayer', {bodyA, bodyB});
    }

    /**
     * @param {Object} bodyA
     * @param {Object} bodyB
     * @returns {void}
     */
    playerHitPlayerEnd(bodyA, bodyB)
    {
        // Logger.debug('Player hit player end.', bodyA.playerId, bodyB.playerId);
        // player stops pushing a player:
        bodyA.stopFull();
        bodyB.stopFull();
        this.room.events.emit('reldens.playerHitPlayerEnd', {bodyA, bodyB});
    }

    /**
     * @param {Object} playerBody
     * @param {Object} otherBody
     * @returns {void}
     */
    playerHitObjectBegin(playerBody, otherBody)
    {
        // Logger.debug('Player hit object being.', playerBody.playerId, otherBody.bodyState?.key);
        this.room.events.emit('reldens.startPlayerHitObjectBegin', {playerBody, otherBody});
        // if the player collides with something we need to restart the pathfinder if it was active:
        if(!this.isPassThroughBody(otherBody)){
            this.findAlternativePath(playerBody);
        }
        // now the collision manager only run the object hit action:
        if(otherBody.roomObject && sc.isFunction(otherBody.roomObject.onHit)){
            otherBody.roomObject.onHit({bodyA: playerBody, bodyB: otherBody, room: this.room});
        }
        this.room.events.emit('reldens.endPlayerHitObjectBegin', {playerBody, otherBody});
    }

    /**
     * @param {Object} playerBody
     * @param {Object} otherBody
     * @returns {boolean|void}
     */
    playerHitObjectEnd(playerBody, otherBody)
    {
        // Logger.debug('Player hit object end.', playerBody.playerId, otherBody.bodyState?.key);
        let result = {stopFull: true, continue: true};
        this.room.events.emit('reldens.playerHitObjectEnd', {playerBody, result});
        if(!result.continue || this.isPassThroughBody(otherBody)){
            return false;
        }
        playerBody.stopFull(result.stopFull);
    }

    /**
     * @param {Object} body
     * @returns {boolean}
     */
    isPassThroughBody(body)
    {
        if(!body.collisionResponse){
            return true;
        }
        return !sc.get(body, 'shapes', []).some((shape) => shape.collisionResponse);
    }

    /**
     * @param {Object} playerBody
     * @param {Object} wallBody
     * @returns {void}
     */
    playerHitWallBegin(playerBody, wallBody)
    {
        // Logger.debug('Player hit wall being.', playerBody.playerId);
        this.room.events.emit('reldens.playerHitWallBegin', {playerBody, wallBody});
    }

    /**
     * @param {Object} playerBody
     * @param {Object} wallBody
     * @returns {void}
     */
    playerHitWallEnd(playerBody, wallBody)
    {
        // Logger.debug('Player hit wall end.', playerBody.playerId);
        this.room.events.emit('reldens.startPlayerHitWallEnd', {playerBody, wallBody});
        // @NOTE: we can use wall.material to trigger an action over the player, like:
        // wall.material = lava > reduce player.hp in every step
        // if the player collides with something we need to restart the pathfinder if it was active:
        if(playerBody.autoMoving && 1 < playerBody.autoMoving.length){
            let destPoint = playerBody.autoMoving.pop();
            playerBody.moveToPoint({column: destPoint[0], row: destPoint[1]});
            return;
        }
        if(
            playerBody.world
            && !playerBody.world.applyGravity
            && (playerBody.autoMoving || !this.isWalkingByKeys(playerBody))
        ){
            playerBody.stopFull(true);
        }
        this.room.events.emit('reldens.endPlayerHitWallEnd', {playerBody, wallBody});
    }

    /**
     * @param {Object} playerBody
     * @returns {boolean}
     */
    isWalkingByKeys(playerBody)
    {
        return !sc.isFunction(this.room.hasMovementIntervals)
            || this.room.hasMovementIntervals(this.room.playerBySessionIdFromState(playerBody.playerId)?.player_id);
    }

    /**
     * @param {Object} playerBody
     * @param {Object} changePoint
     * @returns {Promise<boolean|void>}
     */
    async playerHitChangePointBegin(playerBody, changePoint)
    {
        // Logger.debug('Player hit change point begin.', playerBody.playerId, changePoint.changeScenePoint);
        this.room.events.emit('reldens.startPlayerHitChangePoint', {collisionsManager: this, playerBody, changePoint});
        playerBody.resetAuto();
        // check if the player is not changing scenes already:
        let isChangingScene = sc.get(playerBody, 'isChangingScene', false);
        if(isChangingScene){
            // @NOTE: if the player is already changing scene do nothing.
            Logger.info('Player is busy for a change point: '+playerBody.playerId);
            return false;
        }
        let playerSchema = this.room.playerBySessionIdFromState(playerBody.playerId);
        let contactClient = this.room.getClientById(playerBody.playerId);
        let isGuest = this.room.loginManager.isGuestUser(contactClient.auth);
        if(!this.room.validateRoom(changePoint.changeScenePoint, isGuest, true)){
            Logger.info('Guest Player hit change point but is not allowed to the room: '+playerSchema.state.scene);
            this.room.events.emit('reldens.guestInvalidChangePoint', {
                collisionsManager: this,
                playerBody,
                changePoint,
                playerSchema,
                contactClient,
                isGuest
            });
            return false;
        }
        let playerPosition = {x: playerBody.position[0], y: playerBody.position[1]};
        this.room.state.positionPlayer(playerBody.playerId, playerPosition);
        let changeData = {prev: playerSchema.state.scene, next: changePoint.changeScenePoint};
        // Logger.debug('Player "'+playerBody.playerId+'" hit change point.', changeData);
        playerBody.isChangingScene = true;
        // @NOTE: we do not need to change back the isChangingScene property back to false since in the new
        // scene a new body will be created with the value set to false by default.
        try {
            await this.room.nextSceneInitialPosition(contactClient, changeData, playerBody, {
                collisionsManager: this,
                playerSchema,
                playerBody,
                changePoint,
                changeData
            });
        } catch(error) {
            Logger.error('There was an error while setting the next scene initial position.', error);
        }
    }

    /**
     * @param {Object} bodyA
     * @param {Object} bodyB
     * @returns {void}
     */
    objectHitObjectBegin(bodyA, bodyB)
    {
        // Logger.debug('Object hit object begin.', bodyA.bodyState?.key, bodyB.bodyState?.key);
        this.room.events.emit('reldens.startObjectHitObject', {bodyA, bodyB});
        let aPriority = sc.get(bodyA, 'hitPriority', false);
        let bPriority = sc.get(bodyB, 'hitPriority', false);
        let onHitData = {bodyA: bodyA, bodyB: bodyB, room: this.room};
        let priorityObject = (!aPriority && !bPriority) || (aPriority && (!bPriority || aPriority > bPriority))
            ? bodyA
            : bodyB;
        if(priorityObject.roomObject && sc.isFunction(priorityObject.roomObject?.onHit)){
            priorityObject.roomObject.onHit(onHitData);
        }
        if(bodyA.isBullet){
            bodyA.roomObject.removeBullet(bodyA);
        }
        if(bodyB.isBullet){
            bodyB.roomObject.removeBullet(bodyB);
        }
        this.findAlternativePath(bodyA);
        this.findAlternativePath(bodyB);
        this.room.events.emit('reldens.endObjectHitObject', {bodyA, bodyB, priorityObject});
    }

    /**
     * @param {Object} bodyA
     * @param {Object} bodyB
     * @returns {void}
     */
    objectHitObjectEnd(bodyA, bodyB)
    {
        // Logger.debug('Object hit object end.', bodyA.bodyState?.key, bodyB.bodyState?.key);
        this.bodyFullStop(bodyA);
        this.bodyFullStop(bodyB);
        this.room.events.emit('reldens.objectHitObjectEnd', {bodyA, bodyB});
    }

    /**
     * @param {Object} objectBody
     * @param {Object} wall
     * @returns {Object}
     */
    objectHitWallBegin(objectBody, wall)
    {
        // Logger.debug('Object hit wall begin.', objectBody.bodyState?.key);
        let event = {objectBody, wall, continue: true};
        this.room.events.emit('reldens.objectHitWallBegin', event);
        if(!event.continue){
            return event;
        }
        if(objectBody.isBullet){
            objectBody.roomObject.removeBullet(objectBody);
        }
        return event;
    }

    /**
     * @param {Object} objectBody
     * @returns {void}
     */
    objectHitWallEnd(objectBody)
    {
        // Logger.debug('Object hit wall end.', objectBody.bodyState?.key);
        this.room.events.emit('reldens.startObjectHitWall', {objectBody});
        // @NOTE: we can use wall.material to trigger an action over the player, like:
        // wall.material = lava > reduce player.hp in every step
        // if the player collides with something we need to restart the pathfinder if it was active:
        this.resetObjectAutoMove(objectBody);
        this.room.events.emit('reldens.endObjectHitWall', {objectBody});
    }

    /**
     * @param {Object} body
     * @returns {boolean|void}
     */
    bodyFullStop(body)
    {
        if(!body){
            return false;
        }
        let isBodyAMoving = body.autoMoving && 0 < body.autoMoving.length;
        if(!isBodyAMoving && !body.isBullet && body.isRoomObject && (body instanceof PhysicalBody)){
            body.stopFull(true);
        }
        if(body.isBullet){
            body.roomObject.removeBullet(body);
        }
    }

    /**
     * @param {Object} body
     * @returns {boolean|void}
     */
    findAlternativePath(body)
    {
        if(!body.autoMoving || 2 > body.autoMoving.length){
            return false;
        }
        // Logger.debug('Find alternative path for body "'+body.bodyLogKey()+'".');
        let currentPoint = body.autoMoving.shift();
        let destPoint = body.autoMoving.pop();
        body.autoMoving = body.findAutoMovingPath(currentPoint, destPoint);
    }

    /**
     * @param {Object} body
     * @returns {void}
     */
    resetObjectAutoMove(body)
    {
        if(!(body instanceof PhysicalBody)){
            return;
        }
        if(!body.world){
            return;
        }
        let lastPoint = false;
        if(sc.isArray(body.autoMoving) && 0 < body.autoMoving.length){
            lastPoint = body.autoMoving.pop();
        }
        if(!lastPoint){
            return;
        }
        body.world.applyGravity ? body.stopFull(true) : body.stopX(true);
        body.autoMovingResetRetries++;
        if(body.autoMovingResetMaxRetries === body.autoMovingResetRetries){
            body.autoMovingResetRetries = 0;
            // Logger.debug('Reset object auto-move, returning to original point.');
            return body.moveToOriginalPoint(body.autoMovingGrid);
        }
        /*
        Logger.debug(
            'Body "'+body.bodyLogKey()+'" auto-move to points: '+lastPoint[0]+' / '+lastPoint[1]+'.'
            +' Retries: '+body.autoMovingResetRetries+' / '+body.autoMovingResetMaxRetries
        );
        */
        body.moveToPoint({column: lastPoint[0], row: lastPoint[1]}, body.autoMovingGrid);
    }

    /**
     * @param {Object} contact
     * @returns {Object|boolean}
     */
    getWallBody(contact)
    {
        let bodyA = contact.bodyA;
        let bodyB = contact.bodyB;
        return bodyA && bodyA.isWall ? bodyA : (bodyB && bodyB.isWall ? bodyB : false);
    }

    /**
     * @param {Object} contact
     * @returns {Object|boolean}
     */
    getObjectBody(contact)
    {
        let bodyA = contact.bodyA;
        let bodyB = contact.bodyB;
        return bodyA && bodyA.isRoomObject ? bodyA : (bodyB && bodyB.isRoomObject ? bodyB : false);
    }

    /**
     * @param {Object} contact
     * @returns {Object|boolean}
     */
    getPlayerBody(contact)
    {
        let bodyA = contact.bodyA;
        let bodyB = contact.bodyB;
        return bodyA && bodyA.playerId ? bodyA : (bodyB && bodyB.playerId ? bodyB : false);
    }

}

module.exports.CollisionsManager = CollisionsManager;
