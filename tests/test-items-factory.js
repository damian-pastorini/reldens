/**
 *
 * Reldens - Test Items Factory
 *
 */

const { BaseTest } = require('./base-test');
const { ItemsFactory } = require('../lib/inventory/server/items-factory');
const { StorageObserver } = require('../lib/inventory/server/storage-observer');
const { TraderObject } = require('../lib/objects/server/object/type/trader-object');
const { ItemsManager, ItemsDataGenerator, ItemsEvents, ItemsConst } = require('@reldens/items-system');
const { ModifierConst } = require('@reldens/modifiers');
const { EventsManager } = require('@reldens/utils');

class TestItemsFactory extends BaseTest
{

    createGrowingSwordModelData()
    {
        return ItemsDataGenerator.itemsListMappedData({}, [{
            id: 12,
            key: 'growing_sword',
            type: 1,
            group_id: 1,
            label: 'Growing Sword',
            related_items_item_modifiers: [
                {id: 6, item_id: 12, key: 'atk', property_key: 'stats/atk', operation: 1, value: '10'}
            ]
        }]);
    }

    createOwnerItem(ownerId, itemsModelData, eventsManager)
    {
        let owner = {id: ownerId, stats: {atk: 100}};
        let manager = new ItemsManager({owner, itemsModelData, eventsManager});
        let item = manager.createItemInstance('growing_sword');
        ItemsFactory.isolateModifiers(item, owner);
        return {owner, item};
    }

    async testEveryNewItemModifiesOnlyItsOwner()
    {
        await this.test('a new item modifies only its own owner when equipped', async () => {
            let itemsModelData = this.createGrowingSwordModelData();
            let eventsManager = new EventsManager();
            let firstOwnerItem = this.createOwnerItem(1, itemsModelData, eventsManager);
            let secondOwnerItem = this.createOwnerItem(2, itemsModelData, eventsManager);
            await firstOwnerItem.item.equip();
            this.assert.strictEqual(firstOwnerItem.owner.stats.atk, 110);
            this.assert.strictEqual(secondOwnerItem.owner.stats.atk, 100);
        });
    }

    async testLoadedItemsKeepTheirDisplayData()
    {
        await this.test('a loaded item keeps its modifiers display and a zero growth level', async () => {
            let owner = {id: 1, stats: {atk: 100}};
            let manager = new ItemsManager({owner, itemsModelData: {}, eventsManager: new EventsManager()});
            let itemModel = {
                id: 30,
                qty: 1,
                is_active: 0,
                related_items_item: {
                    id: 12,
                    key: 'growing_sword',
                    type: 1,
                    label: 'Growing Sword',
                    related_items_item_modifiers: [
                        {id: 6, item_id: 12, key: 'atk', property_key: 'stats/atk', operation: 1, value: '10'}
                    ]
                }
            };
            let loadedItem = await ItemsFactory.fromModel(itemModel, manager);
            this.assert.deepStrictEqual(loadedItem.customData, {
                modifiersDisplay: [{propertyKey: 'stats/atk', operation: 1, value: 10, display: '+10 atk'}],
                growthLevel: 0
            });
            let itemWithoutModifiers = await ItemsFactory.fromModel(
                Object.assign({}, itemModel, {related_items_item: {id: 13, key: 'potion', type: 1, label: 'Potion'}}),
                manager
            );
            this.assert.deepStrictEqual(itemWithoutModifiers.customData, {modifiersDisplay: [], growthLevel: 0});
        });
    }

    async testIsolatedModifiersAreNotTheItemsDataModifiers()
    {
        await this.test('the item modifiers are copies of the items data modifiers', async () => {
            let itemsModelData = this.createGrowingSwordModelData();
            let ownerItem = this.createOwnerItem(1, itemsModelData, new EventsManager());
            let dataModifier = itemsModelData['growing_sword'].data.modifiers[6];
            let itemModifier = ownerItem.item.modifiers[6];
            this.assert.notStrictEqual(itemModifier, dataModifier);
            this.assert.strictEqual(itemModifier.value, dataModifier.value);
            this.assert.strictEqual(itemModifier.target, ownerItem.owner);
        });
    }

    createOwnerItemsModels()
    {
        return [
            {id: 21, qty: 3, is_active: 0, related_items_item: {id: 1, key: 'coins', type: 3, label: 'Coins'}},
            {id: 22, qty: 1, is_active: 0, related_items_item: {id: 12, key: 'growing_sword', type: 1, label: 'Sword'}}
        ];
    }

