/**
 *
 * Reldens - Test World Walkable Nodes Around
 *
 * Tests the walkable nodes around a body (the death drops positions) on a real path finder grid: the tile comes from the
 * body position on the path finder world, so a dead player body already removed from the world and a body that walked
 * after its last automatic move get the nodes around the tile they stand on; the blocked tiles are skipped and a missing
 * body or path finder gives no nodes. The free arrival position of a player (ISSUE #557): a free spot, a room with no
 * path finder, a body without collision response, an ignored body or a room whose player mask excludes players keep
 * the exact position; another player or a colliding object on it moves the player to the nearest free tile connected to
 * the arrival tile (never across a wall), never touching a change point with a box bigger than a tile, and with no free
 * tile in the radius the position is kept; a room join and a revive in place use it before the body enters the world.
 *
 */

const { Grid } = require('pathfinding');
const { Body } = require('p2');
const { RandomMovementBaseTest } = require('./fixtures/random-movement-base-test');
const { WorldWalkableNodesAroundProvider } = require('../lib/world/server/world-walkable-nodes-around-provider');
const { RoomScene } = require('../lib/rooms/server/scene');
const { Battle } = require('../lib/actions/server/battle');
const { WorldConst } = require('../lib/world/constants');
const { GameConst } = require('../lib/game/constants');

class TestWorldWalkableNodesAround extends RandomMovementBaseTest
{

    tileCenter(tile)
    {
        return tile * this.tileSize + this.tileSize / 2;
    }

    nodesAround(column, row, blockedTiles)
    {
        let nodes = [{x: this.tileCenter(column), y: this.tileCenter(row)}];
        for(let i = -1; i <= 1; i++){
            for(let j = -1; j <= 1; j++){
                if(blockedTiles.some(tile => tile[0] === column + i && tile[1] === row + j)){
                    continue;
                }
                nodes.push({x: this.tileCenter(column + i), y: this.tileCenter(row + j)});
            }
        }
        return nodes;
    }

    async testRemovedBodyGetsTheNodesAroundItsTile()
    {
        await this.test('a body removed from the world gets the nodes around its tile on the given path finder', async () => {
            let body = this.bodyBuilder.build();
            let pathFinder = body.world.pathFinder;
            body.world = null;
            this.assert.deepStrictEqual(
                WorldWalkableNodesAroundProvider.generateWalkableNodesAround(body, pathFinder),
                this.nodesAround(this.originalTile, this.originalTile, [])
            );
        });
    }

    async testWalkedBodyGetsTheNodesAroundItsCurrentTile()
    {
        await this.test('a body that walked after its last automatic move gets the nodes around its current tile', async () => {
            let body = this.bodyBuilder.build();
            body.updateCurrentPoints();
            let walkedTile = this.originalTile + 4;
            body.position = [this.tileCenter(walkedTile), this.tileCenter(walkedTile)];
            this.assert.deepStrictEqual(
                WorldWalkableNodesAroundProvider.generateWalkableNodesAround(body, body.world.pathFinder),
                this.nodesAround(walkedTile, walkedTile, [])
            );
            this.assert.deepStrictEqual([body.currentCol, body.currentRow], [this.originalTile, this.originalTile]);
        });
    }

    async testBodyPathFinderSkipsTheBlockedTiles()
    {
        await this.test('a body with no given path finder uses its world path finder and skips the blocked tiles', async () => {
            let body = this.bodyBuilder.build();
            let blockedTile = [this.originalTile + 1, this.originalTile + 1];
            body.world.pathFinder.grid.setWalkableAt(blockedTile[0], blockedTile[1], false);
            this.assert.deepStrictEqual(
                WorldWalkableNodesAroundProvider.generateWalkableNodesAround(body),
                this.nodesAround(this.originalTile, this.originalTile, [blockedTile])
            );
        });
    }

