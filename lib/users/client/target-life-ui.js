/**
 *
 * Reldens - TargetLifeUi
 *
 * Shows the targeted enemy life points (current / total) in the target box, below its name, when the enemies life
 * bars are enabled and the targeted enemy bar can be drawn; the line follows every life bar update of that enemy.
 *
 */

const { UsersConst } = require('../constants');
const { ObjectsConst } = require('../../objects/constants');
const { ObjectsHandler } = require('./objects-handler');

/**
 * @typedef {import('./lifebar-ui').LifebarUi} LifebarUi
 */
class TargetLifeUi
{

    /**
     * @param {Object} props
     * @param {LifebarUi} props.lifeBarUi
     */
    constructor(props)
    {
        /** @type {LifebarUi} */
        this.lifeBarUi = props.lifeBarUi;
    }

    /**
     * @param {Object} uiScene
     * @returns {boolean}
     */
    preloadTemplate(uiScene)
    {
        if(!this.lifeBarUi.barConfig.showEnemies){
            return false;
        }
        uiScene.load.html(UsersConst.TARGET_LIFE.TEMPLATE_KEY, UsersConst.TARGET_LIFE.TEMPLATE_PATH);
        return true;
    }

    /**
     * @param {Object} target
     * @returns {boolean}
     */
    showTargetLife(target)
    {
        let gameManager = this.lifeBarUi.gameManager;
        gameManager.gameDom.removeElement(UsersConst.TARGET_LIFE.SELECTOR);
        if(ObjectsConst.TYPE_OBJECT !== target?.type){
            return false;
        }
        let lifeData = this.lifeBarUi.lifeDataByKey[target.id];
        let lifeTemplate = gameManager.gameEngine.uiScene.cache.html.get(UsersConst.TARGET_LIFE.TEMPLATE_KEY);
        if(
            !this.lifeBarUi.barConfig.showEnemies
            || !lifeData
            || !lifeTemplate
            || !ObjectsHandler.isValidToDraw(this.lifeBarUi.getObjectByKey(target.id), target.id, this.lifeBarUi)
        ){
            return false;
        }
        return Boolean(gameManager.gameDom.appendToElement(
            UsersConst.TARGET_LIFE.CONTAINER_SELECTOR,
            gameManager.gameEngine.parseTemplate(lifeTemplate, {
                currentValue: lifeData[this.lifeBarUi.barPropertyValue()],
                totalValue: lifeData[this.lifeBarUi.barPropertyTotal()]
            })
        ));
    }

    /**
     * @param {string} objectKey
     * @returns {boolean}
     */
    updateTargetLife(objectKey)
    {
        return objectKey === this.lifeBarUi.getCurrentTargetId()
            && this.showTargetLife(this.lifeBarUi.gameManager.getCurrentPlayer().currentTarget);
    }

}

module.exports.TargetLifeUi = TargetLifeUi;
