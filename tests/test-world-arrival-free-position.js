/**
 *
 * Reldens - Test World Arrival Free Position
 *
 * Tests the free arrival position of a player (ISSUE #557), searched ring by ring with the walkable nodes around (the
 * room arrivalFreeTileRadius rings, one by default): a free spot, a room with no path finder, a body without collision
 * response, an ignored body, a body queued for removal, a pressed static wall or a room whose player mask excludes
 * players keep the exact position; another player or a colliding object on it moves the player to the nearest free
 * tile of the first ring (also on the first map row or column, never a diagonal tile across a wall corner), a closed
 * first ring keeps the position, more rings reach
 * the tiles connected to the arrival
 * tile (never across a wall), a box bigger than a tile never touches a change point and a box touching another body edge
 * to edge counts as overlapping; a room join and a revive in place use it before the body enters the world.
 *
 */

const { Grid } = require('pathfinding');
const { Body } = require('p2');
const { BaseTest } = require('./base-test');
const { WorldWalkableNodesAroundProvider } = require('../lib/world/server/world-walkable-nodes-around-provider');
const { RoomScene } = require('../lib/rooms/server/scene');
const { CollisionsManager } = require('../lib/world/server/collisions-manager');
const { Battle } = require('../lib/actions/server/battle');
const { WorldConst } = require('../lib/world/constants');
const { GameConst } = require('../lib/game/constants');

class TestWorldArrivalFreePosition extends BaseTest
{

    createArrivalWorld(blockedTiles, bodies, playerMask = 127)
    {
        let grid = new Grid(10, 10);
        for(let blockedTile of blockedTiles){
            grid.setWalkableAt(blockedTile.x, blockedTile.y, false);
        }
        let arrivalWorld = {
            mapJson: {tilewidth: 32, tileheight: 32, width: 10, height: 10},
            collisionsGroupsByType: {[WorldConst.COLLISIONS.PLAYER]: playerMask},
            bodies
        };
        arrivalWorld.pathFinder = {grid, world: arrivalWorld};
        return arrivalWorld;
    }