    async testMissingBodyOrPathFinderGivesNoNodes()
    {
        await this.test('a missing body or a removed body with no path finder gives no nodes', async () => {
            let body = this.bodyBuilder.build();
            body.world = null;
            this.assert.deepStrictEqual(
                [
                    WorldWalkableNodesAroundProvider.generateWalkableNodesAround(false),
                    WorldWalkableNodesAroundProvider.generateWalkableNodesAround(body)
                ],
                [[], []]
            );
        });
    }

    createArrivalWorld(blockedTiles, bodies, playerMask = 127)
    {
        let grid = new Grid(10, 10);
        for(let blockedTile of blockedTiles){
            grid.setWalkableAt(blockedTile.x, blockedTile.y, false);
        }
        return {
            pathFinder: {grid},
            mapJson: {tilewidth: 32, tileheight: 32, width: 10, height: 10},
            collisionsGroupsByType: {[WorldConst.COLLISIONS.PLAYER]: playerMask},
            bodies
        };
    }

    createArrivalBody(tile, size, collisionGroup = WorldConst.COLLISIONS.PLAYER, collisionResponse = true)
    {
        return {
            playerId: '',
            collisionResponse: true,
            shapes: [{collisionGroup, collisionMask: 127, collisionResponse}],
            getAABB: () => ({
                lowerBound: [tile.x * 32 + 16 - size / 2, tile.y * 32 + 16 - size / 2],
                upperBound: [tile.x * 32 + 16 + size / 2, tile.y * 32 + 16 + size / 2]
            })
        };
    }

    async testAnArrivalKeepsItsPositionWhenNothingPushesIt()
    {
        await this.test('an arrival keeps its exact position with no path finder, on a free spot, on a body without collision response (shape or body), on an ignored body, on a body queued for removal, pressed against a static wall or when the player mask excludes players (ISSUE #557)', async () => {
            let center = {x: 176, y: 176};
            let isNoBodyIgnored = () => false;
            let playerOnSpot = this.createArrivalBody({x: 5, y: 5}, 24);
            let noPathFinderWorld = Object.assign(this.createArrivalWorld([], [playerOnSpot]), {pathFinder: false});
            let sensorObject = this.createArrivalBody({x: 5, y: 5}, 24, WorldConst.COLLISIONS.OBJECT, false);
            let respawningEnemy = Object.assign(
                this.createArrivalBody({x: 5, y: 5}, 24, WorldConst.COLLISIONS.OBJECT),
                {collisionResponse: false}
            );
            let removedWorld = Object.assign(this.createArrivalWorld([], [playerOnSpot]), {removeBodies: [playerOnSpot]});
            let pressedWall = Object.assign(
                this.createArrivalBody({x: 6, y: 5}, 32, WorldConst.COLLISIONS.WALL),
                {type: Body.STATIC}
            );
            let pressedWallWorld = this.createArrivalWorld([{x: 6, y: 5}], [pressedWall]);
            let noPlayersMask = WorldConst.COLLISIONS.OBJECT | WorldConst.COLLISIONS.WALL;
            let freeSpotWorld = this.createArrivalWorld([], [this.createArrivalBody({x: 8, y: 5}, 24)]);
            let sensorWorld = this.createArrivalWorld([], [sensorObject]);
            let respawningEnemyWorld = this.createArrivalWorld([], [respawningEnemy]);
            let provider = WorldWalkableNodesAroundProvider;
            this.assert.deepStrictEqual(
                [
                    provider.fetchFreePlayerPosition(noPathFinderWorld, center, 24, 24, isNoBodyIgnored),
                    provider.fetchFreePlayerPosition(freeSpotWorld, {x: 170, y: 181}, 24, 24, isNoBodyIgnored),
                    provider.fetchFreePlayerPosition(sensorWorld, center, 24, 24, isNoBodyIgnored),
                    provider.fetchFreePlayerPosition(respawningEnemyWorld, center, 24, 24, isNoBodyIgnored),
                    provider.fetchFreePlayerPosition(
                        this.createArrivalWorld([], [playerOnSpot]),
                        center,
                        24,
                        24,
                        (body) => body === playerOnSpot
                    ),
                    provider.fetchFreePlayerPosition(removedWorld, center, 24, 24, isNoBodyIgnored),
                    provider.fetchFreePlayerPosition(pressedWallWorld, {x: 182, y: 176}, 24, 24, isNoBodyIgnored),
                    provider.fetchFreePlayerPosition(
                        this.createArrivalWorld([], [playerOnSpot], noPlayersMask),
                        center,
                        24,
                        24,
                        isNoBodyIgnored
                    )
                ],
                [center, {x: 170, y: 181}, center, center, center, center, {x: 182, y: 176}, center]
            );
        });
    }

