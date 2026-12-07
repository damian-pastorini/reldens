/**
 *
 * Reldens - Test Inventory Item Use Target
 *
 * Tests the item use target: the server uses the item with the player that sent the use message as its target (the
 * items server broadcasts that target sessionId with the executing item) and answers false for a failed use, a
 * missing or a not usable item; a used heal potion over the real items manager, StorageObserver and ModelsManager
 * stores its owner once with the applied heal: on the executed item when its quantity is saved, and with the failed
 * decrease act when the quantity save, a quantity listener or the remove of the last unit fails (no executed item, the
 * use answered false and logged, ISSUE #621); and the client plays an item animation that
 * starts on the target on the sprite of the broadcast target sessionId, and on its own player when the item does not
 * start on the target or the message carries no target.
 *
 */

const { BaseTest } = require('./base-test');
const { InventoryMessageActions } = require('../lib/inventory/server/message-actions');
const { InventoryReceiver } = require('../lib/inventory/client/inventory-receiver');
const { InventoryConst } = require('../lib/inventory/constants');
const { StorageObserver } = require('../lib/inventory/server/storage-observer');
const { ModelsManager } = require('../lib/inventory/server/models-manager');
const { ItemsFactory } = require('../lib/inventory/server/items-factory');
const { LoggerOutputCapture } = require('./fixtures/logger-output-capture');
const { ItemsManager, ItemsDataGenerator, ItemsConst, ItemsEvents } = require('@reldens/items-system');
const { EventsManager, Logger } = require('@reldens/utils');

class TestInventoryItemUseTarget extends BaseTest
{

    async testTheUsedItemTargetsThePlayerThatUsedIt()
    {
        await this.test('the used item gets the player that sent the use message as its target', async () => {
            let useTargets = [];
            let playerSchema = {
                player_id: 1,
                isDeath: () => false,
                isDisabled: () => false,
                inventory: {manager: {items: {potion: {use: async (target) => useTargets.push(target)}}}}
            };
            let data = {act: InventoryConst.ACTIONS.USE, 'idx': 'potion'};
            let result = await new InventoryMessageActions(false).executeMessageActions({}, data, {}, playerSchema);
            this.assert.deepStrictEqual([result, useTargets], [true, [playerSchema]]);
        });
    }

    async testAFailedItemUseIsAnsweredFalse()
    {
        await this.test('an item use that fails, a missing or a not usable item is answered false and never rejects', async () => {
            let items = {potion: {use: () => Promise.reject({message: 'Storage.'})}, stone: {}};
            let playerSchema = {player_id: 1, isDeath: () => false, isDisabled: () => false, inventory: {manager: {items}}};
            let results = [];
            for(let itemKey of ['potion', 'stone', 'missing']){
                results.push(await new InventoryMessageActions(false).executeMessageActions(
                    {},
                    {act: InventoryConst.ACTIONS.USE, 'idx': itemKey},
                    {},
                    playerSchema
                ));
            }
            this.assert.deepStrictEqual(results, [false, false, false]);
        });
    }

    failWhenSet(failure)
    {
        if(failure){
            throw failure;
        }
        return true;
    }

    recordRepositoryCall(setup, failure, repositoryCall)
    {
        setup.repositoryCalls.push(repositoryCall);
        this.failWhenSet(failure);
        return 1;
    }

