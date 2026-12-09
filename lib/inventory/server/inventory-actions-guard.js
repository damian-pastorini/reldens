/**
 *
 * Reldens - InventoryActionsGuard
 *
 * Refuses the inventory actions a player can not send in its state: a dead or disabled player can not use or equip an
 * item, a disabled player can not start or accept a player trade, and a dead player can only while
 * server/players/exchanges/allowWhileDead is on (exchangesAllowedWhileDead); a player with its inventory locked by an
 * open trade can not use or equip an item (the locked inventory would refuse the consumed quantity while the modifiers
 * apply, and an offered item would be equipped while it stays offered). The NPCs (trader shops included) refuse every
 * dead or disabled player whatever the config (NpcObject.executeMessageActions), so this config covers the player
 * trades only. A trade box close sent by a player is accepted only for the box of its started trade ("trade" plus the
 * partner session ID), so the close of an old trade box or of an invite box never ends the current trade.
 *
 */

const { InventoryConst } = require('../constants');

class InventoryActionsGuard
{

    /**
     * @param {boolean} exchangesAllowedWhileDead
     */
    constructor(exchangesAllowedWhileDead)
    {
        /** @type {boolean} */
        this.exchangesAllowedWhileDead = exchangesAllowedWhileDead;
    }

    /**
     * @param {string} act
     * @param {Object} playerSchema
     * @returns {boolean}
     */
    isRefusedForInactivePlayer(act, playerSchema)
    {
        let tradeActions = [InventoryConst.ACTIONS.TRADE_START, InventoryConst.ACTIONS.TRADE_ACCEPTED];
        return -1 !== [InventoryConst.ACTIONS.USE, InventoryConst.ACTIONS.EQUIP, ...tradeActions].indexOf(act)
            && (
                playerSchema.isDisabled()
                || (playerSchema.isDeath() && !(this.exchangesAllowedWhileDead && -1 !== tradeActions.indexOf(act)))
            );
    }

    /**
     * @param {string} act
     * @param {Object} playerSchema
     * @returns {boolean}
     */
    isRefusedWhileTrading(act, playerSchema)
    {
        return -1 !== [InventoryConst.ACTIONS.USE, InventoryConst.ACTIONS.EQUIP].indexOf(act)
            && true === playerSchema.inventory?.manager?.locked;
    }

    /**
     * @param {any} closedBoxId
     * @param {Object} playerSchema
     * @returns {boolean}
     */
    isRefusedTradeBoxClose(closedBoxId, playerSchema)
    {
        let tradeInventories = playerSchema.tradeInProgress?.inventories;
        return !tradeInventories?.A?.owner?.sessionId
            || !tradeInventories?.B?.owner?.sessionId
            || closedBoxId !== 'trade'+(
                playerSchema.sessionId === tradeInventories.A.owner.sessionId
                    ? tradeInventories.B.owner.sessionId
                    : tradeInventories.A.owner.sessionId
            );
    }

}

module.exports.InventoryActionsGuard = InventoryActionsGuard;
