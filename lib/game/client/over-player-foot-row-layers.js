/**
 *
 * Reldens - OverPlayerFootRowLayers
 *
 * Moves the tiles of an "over-player" map layer to one small layer for each foot row saved in the published map (see
 * OverPlayerFootRowsWriter). Every small layer has the depth of its foot row, so a character is drawn over the tree or
 * house tiles when its feet are lower than that row top plus the margin, and under them when it stands behind. The tiles
 * without a foot row stay in the original layer, drawn over every character. A small layer only covers the cells it
 * needs, a full map size layer for each row would create millions of empty tiles. Creating a layer makes it the current
 * one of the map, which is the one used to read the clicked tile, so the previous current layer is set again at the end.
 *
 */

const { GameConst } = require('../constants');
const { sc } = require('@reldens/utils');

class OverPlayerFootRowLayers
{

    /**
     * @param {Object} props
     * @param {Phaser.Tilemaps.Tilemap} props.map
     * @param {Array<Phaser.Tilemaps.Tileset>} props.tilesets
     * @param {number} props.margin
     */
    constructor(props)
    {
        /** @type {Phaser.Tilemaps.Tilemap} */
        this.map = props.map;
        /** @type {Array<Phaser.Tilemaps.Tileset>} */
        this.tilesets = props.tilesets;
        /** @type {number} */
        this.margin = props.margin;
    }

    /**
     * @param {Array<Phaser.Tilemaps.TilemapLayer>} overPlayerLayers
     * @returns {Array<Phaser.Tilemaps.TilemapLayer>}
     */
    create(overPlayerLayers)
    {
        let footRowLayers = [];
        let currentLayerIndex = this.map.currentLayerIndex;
        for(let overPlayerLayer of overPlayerLayers){
            footRowLayers.push(...this.splitLayerByFootRow(overPlayerLayer));
        }
        this.map.setLayer(currentLayerIndex);
        return footRowLayers;
    }

    /**
     * @param {Phaser.Tilemaps.TilemapLayer} overPlayerLayer
     * @returns {Array<Phaser.Tilemaps.TilemapLayer>}
     */
    splitLayerByFootRow(overPlayerLayer)
    {
        let footRowsProperty = sc.fetchByProperty(
            overPlayerLayer.layer.properties,
            'name',
            GameConst.MAP_FOOT_ROWS.PROPERTY
        );
        let footRows = sc.toJson(footRowsProperty?.value, {});
        let footRowLayers = [];
        for(let footRow of Object.keys(footRows)){
            let tiles = footRows[footRow].map(
                cell => overPlayerLayer.getTileAt(cell % this.map.width, Math.floor(cell / this.map.width))
            ).filter(tile => tile);
            if(0 === tiles.length){
                continue;
            }
            footRowLayers.push(this.moveTilesToFootRowLayer(overPlayerLayer, Number(footRow), tiles));
        }
        return footRowLayers;
    }

    /**
     * @param {Phaser.Tilemaps.TilemapLayer} overPlayerLayer
     * @param {number} footRow
     * @param {Array<Phaser.Tilemaps.Tile>} tiles
     * @returns {Phaser.Tilemaps.TilemapLayer}
     */
    moveTilesToFootRowLayer(overPlayerLayer, footRow, tiles)
    {
        let columns = tiles.map(tile => tile.x);
        let rows = tiles.map(tile => tile.y);
        let firstColumn = Math.min(...columns);
        let firstRow = Math.min(...rows);
        let footRowLayer = this.map.createBlankLayer(
            overPlayerLayer.layer.name+'-foot-row-'+footRow,
            this.tilesets,
            overPlayerLayer.x + firstColumn * this.map.tileWidth,
            overPlayerLayer.y + firstRow * this.map.tileHeight,
            Math.max(...columns) - firstColumn + 1,
            Math.max(...rows) - firstRow + 1
        );
        for(let tile of tiles){
            footRowLayer.putTileAt(tile, tile.x - firstColumn, tile.y - firstRow, false);
            overPlayerLayer.removeTileAt(tile.x, tile.y, false, false);
        }
        footRowLayer.setDepth(footRow * this.map.tileHeight + this.margin);
        return footRowLayer;
    }

}

module.exports.OverPlayerFootRowLayers = OverPlayerFootRowLayers;
