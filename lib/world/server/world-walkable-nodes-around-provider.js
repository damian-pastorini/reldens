/**
 *
 * Reldens - WorldWalkableNodesAroundProvider
 *
 * Provides walkable node positions around a given world body for target selection and pathfinding, and the free
 * position of a player arriving in a room: the arrival position is kept unless the player box overlaps a body that
 * would push it (a body that is not static, the room collision groups make collide with a player, with collision
 * response on the body and its shape, not queued for removal from the world; a static wall or change point only
 * resolves the overlap, so a player resting against a wall keeps its position), then the nearest free tile is searched
 * ring by ring with the walkable nodes around (the first ring around the arrival position, each next ring around the
 * tiles of the previous one, a tile already checked is skipped), up to the room arrivalFreeTileRadius rings (config
 * server/players/arrival/freeTileRadius, WorldConst.ARRIVAL_FREE_TILE_RADIUS by default); a tile is free when the
 * player box at its center touches no body the player would collide with (other players, objects, walls and change
 * points), and with no free tile (or no path finder in the room) the arrival position is kept.
 *
 */

const { AABB, Body } = require('p2');
const { WorldPositionCalculator } = require('../world-position-calculator');
const { WorldConst } = require('../constants');
const { Logger, sc } = require('@reldens/utils');

/**
 * @typedef {import('../../rooms/server/scene').RoomScene} RoomScene
 */
class WorldWalkableNodesAroundProvider
{

    /**
     * @param {Object} worldBody
     * @param {Object} [pathFinder]
     * @returns {Array<Object>}
     */
    static generateWalkableNodesAround(worldBody, pathFinder)
    {
        if(!worldBody){
            // expected on client disconnection:
            //Logger.debug('Undefined target object body.');
            return [];
        }
        if(!pathFinder){
            pathFinder = worldBody.getPathFinder();
        }
        if(!pathFinder){
            Logger.warning('Pathfinder not found.', worldBody);
            return [];
        }
        let mapJson = pathFinder.world.mapJson;
        let { currentCol, currentRow } = WorldPositionCalculator.toTiles(
            worldBody.position[0],
            worldBody.position[1],
            mapJson
        );
        let nodes = [];
        let firstWorldPosition = this.fetchFirstWorldPosition(pathFinder, currentCol, currentRow);
        if(firstWorldPosition){
            nodes.push(firstWorldPosition);
        }
        // @TODO - BETA - Check pathFinder.grid.getNeighbors method.
        for(let i = -1; i <= 1; i++){
            for(let j = -1; j <= 1; j++){
                let x = currentCol + i;
                let y = currentRow + j;
                if(!pathFinder.grid.isInside(x, y)){
                    Logger.warning('Node outside grid.', {x, y});
                    continue;
                }
                let node = pathFinder.grid.getNodeAt(x, y);
                if(node && node.walkable){
                    nodes.push(WorldPositionCalculator.forNode(node, mapJson.tilewidth, mapJson.tileheight));
                }
            }
        }
        return nodes;
    }

    /**
     * @param {Object} pathFinder
     * @param {number} currentCol
     * @param {number} currentRow
     * @returns {Object|boolean}
     */
    static fetchFirstWorldPosition(pathFinder, currentCol, currentRow)
    {
        if(!pathFinder.grid.isInside(currentCol, currentRow)){
            Logger.warning('Fetch first position, node outside grid.', {currentCol, currentRow});
            return false;
        }
        let firstNode = pathFinder.grid.getNodeAt(currentCol, currentRow);
        if(!firstNode){
            return false;
        }
        let mapJson = pathFinder.world.mapJson;
        return WorldPositionCalculator.forNode(firstNode, mapJson.tilewidth, mapJson.tileheight);
    }

    /**
     * @param {RoomScene} room
     * @param {{x: number, y: number}} position
     * @param {function(Object): boolean} isIgnoredBody
     * @returns {{x: number, y: number}}
     */
    static fetchFreePlayerPosition(room, position, isIgnoredBody)
    {
        let roomWorld = room.roomWorld;
        let width = room.playerBodyWidth;
        let height = room.playerBodyHeight;
        let contactBodies = roomWorld.pathFinder ? this.fetchPlayerContactBodies(room, isIgnoredBody) : [];
        let pushingBodies = contactBodies.filter(contactBody => contactBody.isPushing);
        if(!this.isBoxOverlapping(position, width, height, pushingBodies)){
            return position;
        }
        let freePosition = this.searchFreeTilePosition(room, position, contactBodies);
        if(!freePosition){
            Logger.warning('No free tile around the arrival position, the player arrives on it.', position);
            return position;
        }
        return freePosition;
    }

