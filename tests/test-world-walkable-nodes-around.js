/**
 *
 * Reldens - Test World Walkable Nodes Around
 *
 * Tests the walkable nodes around a body (the death drops positions, taken from the end) on a real path finder grid:
 * the tile comes from the body position on the path finder world, so a dead player body already removed from the world
 * and a body that walked after its last automatic move get the nodes around the tile they stand on, in the grid order
 * (the tile, up, right, down, left, then the diagonals up left, up right, down right, down left); the blocked tiles are
 * skipped, a diagonal tile is returned only when both adjoining tiles are walkable (never across a wall corner), a body
 * on the first map tile (0,0) gets the nodes inside the map, and a missing body or path finder gives no nodes.
 *
 */

const { RandomMovementBaseTest } = require('./fixtures/random-movement-base-test');
const { WorldWalkableNodesAroundProvider } = require('../lib/world/server/world-walkable-nodes-around-provider');

class TestWorldWalkableNodesAround extends RandomMovementBaseTest
{

    openOffsets = [[0, 0], [0, -1], [1, 0], [0, 1], [-1, 0], [-1, -1], [1, -1], [1, 1], [-1, 1]];

    tileCenter(tile)
    {
        return tile * this.tileSize + this.tileSize / 2;
    }

    nodesAround(column, row, offsets)
    {
        let nodes = [];
        for(let offset of offsets){
            nodes.push({x: this.tileCenter(column + offset[0]), y: this.tileCenter(row + offset[1])});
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
                this.nodesAround(this.originalTile, this.originalTile, this.openOffsets)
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
                this.nodesAround(walkedTile, walkedTile, this.openOffsets)
            );
            this.assert.deepStrictEqual([body.currentCol, body.currentRow], [this.originalTile, this.originalTile]);
        });
    }

    async testBodyPathFinderSkipsTheBlockedTiles()
    {
        await this.test('a body with no given path finder uses its world path finder and skips the blocked tiles', async () => {
            let body = this.bodyBuilder.build();
            let tile = this.originalTile;
            body.world.pathFinder.grid.setWalkableAt(tile + 1, tile + 1, false);
            this.assert.deepStrictEqual(
                WorldWalkableNodesAroundProvider.generateWalkableNodesAround(body),
                this.nodesAround(tile, tile, [[0, 0], [0, -1], [1, 0], [0, 1], [-1, 0], [-1, -1], [1, -1], [-1, 1]])
            );
        });
    }

    async testADiagonalTileNeedsBothAdjoiningTilesWalkable()
    {
        await this.test('a diagonal tile with both adjoining tiles closed or one of them closed is never returned, a diagonal tile with both adjoining tiles walkable is returned', async () => {
            let body = this.bodyBuilder.build();
            let tile = this.originalTile;
            body.world.pathFinder.grid.setWalkableAt(tile, tile - 1, false);
            body.world.pathFinder.grid.setWalkableAt(tile + 1, tile, false);
            this.assert.deepStrictEqual(
                WorldWalkableNodesAroundProvider.generateWalkableNodesAround(body),
                this.nodesAround(tile, tile, [[0, 0], [0, 1], [-1, 0], [-1, 1]])
            );
        });
    }

    async testFirstMapTileGetsItsNodesInsideTheMap()
    {
        await this.test('a body on the first map tile (0,0) gets its walkable nodes inside the map, the tiles outside are skipped', async () => {
            let body = this.bodyBuilder.build();
            body.position = [this.tileCenter(0), this.tileCenter(0)];
            this.assert.deepStrictEqual(
                WorldWalkableNodesAroundProvider.generateWalkableNodesAround(body, body.world.pathFinder),
                this.nodesAround(0, 0, [[0, 0], [1, 0], [0, 1], [1, 1]])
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

}

module.exports.TestWorldWalkableNodesAround = TestWorldWalkableNodesAround;
