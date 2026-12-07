/**
 *
 * Reldens - Test Player Death Equipped Items Drop
 *
 * Tests the droppable items picked on the player death: with server/players/drop/equippedItems on every droppable item
 * can drop, the equipped ones too, with it off the equipped items are never droppable, and an item that can not be
 * dropped is never picked. An inventory locked by an exchange kept open while dead (ISSUE #583) is unlocked by
 * cancelling its exchanges with server/players/drop/cancelsExchanges on, and drops nothing with it off or when the
 * cancel left it locked; nothing is cancelled with no droppable item or an unlocked inventory, and an item the
 * inventory refused to remove is never dropped (it would be dropped and kept at once).
 *
 */

const { BaseTest } = require('./base-test');
const { PlayerDeathSubscriber } = require('../lib/inventory/server/subscribers/player-death-subscriber');
const { sc } = require('@reldens/utils');

class TestPlayerDeathEquippedItemsDrop extends BaseTest
{

    createLockedDropSetup(dropCancelsExchanges, isLocked, isUnlockedByCancel, canBeDropped = true)
    {
        let setup = {removedKeys: [], cancelEvents: [], room: {roomId: 'room-1'}};
        setup.manager = {
            items: {potion: {key: 'potion', item_id: 2, canBeDropped, equipped: false}},
            locked: isLocked,
            removeItem: async (itemKey) => !setup.manager.locked && 0 < setup.removedKeys.push(itemKey)
        };
        setup.playerSchema = {player_id: 7, inventory: {manager: setup.manager}};
        setup.room.events = {
            emit: async (eventKey, eventData) => {
                setup.cancelEvents.push([eventKey, eventData.room.roomId, eventData.playerSchema.player_id]);
                setup.manager.locked = setup.manager.locked && !isUnlockedByCancel;
            }
        };
        setup.subscriber = new PlayerDeathSubscriber({getEntity: () => ({})}, true, dropCancelsExchanges);
        setup.subscriber.loadedAnimations = {2: {}};
        return setup;
    }

    async testALockedInventoryDropFollowsTheCancelsExchangesConfig()
    {
        await this.test('a locked inventory drop cancels the exchanges first with cancelsExchanges on and drops nothing with it off or a failed unlock (ISSUE #583)', async () => {
            let cancelled = [['reldens.cancelPlayerExchanges', 'room-1', 7]];
            let dropCases = [
                {cancels: true, isLocked: true, isUnlocked: true, cancelEvents: cancelled, isDropped: true},
                {cancels: true, isLocked: true, isUnlocked: false, cancelEvents: cancelled, isDropped: false},
                {cancels: false, isLocked: true, isUnlocked: true, cancelEvents: [], isDropped: false},
                {cancels: true, isLocked: false, isUnlocked: true, cancelEvents: [], isDropped: true},
                {cancels: false, isLocked: false, isUnlocked: true, cancelEvents: [], isDropped: true},
                {cancels: true, isLocked: true, isUnlocked: true, canBeDropped: false, cancelEvents: [], isDropped: false}
            ];
            for(let dropCase of dropCases){
                let setup = this.createLockedDropSetup(
                    dropCase.cancels,
                    dropCase.isLocked,
                    dropCase.isUnlocked,
                    sc.get(dropCase, 'canBeDropped', true)
                );
                let drops = await setup.subscriber.extractRandomDropItems(setup.playerSchema, 1, setup.room);
                let expectedDrops = dropCase.isDropped ? ['potion'] : [];
                this.assert.deepStrictEqual(
                    [drops.map(item => item.key), setup.removedKeys, setup.cancelEvents],
                    [expectedDrops, expectedDrops, dropCase.cancelEvents],
                    'Case: '+sc.toJsonString(dropCase)
                );
            }
        });
    }

    async testAnItemTheInventoryRefusesToRemoveIsNotDropped()
    {
        await this.test('an item the inventory refuses to remove is not dropped, so it is never dropped and kept at once (ISSUE #583)', async () => {
            let setup = this.createLockedDropSetup(true, false, true);
            setup.manager.removeItem = async () => false;
            let drops = await setup.subscriber.extractRandomDropItems(setup.playerSchema, 1, setup.room);
            this.assert.deepStrictEqual([drops, Object.keys(setup.manager.items)], [[], ['potion']]);
        });
    }

    createInventoryItems()
    {
        return {
            sword: {key: 'sword', item_id: 1, canBeDropped: true, equipped: true},
            potion: {key: 'potion', item_id: 2, canBeDropped: true, equipped: false},
            questItem: {key: 'questItem', item_id: 3, canBeDropped: false, equipped: false}
        };
    }

    async fetchDroppableKeys(dropEquippedItems)
    {
        return Object.keys(
            await (new PlayerDeathSubscriber({getEntity: () => ({})}, dropEquippedItems)).fetchDroppableItems(
                this.createInventoryItems()
            )
        );
    }

    async testTheEquippedItemsDropWhenEnabled()
    {
        await this.test('with the equipped items drop on the equipped and unequipped droppable items can drop', async () => {
            this.assert.deepStrictEqual(await this.fetchDroppableKeys(true), ['sword', 'potion']);
        });
    }

    async testADroppedEquippedItemIsRemovedFromTheInventory()
    {
        await this.test('a dropped equipped item is removed through the inventory, which unequips it first', async () => {
            let removedKeys = [];
            let sword = {key: 'sword', item_id: 1, canBeDropped: true, equipped: true};
            let manager = {items: {sword}, locked: false, removeItem: async (itemKey) => removedKeys.push(itemKey)};
            let subscriber = new PlayerDeathSubscriber({getEntity: () => ({})}, true);
            subscriber.loadedAnimations = {1: {}};
            let drops = await subscriber.extractRandomDropItems({inventory: {manager}}, 1);
            this.assert.deepStrictEqual([drops.map(item => item.key), removedKeys], [['sword'], ['sword']]);
        });
    }

    async testTheEquippedItemsAreKeptWhenDisabled()
    {
        await this.test('with the equipped items drop off only the unequipped droppable items can drop', async () => {
            this.assert.deepStrictEqual(await this.fetchDroppableKeys(false), ['potion']);
        });
    }

}

module.exports.TestPlayerDeathEquippedItemsDrop = TestPlayerDeathEquippedItemsDrop;