    recordOwnerItemsLoads(events, eventName, fetchManager)
    {
        let loads = [];
        events.on(eventName, (itemsLoader, itemsInstances, itemsModels) => loads.push({
            itemsLoader,
            itemsInstances,
            itemsModels,
            itemsCountOnLoad: Object.keys(fetchManager().items).length
        }));
        return loads;
    }

    createPlayerItemsLoad(itemsModels)
    {
        let playerLoad = {itemsModels};
        playerLoad.manager = new ItemsManager({
            owner: {id: 7, stats: {atk: 100}},
            itemsModelData: {},
            eventsManager: new EventsManager()
        });
        playerLoad.observer = new StorageObserver(
            playerLoad.manager,
            {dataServer: {initialized: true}, loadOwnerItems: async () => itemsModels}
        );
        playerLoad.loads = this.recordOwnerItemsLoads(
            playerLoad.manager.events,
            playerLoad.manager.eventFullName(ItemsEvents.LOADED_OWNER_ITEMS),
            () => playerLoad.manager
        );
        return playerLoad;
    }

    summarizeLoads(loads, itemsLoader, itemsModels, manager)
    {
        return loads.map(load => [
            load.itemsLoader === itemsLoader,
            load.itemsModels === itemsModels,
            Object.keys(load.itemsInstances).map(itemId => load.itemsInstances[itemId].key).sort(),
            load.itemsCountOnLoad,
            Object.keys(load.itemsInstances).every(itemId => load.itemsInstances[itemId] === manager.items[itemId])
        ]);
    }

    async testOwnerItemsLoadFiresTheLoadOnceBeforeSettingTheItems()
    {
        let testTitle = 'the player inventory and the trader loads fire the loaded owner items once with the loader, the'
            +' instances and the models before setting the items (ISSUE #607)';
        await this.test(testTitle, async () => {
            let expectedLoad = [[true, true, ['coins', 'growing_sword'], 0, true]];
            let playerLoad = this.createPlayerItemsLoad(this.createOwnerItemsModels());
            let isPlayerLoaded = await playerLoad.observer.loadOwnerItems();
            let traderModels = this.createOwnerItemsModels();
            let traderEvents = new EventsManager();
            let trader = new TraderObject({
                events: traderEvents,
                config: {get: () => 64, getWithoutLogs: (path, defaultValue) => defaultValue, inventory: {items: {}}},
                dataServer: {},
                client_key: 'merchant_1',
                id: 10
            });
            let traderLoads = this.recordOwnerItemsLoads(
                traderEvents,
                new ItemsManager({owner: trader, eventsManager: traderEvents}).eventFullName(
                    ItemsEvents.LOADED_OWNER_ITEMS
                ),
                () => trader.inventory
            );
            let traderRepository = {loadByWithRelations: async () => traderModels, loadBy: async () => []};
            await trader.runAdditionalSetup({objectsManager: {dataServer: {getEntity: () => traderRepository}}});
            this.assert.deepStrictEqual(
                [
                    isPlayerLoaded,
                    this.summarizeLoads(
                        playerLoad.loads,
                        playerLoad.observer,
                        playerLoad.itemsModels,
                        playerLoad.manager
                    ),
                    this.summarizeLoads(traderLoads, trader, traderModels, trader.inventory)
                ],
                [true, expectedLoad, expectedLoad]
            );
        });
    }

