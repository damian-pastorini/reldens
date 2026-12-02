/**
 *
 * Reldens - WorldWalkableNodesAroundProvider
 *
 * Provides walkable node positions around a given world body for target selection and pathfinding, and the free
 * position of a player arriving in a room: the arrival position is kept unless the player box overlaps a body that
 * would push it (a body that is not static, the room collision groups make collide with a player, with collision
 * response on the body and its shape, not queued for removal from the world; a static wall or change point only
 * resolves the overlap, so a player resting against a wall keeps its position), then the nearest free tile is searched
 * step by step over the walkable tiles connected to the arrival tile (up to WorldConst.ARRIVAL_FREE_TILE_RADIUS steps,
 * ties by straight distance), a tile is free when the player box at its center touches no body the player would
 * collide with (other players, objects, walls and change points), and with no free tile (or no path finder in the room)
 * the arrival position is kept.
 *
 */

const { AABB, Body } = require('p2');
const { DiagonalMovement } = require('pathfinding');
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
        if(!currentCol || !currentRow){
            //Logger.debug('Missing currentCol and currentCol.', worldBody.currentCol, worldBody.currentRow);
            return [];
        }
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
        let freePosition = this.searchFreeTilePosition(roomWorld, position, width, height, contactBodies);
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
     * @param {Object} roomWorld
     * @param {{x: number, y: number}} position
     * @param {number} width
     * @param {number} height
     * @param {Array<{aabb: Object, isPushing: boolean}>} contactBodies
     * @returns {{x: number, y: number}|boolean}
     */
    static searchFreeTilePosition(roomWorld, position, width, height, contactBodies)
    {
        let grid = roomWorld.pathFinder.grid;
        let startTile = WorldPositionCalculator.toTiles(position.x, position.y, roomWorld.mapJson);
        let levelNodes = [grid.getNodeAt(startTile.currentCol, startTile.currentRow)];
        let visitedNodes = [...levelNodes];
        let freePosition = false;
        for(let step = 0; !freePosition && step <= WorldConst.ARRIVAL_FREE_TILE_RADIUS; step++){
            freePosition = this.fetchFreeLevelPosition(roomWorld, levelNodes, position, width, height, contactBodies);
            levelNodes = this.fetchNextLevelNodes(grid, levelNodes, visitedNodes);
        }
        return freePosition;
    }

    /**
     * @param {Object} roomWorld
     * @param {Array<Object>} levelNodes
     * @param {{x: number, y: number}} position
     * @param {number} width
     * @param {number} height
     * @param {Array<{aabb: Object, isPushing: boolean}>} contactBodies
     * @returns {{x: number, y: number}|boolean}
     */
    static fetchFreeLevelPosition(roomWorld, levelNodes, position, width, height, contactBodies)
    {
        let mapJson = roomWorld.mapJson;
        return levelNodes
            .filter(node => node.walkable)
            .map(node => WorldPositionCalculator.forNode(node, mapJson.tilewidth, mapJson.tileheight))
            .sort((firstCandidate, secondCandidate) => {
                return Math.hypot(firstCandidate.x - position.x, firstCandidate.y - position.y)
                    - Math.hypot(secondCandidate.x - position.x, secondCandidate.y - position.y);
            })
            .find(candidate => !this.isBoxOverlapping(candidate, width, height, contactBodies)) || false;
    }

    /**
     * @param {Object} grid
     * @param {Array<Object>} levelNodes
     * @param {Array<Object>} visitedNodes
     * @returns {Array<Object>}
     */
    static fetchNextLevelNodes(grid, levelNodes, visitedNodes)
    {
        let nextLevelNodes = [];
        for(let node of levelNodes.flatMap(levelNode => grid.getNeighbors(levelNode, DiagonalMovement.Never))){
            if(-1 === visitedNodes.indexOf(node)){
                visitedNodes.push(node);
                nextLevelNodes.push(node);
            }
        }
        return nextLevelNodes;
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
