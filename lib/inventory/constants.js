/**
 *
 * Reldens - InventoryConst
 *
 */

let prefix = 'ivp'

module.exports.InventoryConst = {
    INVENTORY_ITEMS: 'inventory-items',
    INVENTORY_OPEN: 'inventory-open',
    INVENTORY_CLOSE: 'inventory-close',
    EQUIPMENT_ITEMS: 'equipment-items',
    EQUIPMENT_CLOSE: 'equipment-close',
    EQUIPMENT_OPEN: 'equipment-open',
    ANIMATION_KEY_PREFIX: 'aK_',
    GROUP_BUCKET: '/assets/custom/groups',
    ACTIONS: {
        PREFIX: prefix,
        REMOVE: prefix+'Rm',
        USE: prefix+'Use',
        EQUIP: prefix+'Eqi',
        TRADE_START: prefix+'tStart',
        TRADE_ACCEPTED: prefix+'tAccepted',
        TRADE_SHOW: prefix+'tShow',
        TRADE_ACTION: prefix+'tAction'
    },
    SNIPPETS: {
        ITEM_LEVEL: 'items.growth.level',
        ITEM_REACHED_LEVEL: 'items.growth.reachedLevel'
    },
    MESSAGE: {
        DATA_VALUES: {
            NAMESPACE: 'items'
        }
    },
    EXCHANGES: {
        CONFIG_PATHS: {
            ALLOW_WHILE_DEAD: 'server/players/exchanges/allowWhileDead',
            REVIVE_OPTION_CANCELS: 'server/players/exchanges/reviveOptionCancels'
        },
        DEFAULTS: {
            ALLOW_WHILE_DEAD: false,
            REVIVE_OPTION_CANCELS: true
        }
    },
    DROP: {
        CONFIG_PATHS: {
            CANCELS_EXCHANGES: 'server/players/drop/cancelsExchanges'
        },
        DEFAULTS: {
            CANCELS_EXCHANGES: true
        }
    },
    CONSUMED_ITEM_QTY: 1
};
