/**
 *
 * Reldens - OverPlayerFootRowsWriter
 *
 * Post-merge transform for published room maps. Saves in every "over-player" layer the map row where each one of its
 * tiles stands on the ground (its foot row), so the client draws the characters in front of a tree or a house when they
 * are in front of it and under its tiles only when they are behind. The foot of a tile is the last row of the first
 * group of "collisions" tiles of its element at or under it in its own column, or the lowest "collisions" row of the
 * element when its column has none. The elements without "collisions" tiles have no foot: they are always drawn over the
 * characters. The rows are saved as a layer property, a JSON string with the map cells of every foot row.
 *
 */

const { GameConst } = require('../../game/constants');
const { sc } = require('@reldens/utils');

class OverPlayerFootRowsWriter
{

    /**
     * @param {Object} mapJson
     * @param {Object} mapElements
     * @returns {Object}
     */
    apply(mapJson, mapElements)
    {
        let overPlayerLayers = mapJson.layers.filter(
            layer => 'tilelayer' === layer.type && -1 !== layer.name.indexOf('over-player')
        ).map(layer => ({layer, savedCells: new Set(), footRows: {}}));
        for(let element of mapElements.elements){
            this.saveElementFootRows(element, overPlayerLayers, mapJson.width);
        }
        for(let overPlayerLayer of overPlayerLayers){
            if(0 === overPlayerLayer.savedCells.size){
                continue;
            }
            overPlayerLayer.layer.properties = [
                ...sc.get(overPlayerLayer.layer, 'properties', []),
                {
                    name: GameConst.MAP_FOOT_ROWS.PROPERTY,
                    type: 'string',
                    value: sc.toJsonString(overPlayerLayer.footRows)
                }
            ];
        }
        return mapJson;
    }

    /**
     * @param {Object} element
     * @param {Array<Object>} overPlayerLayers
     * @param {number} mapWidth
     * @returns {boolean}
     */
    saveElementFootRows(element, overPlayerLayers, mapWidth)
    {
        let collisionTiles = element.layers.filter(layer => 'collisions' === layer.type).flatMap(layer => layer.tiles);
        if(0 === collisionTiles.length){
            return false;
        }
        let overPlayerTiles = element.layers.filter(
            layer => -1 !== layer.type.indexOf('over-player')
        ).flatMap(layer => layer.tiles);
        for(let tile of overPlayerTiles){
            let cell = tile.row * mapWidth + tile.col;
            let overPlayerLayer = overPlayerLayers.find(
                layerData => tile.gid === layerData.layer.data[cell] && !layerData.savedCells.has(cell)
            );
            if(!overPlayerLayer){
                continue;
            }
            let footRow = this.fetchFootRow(tile, collisionTiles);
            if(!sc.hasOwn(overPlayerLayer.footRows, footRow)){
                overPlayerLayer.footRows[footRow] = [];
            }
            overPlayerLayer.footRows[footRow].push(cell);
            overPlayerLayer.savedCells.add(cell);
        }
        return true;
    }

    /**
     * @param {Object} tile
     * @param {Array<Object>} collisionTiles
     * @returns {number}
     */
    fetchFootRow(tile, collisionTiles)
    {
        let columnRows = collisionTiles.filter(
            collisionTile => tile.col === collisionTile.col && tile.row <= collisionTile.row
        ).map(collisionTile => collisionTile.row).sort((rowA, rowB) => rowA - rowB);
        if(0 === columnRows.length){
            return Math.max(...collisionTiles.map(collisionTile => collisionTile.row));
        }
        return columnRows.find((row, index) => row + 1 !== columnRows[index + 1]);
    }

}

module.exports.OverPlayerFootRowsWriter = OverPlayerFootRowsWriter;