    async testAnArrivalOnAPushingBodyMovesToTheNearestFreeTile()
    {
        await this.test('an arrival on another player or on a colliding object moves to the nearest free tile, with no free tile in the radius it keeps its position (ISSUE #557)', async () => {
            let center = {x: 176, y: 176};
            let isNoBodyIgnored = () => false;
            let collidingObject = this.createArrivalBody({x: 5, y: 5}, 24, WorldConst.COLLISIONS.OBJECT);
            let closedTiles = [{x: 6, y: 5}, {x: 4, y: 5}, {x: 5, y: 6}, {x: 5, y: 4}];
            let provider = WorldWalkableNodesAroundProvider;
            let playerWorld = this.createArrivalWorld([], [this.createArrivalBody({x: 5, y: 5}, 24)]);
            let closedWorld = this.createArrivalWorld(closedTiles, [this.createArrivalBody({x: 5, y: 5}, 24)]);
            let objectWorld = this.createArrivalWorld([], [collidingObject]);
            this.assert.deepStrictEqual(
                [
                    provider.fetchFreePlayerPosition(playerWorld, center, 24, 24, isNoBodyIgnored),
                    provider.fetchFreePlayerPosition(objectWorld, center, 24, 24, isNoBodyIgnored),
                    provider.fetchFreePlayerPosition(closedWorld, center, 24, 24, isNoBodyIgnored)
                ],
                [{x: 208, y: 176}, {x: 208, y: 176}, center]
            );
        });
    }

    async testTheFreeTileIsNeverAcrossAWall()
    {
        await this.test('the free tile is the nearest one connected to the arrival tile by walkable steps, never a nearer tile across a wall (ISSUE #557)', async () => {
            let players = [5, 4, 6, 3, 7].map(row => this.createArrivalBody({x: 5, y: row}, 24));
            let wallTiles = Array.from({length: 10}, (value, row) => [{x: 4, y: row}, {x: 6, y: row}]).flat();
            this.assert.deepStrictEqual(
                WorldWalkableNodesAroundProvider.fetchFreePlayerPosition(
                    this.createArrivalWorld(wallTiles, players),
                    {x: 176, y: 176},
                    24,
                    24,
                    () => false
                ),
                {x: 176, y: 272}
            );
        });
    }

    async testABoxBiggerThanATileNeverTouchesAChangePoint()
    {
        await this.test('a player box bigger than a tile is never placed touching the change point next to a walkable tile (ISSUE #557)', async () => {
            let enemy = this.createArrivalBody({x: 5, y: 5}, 16, WorldConst.COLLISIONS.OBJECT);
            let changePoint = this.createArrivalBody({x: 6, y: 5}, 32, WorldConst.COLLISIONS.WALL);
            let changePointWorld = this.createArrivalWorld([{x: 6, y: 5}, {x: 4, y: 5}], [enemy, changePoint]);
            let provider = WorldWalkableNodesAroundProvider;
            let freePosition = provider.fetchFreePlayerPosition(changePointWorld, {x: 176, y: 176}, 48, 48, () => false);
            this.assert.deepStrictEqual(
                [freePosition, provider.isBoxOverlapping(freePosition, 48, 48, [{aabb: changePoint.getAABB()}])],
                [{x: 144, y: 208}, false]
            );
        });
    }

