/**
 *
 * Reldens - WallsStepLimiter
 *
 * Shortens the step of a player walking by keys toward a wall, so the body ends on the wall surface. Without it the
 * step enters the wall, the physics engine pushes the body back during the next steps and the held key sends it in
 * again, so the player shakes against the wall. The body is left WALL_CONTACT_DEPTH inside the wall: enough for the
 * physics engine to keep the contact and its events, and too small for the engine to move the body back. A body already
 * deeper inside a wall is not limited by it, the physics engine takes it out, and neither is a body on a path or a body
 * moved on an axis it does not walk on (walkingAxes): a player pushed against a wall by another body is resolved by the
 * physics engine, which needs the whole step to separate both bodies. The body wallsContact holds the direction of the
 * wall it pushes by axis, and when the body stops pushing it rests on its state position beside the wall,
 * WALL_CONTACT_DEPTH away from it: the physics engine keeps the contact of two bodies that touch each other, so without
 * that distance a surface on a whole pixel would never end it. The physics engine stores the positions as 32 bits
 * floats, which lose the smaller distances as the position grows: a WALL_CONTACT_DEPTH of 0.01 is kept on every
 * position up to 131072 pixels.
 *
 */

const { AABB, Body } = require('p2');
const { WorldConst } = require('../constants');
const { sc } = require('@reldens/utils');

/**
 * @typedef {import('./physical-body').PhysicalBody} PhysicalBody
 */
class WallsStepLimiter
{

    /**
     * @param {PhysicalBody} body
     * @param {Array<number>} step
     * @returns {void}
     */
    static limitStep(body, step)
    {
        for(let axis of [WorldConst.AXIS.X, WorldConst.AXIS.Y]){
            if(0 !== body.wallsContact[axis] && WorldConst.WALL_CONTACT_DEPTH >= Math.abs(step[axis])){
                body.position[axis] = body.fetchStatePosition(axis)
                    - body.wallsContact[axis] * WorldConst.WALL_CONTACT_DEPTH;
                body.aabbNeedsUpdate = true;
                step[axis] = 0;
                body.velocity[axis] = 0;
            }
            body.wallsContact[axis] = 0;
        }
        if(sc.isNotEmptyArray(body.autoMoving) || (0 === step[WorldConst.AXIS.X] && 0 === step[WorldConst.AXIS.Y])){
            return;
        }
        let bodyArea = new AABB();
        bodyArea.copy(body.getAABB());
        let stepArea = new AABB();
        stepArea.copy(bodyArea);
        for(let axis of [WorldConst.AXIS.X, WorldConst.AXIS.Y]){
            stepArea.lowerBound[axis] += Math.min(0, step[axis]);
            stepArea.upperBound[axis] += Math.max(0, step[axis]);
        }
        let walls = body.world.broadphase.aabbQuery(body.world, stepArea).filter(
            wall => WallsStepLimiter.isBlockedByWall(body, wall)
        );
        WallsStepLimiter.limitAxisStep(body, step, WorldConst.AXIS.X, bodyArea, walls);
        bodyArea.lowerBound[WorldConst.AXIS.X] += step[WorldConst.AXIS.X];
        bodyArea.upperBound[WorldConst.AXIS.X] += step[WorldConst.AXIS.X];
        WallsStepLimiter.limitAxisStep(body, step, WorldConst.AXIS.Y, bodyArea, walls);
    }

    /**
     * @param {PhysicalBody} body
     * @param {Array<number>} step
     * @param {number} axis
     * @param {Object} bodyArea
     * @param {Array<Object>} walls
     * @returns {void}
     */
    static limitAxisStep(body, step, axis, bodyArea, walls)
    {
        let crossAxis = WorldConst.AXIS.X === axis ? WorldConst.AXIS.Y : WorldConst.AXIS.X;
        let surfaceMargin = 2 * WorldConst.WALL_CONTACT_DEPTH;
        let direction = Math.sign(step[axis]);
        if(0 === direction || !body.walkingAxes[axis]){
            return;
        }
        for(let wall of walls){
            let crossOverlap = Math.min(bodyArea.upperBound[crossAxis], wall.aabb.upperBound[crossAxis])
                - Math.max(bodyArea.lowerBound[crossAxis], wall.aabb.lowerBound[crossAxis]);
            let wallDistance = 0 < direction
                ? wall.aabb.lowerBound[axis] - bodyArea.upperBound[axis]
                : bodyArea.lowerBound[axis] - wall.aabb.upperBound[axis];
            if(
                crossOverlap <= surfaceMargin
                || wallDistance < -surfaceMargin
                || Math.abs(step[axis]) <= wallDistance + WorldConst.WALL_CONTACT_DEPTH
            ){
                continue;
            }
            body.wallsContact[axis] = direction;
            step[axis] = direction * (wallDistance + WorldConst.WALL_CONTACT_DEPTH);
            body.velocity[axis] = 0;
        }
    }

    /**
     * @param {PhysicalBody} body
     * @param {Object} wall
     * @returns {boolean}
     */
    static isBlockedByWall(body, wall)
    {
        if(!wall.isWall || Body.STATIC !== wall.type || !body.collisionResponse || !wall.collisionResponse){
            return false;
        }
        if(body.world.allowPassWallsFromBelow && !wall.isWorldWall && body.position[1] > wall.position[1]){
            return false;
        }
        return body.shapes.some((bodyShape) => wall.shapes.some((wallShape) => {
            return bodyShape.collisionResponse && wallShape.collisionResponse
                && 0 !== (bodyShape.collisionGroup & wallShape.collisionMask)
                && 0 !== (wallShape.collisionGroup & bodyShape.collisionMask);
        }));
    }

}

module.exports.WallsStepLimiter = WallsStepLimiter;
