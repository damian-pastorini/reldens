/**
 *
 * Reldens - UiBoxesBuilder
 *
 * Builds the UI scene of the UI boxes tests: every DOM element (a dialog box, a container, a button) is one login form
 * element stub kept by its ID, cache key or selector, so the button a box listens to is the one the test clicks; the
 * game manager events record each event emitted (the box reldens.openUI and reldens.closeUI) with its data, and the
 * active scene holds a minimap with its camera.
 *
 */

const { LoginFormStubsBuilder } = require('./login-form-stubs-builder');
const { sc } = require('@reldens/utils');

class UiBoxesBuilder
{

    constructor()
    {
        /** @type {Object<string, Object>} */
        this.elements = {};
        /** @type {Array<Array<*>>} */
        this.notifications = [];
        /** @type {Object} */
        this.minimap = {minimapCamera: {setVisible: () => true}, circle: false, alignToCloseButton: () => true};
    }

    /**
     * @param {string} elementKey
     * @returns {Object}
     */
    fetchElement(elementKey)
    {
        if(!sc.hasOwn(this.elements, elementKey)){
            this.elements[elementKey] = this.createElement(elementKey);
        }
        return this.elements[elementKey];
    }

    /**
     * @param {string} elementKey
     * @returns {Object}
     */
    createElement(elementKey)
    {
        let element = LoginFormStubsBuilder.createElement({id: elementKey, style: {}, node: {}});
        Object.assign(element, {
            getChildByProperty: (property, childKey) => this.fetchElement(childKey),
            setDepth: () => element,
            getBoundingClientRect: () => ({left: 0, top: 0})
        });
        return element;
    }

    /**
     * @returns {Object}
     */
    createUiScene()
    {
        return {
            gameManager: {
                gameDom: {getElement: (selector) => this.fetchElement(selector), appendToElement: () => true},
                events: {
                    on: () => true,
                    emit: (eventName, uiEventData) => this.notifications.push([eventName, uiEventData])
                },
                activeRoomEvents: {send: () => true},
                isMinimapOpen: false,
                getActiveScene: () => ({minimap: this.minimap})
            },
            elementsUi: {},
            add: {dom: () => ({createFromCache: (cacheKey) => this.fetchElement(cacheKey)})},
            cache: {html: {get: (templateKey) => templateKey}},
            getUiConfig: () => ({enabled: true, uiX: 0, uiY: 0}),
            game: {canvas: {getBoundingClientRect: () => ({left: 0, top: 0})}},
            scale: {width: 800}
        };
    }

    /**
     * @param {Object} box
     * @param {string} openButtonKey
     * @param {string} closeButtonKey
     * @returns {Array<*>}
     */
    clickOpenAndClose(box, openButtonKey, closeButtonKey)
    {
        this.fetchElement(openButtonKey).listeners.click();
        this.fetchElement(closeButtonKey).listeners.click();
        return [
            this.notifications.map((notification) => [notification[0], Object.keys(notification[1])]),
            this.notifications.every((notification) => box === notification[1].ui)
        ];
    }

}

module.exports.UiBoxesBuilder = UiBoxesBuilder;