    async createStoredPotionSetup(potionQty, failures)
    {
        let setup = {persistedData: [], repositoryCalls: [], executedItems: []};
        let repository = {
            updateById: async (id, data) => this.recordRepositoryCall(setup, failures.updateById, ['updateById', id, data]),
            deleteById: async (id) => this.recordRepositoryCall(setup, failures.deleteById, ['deleteById', id])
        };
        setup.owner = {id: 7, player_id: 7, stats: {hp: 50}, isDeath: () => false, isDisabled: () => false};
        setup.owner.persistData = async (params) => setup.persistedData.push(
            [params.act, params.item.key, setup.owner.stats.hp]
        );
        let itemsModelData = ItemsDataGenerator.itemsListMappedData({}, [{
            id: 13,
            key: 'heal_potion',
            type: ItemsConst.TYPES.SINGLE_USABLE,
            group_id: 1,
            label: 'Heal Potion stack',
            related_items_item_modifiers: [
                {id: 6, item_id: 13, key: 'hp', property_key: 'stats/hp', operation: 1, value: '10'}
            ]
        }]);
        let manager = new ItemsManager({owner: setup.owner, itemsModelData, eventsManager: new EventsManager()});
        let modelsManager = new ModelsManager({dataServer: {initialized: true, entityManager: {get: () => repository}}});
        new StorageObserver(manager, modelsManager).listenEvents();
        manager.listenEvent(
            ItemsEvents.MODIFY_ITEM_QTY,
            () => this.failWhenSet(failures.qtyListener),
            'failingQtyListener'
        );
        manager.events.on(manager.eventFullName(ItemsEvents.EXECUTED_ITEM), (item) => setup.executedItems.push(item.key));
        setup.potion = manager.createItemInstance('heal_potion', potionQty);
        setup.potion.id = 30;
        ItemsFactory.isolateModifiers(setup.potion, setup.owner);
        await manager.setItems({[setup.potion.getInventoryId()]: setup.potion});
        setup.owner.inventory = {manager};
        return setup;
    }

    async usePotion(setup)
    {
        return [
            (await LoggerOutputCapture.capture(Logger.logLevels.error, async () => {
                setup.result = await new InventoryMessageActions(false).executeMessageActions(
                    {},
                    {act: InventoryConst.ACTIONS.USE, 'idx': setup.potion.getInventoryId()},
                    {},
                    setup.owner
                );
            })).includes('Use item error.'),
            setup.result,
            setup.persistedData,
            setup.repositoryCalls,
            setup.executedItems
        ];
    }

    async testAFailedUsedUnitDecreaseStoresTheAppliedModifiersOnce()
    {
        await this.test('a used unit whose quantity save, quantity listener or remove fails stores its owner once with the applied heal, keeps the item and answers false (ISSUE #621)', async () => {
            let decreaseError = new Error('Used unit decrease failed.');
            let failedAct = ItemsEvents.EXECUTED_ITEM_QTY_DECREASE_FAILED;
            let failedCases = [
                [2, {updateById: decreaseError}, [['updateById', 30, {qty: 1}]]],
                [2, {qtyListener: decreaseError}, [['updateById', 30, {qty: 1}]]],
                [1, {deleteById: decreaseError}, [['updateById', 30, {qty: 0}], ['deleteById', 30]]]
            ];
            for(let failedCase of failedCases){
                this.assert.deepStrictEqual(
                    await this.usePotion(await this.createStoredPotionSetup(failedCase[0], failedCase[1])),
                    [true, false, [[failedAct, 'heal_potion', 60]], failedCase[2], []]
                );
            }
        });
    }

    async testAUsedUnitDecreaseStoresTheOwnerOnceOnTheExecutedItem()
    {
        await this.test('a used unit with its quantity saved stores its owner once on the executed item with the applied heal (ISSUE #621)', async () => {
            let setup = await this.createStoredPotionSetup(2, {});
            this.assert.deepStrictEqual(
                await this.usePotion(setup),
                [false, true, [[ItemsEvents.EXECUTED_ITEM, 'heal_potion', 60]], [['updateById', 30, {qty: 1}]], ['heal_potion']]
            );
        });
    }

    async testTheAnimationStartsOnTheBroadcastTargetSession()
    {
        await this.test('the animation that starts on the target uses the broadcast target sessionId', async () => {
            let extractTargetId = InventoryReceiver.prototype.extractTargetId;
            let currentScene = {player: {playerId: 'own-session'}};
            let onTargetItem = {animationData: {startsOnTarget: true}};
            let onOwnerItem = {animationData: {}};
            this.assert.deepStrictEqual(
                [
                    extractTargetId(onTargetItem, {target: {sessionId: 'user-session'}}, currentScene),
                    extractTargetId(onTargetItem, {target: {}}, currentScene),
                    extractTargetId(onOwnerItem, {target: {sessionId: 'user-session'}}, currentScene),
                    extractTargetId(onTargetItem, {target: {}}, {})
                ],
                ['user-session', 'own-session', 'own-session', false]
            );
        });
    }

}

module.exports.TestInventoryItemUseTarget = TestInventoryItemUseTarget;