    /**
     * @param {RoomScene} room
     * @param {function(Object): boolean} isIgnoredBody
     * @returns {Array<{aabb: Object, isPushing: boolean}>}
     */
    static fetchPlayerContactBodies(room, isIgnoredBody)
    {
        let roomWorld = room.roomWorld;
        let playerGroup = WorldConst.COLLISIONS.PLAYER;
        let playerMask = Number(sc.get(roomWorld.collisionsGroupsByType, playerGroup, 0));
        let removedBodies = sc.get(roomWorld, 'removeBodies', []);
        let contactBodies = [];
        for(let worldBody of roomWorld.bodies){
            let isContactBody = worldBody.shapes.some(
                shape => 0 !== (playerMask & shape.collisionGroup) && 0 !== (shape.collisionMask & playerGroup)
            );
            if(!isContactBody || isIgnoredBody(worldBody) || -1 !== removedBodies.indexOf(worldBody)){
                continue;
            }
            contactBodies.push({
                aabb: worldBody.getAABB(),
                isPushing: Body.STATIC !== worldBody.type && !room.collisionsManager.isPassThroughBody(worldBody)
            });
        }
        return contactBodies;
    }

    /**
     * @param {RoomScene} room
     * @param {{x: number, y: number}} position
     * @param {Array<{aabb: Object, isPushing: boolean}>} contactBodies
     * @returns {{x: number, y: number}|boolean}
     */
    static searchFreeTilePosition(room, position, contactBodies)
    {
        let ringCenters = [position];
        let checkedPositions = [];
        let freePosition = false;
        for(let ring = 0; !freePosition && ring < room.arrivalFreeTileRadius; ring++){
            ringCenters = this.fetchRingPositions(room.roomWorld.pathFinder, ringCenters, checkedPositions);
            freePosition = ringCenters
                .sort((firstCandidate, secondCandidate) => {
                    return Math.hypot(firstCandidate.x - position.x, firstCandidate.y - position.y)
                        - Math.hypot(secondCandidate.x - position.x, secondCandidate.y - position.y);
                })
                .find(candidate => !this.isBoxOverlapping(
                    candidate,
                    room.playerBodyWidth,
                    room.playerBodyHeight,
                    contactBodies
                )) || false;
        }
        return freePosition;
    }

    /**
     * @param {Object} pathFinder
     * @param {Array<{x: number, y: number}>} ringCenters
     * @param {Array<{x: number, y: number}>} checkedPositions
     * @returns {Array<{x: number, y: number}>}
     */
    static fetchRingPositions(pathFinder, ringCenters, checkedPositions)
    {
        let ringPositions = [];
        for(let ringCenter of ringCenters){
            this.appendUncheckedPositions(
                this.generateWalkableNodesAround({position: [ringCenter.x, ringCenter.y]}, pathFinder),
                checkedPositions,
                ringPositions
            );
        }
        return ringPositions;
    }

    /**
     * @param {Array<{x: number, y: number}>} walkablePositions
     * @param {Array<{x: number, y: number}>} checkedPositions
     * @param {Array<{x: number, y: number}>} ringPositions
     */
    static appendUncheckedPositions(walkablePositions, checkedPositions, ringPositions)
    {
        for(let walkablePosition of walkablePositions){
            if(checkedPositions.some(checked => checked.x === walkablePosition.x && checked.y === walkablePosition.y)){
                continue;
            }
            checkedPositions.push(walkablePosition);
            ringPositions.push(walkablePosition);
        }
    }

    /**
     * @param {{x: number, y: number}} position
     * @param {number} width
     * @param {number} height
     * @param {Array<{aabb: Object, isPushing: boolean}>} contactBodies
     * @returns {boolean}
     */
    static isBoxOverlapping(position, width, height, contactBodies)
    {
        return contactBodies.some(contactBody => new AABB({
            lowerBound: [position.x - width / 2, position.y - height / 2],
            upperBound: [position.x + width / 2, position.y + height / 2]
        }).overlaps(contactBody.aabb));
    }

}

module.exports.WorldWalkableNodesAroundProvider = WorldWalkableNodesAroundProvider;