    createJoiningRoom(roomWorld, players, createdBodies)
    {
        return {
            roomWorld: Object.assign(roomWorld, {
                createPlayerBody: (playerData) => {
                    let bodyTile = {x: (playerData.bodyState.x - 16) / 32, y: (playerData.bodyState.y - 16) / 32};
                    let body = this.createArrivalBody(bodyTile, 24);
                    body.playerId = playerData.id;
                    roomWorld.bodies.push(body);
                    createdBodies.push([playerData.id, playerData.bodyState.x, playerData.bodyState.y]);
                    return body;
                }
            }),
            events: {emit: async () => true},
            state: {
                createPlayerSchema: (userModel, sessionId) => ({player_id: userModel.id, sessionId, state: {x: 176, y: 176}, stats: {}}),
                addPlayerToState: (playerSchema, sessionId) => {
                    players[sessionId] = playerSchema;
                }
            },
            handlePlayerLastState: () => false,
            randomPlayerState: false,
            playerBodyWidth: 24,
            playerBodyHeight: 24,
            playerBySessionIdFromState: (sessionId) => players[sessionId]
        };
    }

    async testARoomJoinPlacesEachArrivingPlayerOnAFreeTile()
    {
        await this.test('room joins on a taken return point place each player on its own free tile before its body is created, the old body of the same player is ignored (ISSUE #557)', async () => {
            let players = {s1: {player_id: 1}};
            let createdBodies = [];
            let roomWorld = this.createArrivalWorld([], [Object.assign(this.createArrivalBody({x: 5, y: 5}, 24), {playerId: 's1'})]);
            let room = this.createJoiningRoom(roomWorld, players, createdBodies);
            for(let joining of [{sessionId: 's2', id: 2}, {sessionId: 's3', id: 3}, {sessionId: 's1-new', id: 1}]){
                await RoomScene.prototype.createPlayerOnScene.call(room, {sessionId: joining.sessionId}, {id: joining.id}, false);
            }
            this.assert.deepStrictEqual(
                [createdBodies, [players.s2.state, players.s3.state]],
                [
                    [['s2', 208, 176], ['s3', 144, 176], ['s1-new', 176, 176]],
                    [{x: 208, y: 176}, {x: 144, y: 176}]
                ]
            );
        });
    }

    async testARevivedPlayerOnATakenSpotMovesToAFreeTile()
    {
        await this.test('a player revived in place while another player stands on its death position is revived on the nearest free tile (ISSUE #557)', async () => {
            let broadcasts = [];
            let body = {id: 'player-body', position: [176, 176]};
            let targetSchema = {sessionId: 'revived', state: {x: 176, y: 176}, stats: {hp: 0}, statsBase: {hp: 100}};
            let roomWorld = this.createArrivalWorld([], [this.createArrivalBody({x: 5, y: 5}, 24)]);
            let room = {
                roomWorld: Object.assign(roomWorld, {removeBodies: [body], addBody: () => true}),
                playerBodyWidth: 24,
                playerBodyHeight: 24,
                activePlayerBySessionId: () => true,
                activatePlayer: () => true,
                savePlayerStats: async () => true,
                broadcast: (client, message) => broadcasts.push(message)
            };
            let reviveResult = await new Battle({events: {}}).revivePlayer(room, body, targetSchema, 'hp', {});
            this.assert.deepStrictEqual(
                [reviveResult, body.position, targetSchema.state, broadcasts],
                [true, [208, 176], {x: 208, y: 176}, [{act: GameConst.REVIVED, t: 'revived', x: 208, y: 176}]]
            );
        });
    }

}

module.exports.TestWorldWalkableNodesAround = TestWorldWalkableNodesAround;