    createArrivalRoom(roomWorld, playerBodySize, arrivalFreeTileRadius = 1)
    {
        return {
            roomWorld,
            collisionsManager: new CollisionsManager(false),
            playerBodyWidth: playerBodySize,
            playerBodyHeight: playerBodySize,
            arrivalFreeTileRadius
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
            let removedWorld = this.createArrivalWorld([], [playerOnSpot]);
            removedWorld.removeBodies = [playerOnSpot];
            let pressedWall = Object.assign(
                this.createArrivalBody({x: 6, y: 5}, 32, WorldConst.COLLISIONS.WALL),
                {type: Body.STATIC}
            );
            let noPlayersMask = WorldConst.COLLISIONS.OBJECT | WorldConst.COLLISIONS.WALL;
            let freeSpotWorld = this.createArrivalWorld([], [this.createArrivalBody({x: 8, y: 5}, 24)]);
            let arrivalCases = [
                {world: noPathFinderWorld, position: center, isIgnoredBody: isNoBodyIgnored},
                {world: freeSpotWorld, position: {x: 170, y: 181}, isIgnoredBody: isNoBodyIgnored},
                {world: this.createArrivalWorld([], [sensorObject]), position: center, isIgnoredBody: isNoBodyIgnored},
                {world: this.createArrivalWorld([], [respawningEnemy]), position: center, isIgnoredBody: isNoBodyIgnored},
                {
                    world: this.createArrivalWorld([], [playerOnSpot]),
                    position: center,
                    isIgnoredBody: (body) => body === playerOnSpot
                },
                {world: removedWorld, position: center, isIgnoredBody: isNoBodyIgnored},
                {
                    world: this.createArrivalWorld([{x: 6, y: 5}], [pressedWall]),
                    position: {x: 182, y: 176},
                    isIgnoredBody: isNoBodyIgnored
                },
                {
                    world: this.createArrivalWorld([], [playerOnSpot], noPlayersMask),
                    position: center,
                    isIgnoredBody: isNoBodyIgnored
                }
            ];
            this.assert.deepStrictEqual(
                arrivalCases.map(arrivalCase => WorldWalkableNodesAroundProvider.fetchFreePlayerPosition(
                    this.createArrivalRoom(arrivalCase.world, 24),
                    arrivalCase.position,
                    arrivalCase.isIgnoredBody
                )),
                [center, {x: 170, y: 181}, center, center, center, center, {x: 182, y: 176}, center]
            );
        });
    }

    async testAnArrivalOnAPushingBodyMovesToTheNearestFreeTile()
    {
        await this.test('an arrival on another player or on a colliding object moves to the nearest free tile of the first ring, a closed first ring keeps the position (ISSUE #557)', async () => {
            let center = {x: 176, y: 176};
            let isNoBodyIgnored = () => false;
            let provider = WorldWalkableNodesAroundProvider;
            let closedTiles = [
                {x: 4, y: 4}, {x: 4, y: 5}, {x: 4, y: 6}, {x: 5, y: 4},
                {x: 5, y: 6}, {x: 6, y: 4}, {x: 6, y: 5}, {x: 6, y: 6}
            ];
            let collidingObject = this.createArrivalBody({x: 5, y: 5}, 24, WorldConst.COLLISIONS.OBJECT);
            let playerWorld = this.createArrivalWorld([], [this.createArrivalBody({x: 5, y: 5}, 24)]);
            let objectWorld = this.createArrivalWorld([], [collidingObject]);
            let closedWorld = this.createArrivalWorld(closedTiles, [this.createArrivalBody({x: 5, y: 5}, 24)]);
            this.assert.deepStrictEqual(
                [
                    provider.fetchFreePlayerPosition(this.createArrivalRoom(playerWorld, 24), center, isNoBodyIgnored),
                    provider.fetchFreePlayerPosition(this.createArrivalRoom(objectWorld, 24), center, isNoBodyIgnored),
                    provider.fetchFreePlayerPosition(this.createArrivalRoom(closedWorld, 24), center, isNoBodyIgnored)
                ],
                [{x: 176, y: 144}, {x: 176, y: 144}, center]
            );
        });
    }

    async testADiagonalTileAcrossAWallCornerIsNeverAnArrivalCandidate()
    {
        await this.test('a diagonal tile whose two adjoining tiles are closed is never an arrival candidate, the open diagonal is taken (ISSUE #557)', async () => {
            let cornerWorld = this.createArrivalWorld(
                [{x: 5, y: 4}, {x: 6, y: 5}],
                [
                    this.createArrivalBody({x: 5, y: 5}, 24),
                    this.createArrivalBody({x: 5, y: 6}, 24),
                    this.createArrivalBody({x: 4, y: 5}, 24)
                ]
            );
            this.assert.deepStrictEqual(
                WorldWalkableNodesAroundProvider.fetchFreePlayerPosition(
                    this.createArrivalRoom(cornerWorld, 24),
                    {x: 176, y: 176},
                    () => false
                ),
                {x: 144, y: 208}
            );
        });
    }

    async testAnArrivalOnATakenTileOfTheFirstRowOrColumnMovesToAFreeTile()
    {
        await this.test('an arrival on a taken tile of the first map row or of the first map column moves to the nearest free tile (ISSUE #557)', async () => {
            let provider = WorldWalkableNodesAroundProvider;
            let firstRowRoom = this.createArrivalRoom(
                this.createArrivalWorld([], [this.createArrivalBody({x: 5, y: 0}, 24)]),
                24
            );
            let firstColumnRoom = this.createArrivalRoom(
                this.createArrivalWorld([], [this.createArrivalBody({x: 0, y: 5}, 24)]),
                24
            );
            this.assert.deepStrictEqual(
                [
                    provider.fetchFreePlayerPosition(firstRowRoom, {x: 176, y: 16}, () => false),
                    provider.fetchFreePlayerPosition(firstColumnRoom, {x: 16, y: 176}, () => false)
                ],
                [{x: 208, y: 16}, {x: 16, y: 144}]
            );
        });
    }

    async testMoreRingsReachTheConnectedTilesNeverAcrossAWall()
    {
        await this.test('one ring keeps the position in a full corridor, three rings reach the nearest free tile along the corridor, never a nearer tile across a wall (ISSUE #557)', async () => {
            let players = [5, 4, 6, 3, 7].map(row => this.createArrivalBody({x: 5, y: row}, 24));
            let wallTiles = Array.from({length: 10}, (value, row) => [{x: 4, y: row}, {x: 6, y: row}]).flat();
            let corridorWorld = this.createArrivalWorld(wallTiles, players);
            this.assert.deepStrictEqual(
                [1, 3].map(rings => WorldWalkableNodesAroundProvider.fetchFreePlayerPosition(
                    this.createArrivalRoom(corridorWorld, 24, rings),
                    {x: 176, y: 176},
                    () => false
                )),
                [{x: 176, y: 176}, {x: 176, y: 80}]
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
            let changePointRoom = this.createArrivalRoom(changePointWorld, 48, 2);
            let freePosition = provider.fetchFreePlayerPosition(changePointRoom, {x: 176, y: 176}, () => false);
            this.assert.deepStrictEqual(
                [freePosition, provider.isBoxOverlapping(freePosition, 48, 48, [{aabb: changePoint.getAABB()}])],
                [{x: 176, y: 112}, false]
            );
        });
    }

    async testATileSizedBoxTouchingAnotherBodyCountsAsOverlapping()
    {
        await this.test('a player box as big as a tile touching another body edge to edge counts as overlapping (p2 AABB), so the free tile is the first one that touches nothing (ISSUE #557)', async () => {
            let occupiedWorld = this.createArrivalWorld([], [this.createArrivalBody({x: 5, y: 5}, 32)]);
            this.assert.deepStrictEqual(
                [
                    WorldWalkableNodesAroundProvider.isBoxOverlapping(
                        {x: 176, y: 144},
                        32,
                        32,
                        [{aabb: this.createArrivalBody({x: 5, y: 5}, 32).getAABB()}]
                    ),
                    WorldWalkableNodesAroundProvider.fetchFreePlayerPosition(
                        this.createArrivalRoom(occupiedWorld, 32, 2),
                        {x: 176, y: 176},
                        () => false
                    )
                ],
                [true, {x: 176, y: 112}]
            );
        });
    }

    createJoiningRoom(roomWorld, players, createdBodies)
    {
        roomWorld.createPlayerBody = (playerData) => {
            let bodyTile = {x: (playerData.bodyState.x - 16) / 32, y: (playerData.bodyState.y - 16) / 32};
            let body = this.createArrivalBody(bodyTile, 24);
            body.playerId = playerData.id;
            roomWorld.bodies.push(body);
            createdBodies.push([playerData.id, playerData.bodyState.x, playerData.bodyState.y]);
            return body;
        };
        return Object.assign(this.createArrivalRoom(roomWorld, 24), {
            events: {emit: async () => true},
            state: {
                createPlayerSchema: (userModel, sessionId) => ({
                    player_id: userModel.id,
                    sessionId,
                    state: {x: 176, y: 176},
                    stats: {}
                }),
                addPlayerToState: (playerSchema, sessionId) => {
                    players[sessionId] = playerSchema;
                }
            },
            handlePlayerLastState: () => false,
            randomPlayerState: false,
            playerBySessionIdFromState: (sessionId) => players[sessionId]
        });
    }

    async testARoomJoinPlacesEachArrivingPlayerOnAFreeTile()
    {
        await this.test('room joins on a taken return point place each player on its own free tile before its body is created, the old body of the same player is ignored (ISSUE #557)', async () => {
            let players = {s1: {player_id: 1}};
            let createdBodies = [];
            let oldSessionBody = Object.assign(this.createArrivalBody({x: 5, y: 5}, 24), {playerId: 's1'});
            let room = this.createJoiningRoom(this.createArrivalWorld([], [oldSessionBody]), players, createdBodies);
            for(let joining of [{sessionId: 's2', id: 2}, {sessionId: 's3', id: 3}, {sessionId: 's1-new', id: 1}]){
                let client = {sessionId: joining.sessionId};
                await RoomScene.prototype.createPlayerOnScene.call(room, client, {id: joining.id}, false);
            }
            this.assert.deepStrictEqual(
                [createdBodies, [players.s2.state, players.s3.state]],
                [
                    [['s2', 176, 144], ['s3', 208, 176], ['s1-new', 176, 176]],
                    [{x: 176, y: 144}, {x: 208, y: 176}]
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
            roomWorld.removeBodies = [body];
            roomWorld.addBody = () => true;
            let room = Object.assign(this.createArrivalRoom(roomWorld, 24), {
                activePlayerBySessionId: () => true,
                activatePlayer: () => true,
                savePlayerStats: async () => true,
                broadcast: (client, message) => broadcasts.push(message)
            });
            let reviveResult = await new Battle({events: {}}).revivePlayer(room, body, targetSchema, 'hp', {});
            this.assert.deepStrictEqual(
                [reviveResult, body.position, targetSchema.state, broadcasts],
                [true, [176, 144], {x: 176, y: 144}, [{act: GameConst.REVIVED, t: 'revived', x: 176, y: 144}]]
            );
        });
    }

}

module.exports.TestWorldArrivalFreePosition = TestWorldArrivalFreePosition;
