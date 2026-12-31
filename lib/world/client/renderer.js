/**
 *
 * Reldens - Renderer
 *
 * Renders the debug physics world visualization on an HTML canvas element.
 *
 */

const { WorldConst } = require('../constants');
const { Box } = require('p2');

class Renderer
{

    /**
     * @param {Object} scene
     * @param {boolean} showGrid
     */
    constructor(scene, showGrid)
    {
        /** @type {boolean} */
        this.showGrid = showGrid;
        // @TODO - BETA - Refactor this entire class.
        /** @type {Object} */
        this.scene = scene;
        /** @type {Object} */
        this.gameDom = scene.gameManager.gameDom;
        /** @type {Object} */
        this.world = scene.debugWorld;
        /** @type {HTMLCanvasElement|boolean} */
        this.canvasElement = false;
        /** @type {CanvasRenderingContext2D|boolean} */
        this.canvasContext = false;
    }

    fetchCanvasContext()
    {
        this.canvasContext = this.canvasElement.getContext('2d');
    }

    /**
     * @param {number} width
     * @param {number} height
     * @returns {void}
     */
    createCanvas(width, height)
    {
        this.canvasElement = this.gameDom.createElement('canvas');
        this.canvasElement.width = width;
        this.canvasElement.height = height;
        this.canvasElement.id = 'physicsCanvas';
        this.gameDom.getDocument().body.appendChild(this.canvasElement);
        this.fetchCanvasContext();
    }

    renderLoop()
    {
        // @TODO - BETA - Finish implementation to render all the objects movement.
        this.canvasContext.clearRect(0, 0, this.canvasElement.width, this.canvasElement.height);
        this.renderP2World();
        this.gameDom.getWindow().requestAnimationFrame(this.renderLoop.bind(this));
    }

    renderP2World()
    {
        let context = this.canvasContext;
        for(let i = 0; i < this.world.bodies.length; i++){
            let body = this.world.bodies[i];
            if(!body.isWall){
                continue;
            }
            let shape = body.shapes[0];
            context.fillStyle = '#2f7dde';
            context.strokeStyle = '#333333';
            if(shape instanceof Box){
                let x = body.position[0];
                let y = body.position[1];
                let width = shape.width;
                let height = shape.height;
                context.save();
                context.translate(x, y);
                context.rotate(body.angle);
                context.beginPath();
                context.rect(-width / 2, -height / 2, width, height);
                context.closePath();
                context.fill();
                context.stroke();
                context.restore();
            }
            context.closePath();
            context.fill();
            context.stroke();
        }
        if(this.showGrid){
            this.renderTilesGrid();
        }
        let textIndex = 0;
        for(let i = 0; i < this.world.bodies.length; i++){
            let body = this.world.bodies[i];
            if(!body.isWall){
                continue;
            }
            let shape = body.shapes[0];
            if(shape instanceof Box){
                let tileIndex = body.firstTileIndex || 0;
                context.fillStyle = '#000000';
                context.font = '9px Arial';
                let fullText = tileIndex.toString()+' / '+shape.width + ' / '+body.position[0];
                let x = body.position[0];
                let y = body.position[1];
                let textX = x - context.measureText(fullText).width / 2;
                let textY = y;
                context.textAlign = 'left';
                context.textBaseline = 'middle';
                context.fillText(fullText, textX, textY);
                textIndex++;
            }
        }
    }

    renderTilesGrid()
    {
        let map = this.scene.map;
        let gridWidth = map.width * map.tileWidth;
        let gridHeight = map.height * map.tileHeight;
        this.canvasContext.save();
        this.canvasContext.beginPath();
        for(let x = 0; x <= gridWidth; x += map.tileWidth){
            this.canvasContext.moveTo(x, 0);
            this.canvasContext.lineTo(x, gridHeight);
        }
        for(let y = 0; y <= gridHeight; y += map.tileHeight){
            this.canvasContext.moveTo(0, y);
            this.canvasContext.lineTo(gridWidth, y);
        }
        this.canvasContext.strokeStyle = WorldConst.DEBUG_GRID.DARK_COLOR;
        this.canvasContext.lineWidth = WorldConst.DEBUG_GRID.DARK_WIDTH;
        this.canvasContext.stroke();
        this.canvasContext.strokeStyle = WorldConst.DEBUG_GRID.LIGHT_COLOR;
        this.canvasContext.lineWidth = WorldConst.DEBUG_GRID.LIGHT_WIDTH;
        this.canvasContext.stroke();
        this.canvasContext.restore();
    }

    debugWorld()
    {
        this.gameDom.getElement('.wrapper').style.display = 'none';
        this.createCanvas(
            this.scene.map.width * this.scene.map.tileWidth,
            this.scene.map.height * this.scene.map.tileHeight
        );
        this.renderP2World();
    }

}

module.exports.Renderer = Renderer;
