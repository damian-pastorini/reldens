/**
 *
 * Reldens - Test Inventory Trash Equipped
 *
 * Tests the trash message with the inventory manager stubbed: an equipped item is removed through the inventory manager
 * (the @reldens/items-system Inventory removeItem unequips it before the removal); with the inventory locked by a trade
 * the item stays equipped and its removal is refused by the manager; an unequipped item is only removed; and the trash
 * message is handled only once the removal (its unequip and its storage delete, awaited by the real removeItem) ended,
 * and a removal that fails (a rejected storage delete) is logged and answered false, never left as an unhandled
 * rejection that shuts the game server down (ISSUE #614).
 *
 */

const timersPromises = require('timers/promises');
const { BaseTest } = require('./base-test');
const { InventoryMessageActions } = require('../lib/inventory/server/message-actions');
const { InventoryConst } = require('../lib/inventory/constants');
const { ErrorManager, Logger } = require('@reldens/utils');

class TestInventoryTrashEquipped extends BaseTest
{

    createPlayer(isEquipped, isLocked)
    {
        let trashSteps = [];
        let item = {equipped: isEquipped, pendingGrowth: Promise.resolve(true)};
        item.unequip = async () => {
            trashSteps.push('unequip');
            item.equipped = false;
        };
        let manager = {items: {'axe-1': item}, locked: isLocked};
        manager.removeItem = async (itemKey) => {
            trashSteps.push(manager.locked ? 'refused '+itemKey : 'removed '+itemKey);
            return !manager.locked;
        };
        return {item, trashSteps, playerSchema: {
            player_id: 1,
            inventory: {manager},
            isDeath: () => false,
            isDisabled: () => false
        }};
    }

    async trashItem(player)
    {
        return await new InventoryMessageActions().executeMessageActions(
            {},
            {act: InventoryConst.ACTIONS.REMOVE, 'idx': 'axe-1'},
            {},
            player.playerSchema
        );
    }

    async testATrashedEquippedItemIsRemovedThroughTheInventory()
    {
        await this.test('a trashed equipped item is removed through the inventory manager', async () => {
            let player = this.createPlayer(true, false);
            await this.trashItem(player);
            this.assert.deepStrictEqual(player.trashSteps, ['removed axe-1']);
        });
    }

    async testALockedInventoryKeepsTheItemEquipped()
    {
        await this.test('a trash with the inventory locked keeps the item equipped and is refused', async () => {
            let player = this.createPlayer(true, true);
            await this.trashItem(player);
            this.assert.deepStrictEqual(player.trashSteps, ['refused axe-1']);
            this.assert.strictEqual(player.item.equipped, true);
        });
    }

    async testATrashedUnequippedItemIsOnlyRemoved()
    {
        await this.test('a trashed unequipped item is only removed', async () => {
            let player = this.createPlayer(false, false);
            await this.trashItem(player);
            this.assert.deepStrictEqual(player.trashSteps, ['removed axe-1']);
        });
    }

    async testTheTrashIsHandledOnceTheRemovalEnded()
    {
        await this.test('the trash message is handled once the item removal ended', async () => {
            let player = this.createPlayer(false, false);
            player.playerSchema.inventory.manager.removeItem = async (itemKey) => {
                await timersPromises.setImmediate();
                player.trashSteps.push('removed '+itemKey);
                return true;
            };
            await this.trashItem(player);
            this.assert.deepStrictEqual(player.trashSteps, ['removed axe-1']);
        });
    }

    async testAFailedRemovalIsLoggedAndRefused()
    {
        await this.test('a trash whose storage delete fails logs the error and answers false (ISSUE #614)', async () => {
            let player = this.createPlayer(false, false);
            player.playerSchema.inventory.manager.removeItem = async () => {
                await timersPromises.setImmediate();
                return ErrorManager.error('E2E storage delete failed.');
            };
            let loggerError = Logger.error;
            let loggedErrors = [];
            Logger.error = (...logArguments) => loggedErrors.push(logArguments);
            let trashResult = await this.trashItem(player);
            Logger.error = loggerError;
            this.assert.deepStrictEqual(
                [trashResult, loggedErrors],
                [false, [['Remove item error.', 1, 'axe-1', 'E2E storage delete failed.']]]
            );
        });
    }

}

module.exports.TestInventoryTrashEquipped = TestInventoryTrashEquipped;
