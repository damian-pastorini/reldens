/**
 *
 * Reldens - MinimapNpcsMarkers
 *
 * Shows the NPCs of the scene as markers on the minimap image. An object with "showOnMinimap" in its client_params
 * follows it (true shows any object, false hides it), the others follow the "showNpcs" option of the room: on, the
 * objects with the NPC or trader client type get one (the teleport and timing objects are NPC objects too), never the
 * enemies. On every frame each marker follows the position of its object scaled to the image and copies the visibility
 * of its sprite, a marker is created for an object added later and removed when its object leaves the scene. Only the
 * minimap camera draws them, below the player marker. The minimap creates one instance when its "showNpcs" option or the
 * "showOnMinimap" of any object of the room is on, and destroys it with the map.
 *
 */

const { ObjectsConst } = require('../../objects/constants');
const { sc } = require('@reldens/utils');

/**
 * @typedef {import('./scene-dynamic').SceneDynamic} SceneDynamic
 * @typedef {import('phaser').GameObjects.Arc} Arc
 *
 * @typedef {object} MinimapNpcsMarkersProps
 * @property {SceneDynamic} scene
 * @property {{x: number, y: number}} mapOrigin
 * @property {number} mapScale
 * @property {Arc} playerMarker
 * @property {boolean} showNpcs
 * @property {number} radius
 * @property {number} color
 */
class MinimapNpcsMarkers
{

    /** @param {MinimapNpcsMarkersProps} props */
    constructor(props)
    {
        /** @type {SceneDynamic} */
        this.scene = props.scene;
        /** @type {{x: number, y: number}} */
        this.mapOrigin = props.mapOrigin;
        /** @type {number} */
        this.mapScale = props.mapScale;
        /** @type {Arc} */
        this.playerMarker = props.playerMarker;
        /** @type {boolean} */
        this.showNpcs = props.showNpcs;
        /** @type {number} */
        this.radius = props.radius;
        /** @type {number} */
        this.color = props.color;
        /** @type {Array<string>} */
        this.npcsTypes = [ObjectsConst.TYPE_NPC, ObjectsConst.TYPE_TRADER];
        /** @type {Object<string, Arc>} */
        this.markers = {};
        /** @type {Function} */
        this.updateMarkersListener = () => this.updateMarkers();
    }

    listenUpdates()
    {
        this.updateMarkers();
        this.scene.events.on('update', this.updateMarkersListener);
    }

    updateMarkers()
    {
        let objectsAnimations = this.scene.objectsAnimations;
        for(let objectKey of Object.keys(this.markers)){
            if(!sc.hasOwn(objectsAnimations, objectKey)){
                this.markers[objectKey].destroy();
                delete this.markers[objectKey];
            }
        }
        for(let objectKey of Object.keys(objectsAnimations)){
            this.updateMarker(objectKey, objectsAnimations[objectKey]);
        }
    }

    /**
     * @param {string} objectKey
     * @param {Object} objectAnimation
     * @returns {boolean}
     */
    updateMarker(objectKey, objectAnimation)
    {
        let isShown = sc.get(objectAnimation, 'showOnMinimap', null);
        if(null === isShown){
            isShown = this.showNpcs && -1 !== this.npcsTypes.indexOf(objectAnimation.type);
        }
        if(!objectAnimation.sceneSprite || !isShown){
            return false;
        }
        if(!sc.hasOwn(this.markers, objectKey)){
            this.markers[objectKey] = this.scene.add.circle(0, 0, this.radius, this.color);
            this.scene.children.moveBelow(this.markers[objectKey], this.playerMarker);
            this.scene.cameras.main.ignore(this.markers[objectKey]);
        }
        this.markers[objectKey].setPosition(
            this.mapOrigin.x + objectAnimation.x * this.mapScale,
            this.mapOrigin.y + objectAnimation.y * this.mapScale
        );
        this.markers[objectKey].setVisible(objectAnimation.sceneSprite.visible);
        return true;
    }

    destroy()
    {
        this.scene.events.off('update', this.updateMarkersListener);
        for(let objectKey of Object.keys(this.markers)){
            this.markers[objectKey].destroy();
        }
        this.markers = {};
    }

}

module.exports.MinimapNpcsMarkers = MinimapNpcsMarkers;