    createSavedOwnerItems()
    {
        let modifierRow = {id: 6, item_id: 12, key: 'atk', property_key: 'stats/atk', operation: 1, value: '10'};
        let itemsRows = [
            {id: 12, key: 'growing_sword', type: ItemsConst.TYPES.EQUIPMENT, label: 'Sword'},
            {id: 13, key: 'heal_potion', type: ItemsConst.TYPES.USABLE, label: 'Potion'},
            {id: 14, key: 'magic_potion', type: ItemsConst.TYPES.SINGLE_USABLE, label: 'Magic Potion'},
            {id: 15, key: 'ring', type: ItemsConst.TYPES.SINGLE_EQUIPMENT, label: 'Ring'}
        ];
        let itemsModelData = ItemsDataGenerator.itemsListMappedData({}, itemsRows.map(itemRow => Object.assign(
            {group_id: 1, related_items_item_modifiers: [Object.assign({}, modifierRow, {item_id: itemRow.id})]},
            itemRow
        )));
        let owner = {id: 7, stats: {atk: 100}};
        let saved = {owner, calls: [], items: {}};
        let manager = new ItemsManager({owner, itemsModelData, eventsManager: new EventsManager()});
        let modelsManager = {dataServer: {initialized: true}};
        for(let methodName of ['onEquipItem', 'onUnequipItem', 'onChangedModifiers', 'onExecutedItem']){
            modelsManager[methodName] = async (item, action) => saved.calls.push(
                methodName+':'+item.key+(action ? ':'+action : '')
            );
        }
        new StorageObserver(manager, modelsManager).listenEvents();
        for(let itemRow of itemsRows){
            saved.items[itemRow.key] = manager.createItemInstance(itemRow.key);
            ItemsFactory.isolateModifiers(saved.items[itemRow.key], owner);
        }
        return saved;
    }

    async runItemsMethod(saved, itemsKeys, methodName)
    {
        for(let itemKey of itemsKeys){
            await saved.items[itemKey][methodName]();
        }
    }

    async expectUseSavesOnlyOnTheExecutedItem(itemKey)
    {
        let saved = this.createSavedOwnerItems();
        await saved.items[itemKey].executeItem(false);
        this.assert.deepStrictEqual([saved.calls, saved.owner.stats.atk], [['onExecutedItem:'+itemKey], 110]);
    }

    async testAUsableItemUseSavesItsOwnerOnce()
    {
        let testTitle = 'a usable item use applies its modifiers and saves its owner once on the executed item, its'
            +' applied modifiers save nothing (ISSUE #611)';
        await this.test(testTitle, async () => {
            await this.expectUseSavesOnlyOnTheExecutedItem('heal_potion');
        });
    }

    async testASingleUsableItemUseSavesItsOwnerOnce()
    {
        let testTitle = 'a single usable item use applies its modifiers and saves its owner once on the executed item,'
            +' its applied modifiers save nothing (ISSUE #611)';
        await this.test(testTitle, async () => {
            await this.expectUseSavesOnlyOnTheExecutedItem('magic_potion');
        });
    }

    async testAnEquipmentAppliedModifiersSaveItsOwnerOnce()
    {
        let testTitle = 'an equipment and a single equipment equip each save its owner once with the applied modifiers'
            +' (ISSUE #611)';
        await this.test(testTitle, async () => {
            let saved = this.createSavedOwnerItems();
            await this.runItemsMethod(saved, ['growing_sword', 'ring'], 'equip');
            this.assert.deepStrictEqual(
                [saved.calls, saved.owner.stats.atk],
                [
                    [
                        'onEquipItem:growing_sword',
                        'onChangedModifiers:growing_sword:'+ModifierConst.MOD_APPLIED,
                        'onEquipItem:ring',
                        'onChangedModifiers:ring:'+ModifierConst.MOD_APPLIED
                    ],
                    120
                ]
            );
        });
    }

    async testRevertedModifiersSaveTheOwnerForEveryType()
    {
        let testTitle = 'the reverted modifiers of every item type save its owner once (ISSUE #611)';
        await this.test(testTitle, async () => {
            let saved = this.createSavedOwnerItems();
            let itemsKeys = Object.keys(saved.items);
            await this.runItemsMethod(saved, itemsKeys, 'revertModifiers');
            this.assert.deepStrictEqual(
                [saved.calls, saved.owner.stats.atk],
                [itemsKeys.map(itemKey => 'onChangedModifiers:'+itemKey+':'+ModifierConst.MOD_REVERTED), 60]
            );
        });
    }

    async testOwnerItemsWithoutModelsFireNothingAndSetNothing()
    {
        let testTitle = 'an owner items load without models answers false, fires nothing and sets nothing (ISSUE #607)';
        await this.test(testTitle, async () => {
            let playerLoad = this.createPlayerItemsLoad([]);
            this.assert.deepStrictEqual(
                [
                    await playerLoad.observer.loadOwnerItems(),
                    await ItemsFactory.setOwnerItemsFromModels(playerLoad.manager, playerLoad.observer, []),
                    playerLoad.loads,
                    playerLoad.manager.items
                ],
                [false, false, [], {}]
            );
        });
    }

}

module.exports.TestItemsFactory = TestItemsFactory;
