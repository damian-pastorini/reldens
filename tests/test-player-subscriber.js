/**
 *
 * Reldens - Test Player Subscriber
 *
 */

const { BaseTest } = require('./base-test');
const { GameplayPlayerBuilder } = require('./fixtures/gameplay-player-builder');
const { PlayerSubscriber } = require('../lib/inventory/server/subscribers/player-subscriber');
const { InventoryPlugin } = require('../lib/inventory/client/plugin');
const { ItemBase, ItemsConst, ItemsEvents } = require('@reldens/items-system');
const { EventsManager, sc } = require('@reldens/utils');

class TestPlayerSubscriber extends BaseTest
{

    createSetup(configValues = {})
    {
        let room = {config: GameplayPlayerBuilder.createConfig(Object.assign({
            'inventory/groups/groupBaseData': {weapon: {key: 'weapon'}}
        }, configValues))};
        room.config.inventory = {items: {}};
        return {
            room,
            events: new EventsManager(),
            client: GameplayPlayerBuilder.createClient(),
            currentPlayer: {player_id: 7, sessionId: 'session-7'},
            modelsManager: {dataServer: {initialized: true}, loadOwnerItems: async () => []}
        };
    }

    async createInventory(setup)
    {
        await PlayerSubscriber.createPlayerInventory(
            setup.client,
            setup.currentPlayer,
            setup.room,
            setup.events,
            setup.modelsManager
        );
    }

    async testGroupsDataIsSentBetweenTheInventoryEvents()
    {
        await this.test('the groups data is sent after the before send event and before the after event', async () => {
            let setup = this.createSetup();
            let calls = [];
            let afterEventData = {};
            setup.events.on('reldens.createPlayerInventoryBeforeSend', (eventData) => {
                calls.push('before:'+setup.client.sentMessages.length);
                eventData.sendData.groups = {custom: {key: 'custom'}};
            });
            setup.events.on('reldens.createPlayerInventoryAfter', (eventData) => {
                calls.push('after:'+setup.client.sentMessages.length);
                afterEventData = eventData;
            });
            await this.createInventory(setup);
            this.assert.deepStrictEqual(calls, ['before:0', 'after:1']);
            this.assert.strictEqual(afterEventData.playerSchema, setup.currentPlayer);
            this.assert.strictEqual(afterEventData.inventoryServer, setup.currentPlayer.inventory);
            this.assert.deepStrictEqual(setup.client.sentMessages, [
                {act: ItemsConst.ACTION_SET_GROUPS, owner: 7, groups: {custom: {key: 'custom'}}}
            ]);
        });
    }

    async testConfiguredGroupsAreSentWithoutListeners()
    {
        await this.test('the configured groups data is sent when no listener changes it', async () => {
            let setup = this.createSetup();
            await this.createInventory(setup);
            this.assert.deepStrictEqual(setup.client.sentMessages, [
                {act: ItemsConst.ACTION_SET_GROUPS, owner: 7, groups: {weapon: {key: 'weapon'}}}
            ]);
        });
    }

    async createInventoryWithClientPlugin(setup)
    {
        await this.createInventory(setup);
        let clientPlugin = new InventoryPlugin();
        clientPlugin.gameManager = {config: setup.room.config};
        clientPlugin.loadConfig();
        clientPlugin.createInventoryInstance({sessionId: 'session-7'}, {gameManager: clientPlugin.gameManager});
        return clientPlugin;
    }

    async testTheInventoryUnequipOnRemoveIsConfigured()
    {
        await this.test('the server and client inventories get the same configured unequip on remove, on by default', async () => {
            let unequipOnRemoveValues = [];
            for(let configValues of [{}, {'client/players/inventory/unequipOnRemove': false}, {'client/players/inventory/unequipOnRemove': true}]){
                let setup = this.createSetup(configValues);
                let clientPlugin = await this.createInventoryWithClientPlugin(setup);
                unequipOnRemoveValues.push([
                    setup.currentPlayer.inventory.manager.unequipOnRemove,
                    clientPlugin.gameManager.inventory.manager.unequipOnRemove
                ]);
            }
            this.assert.deepStrictEqual(unequipOnRemoveValues, [[true, true], [false, false], [true, true]]);
        });
    }

    createGrownSword(inventoryManager)
    {
        let item = new ItemBase({key: 'growing_sword', id: 12, uid: 'growing_sword', manager: inventoryManager});
        item.growthLevel = 2;
        item.growthExperience = 9;
        item.customData = {modifiersDisplay: [], growthLevel: 2};
        return item;
    }

    async testItemsDisplayDataIsSentOnlyWithTheAddAndItemGrowthMessages()
    {
        await this.test('the items display data is sent only with the item add and item growth messages, the loaded growth and every level up send the item growth (ISSUE #602)', async () => {
            let setup = this.createSetup();
            await this.createInventory(setup);
            let itemsSender = setup.currentPlayer.inventory.client;
            let item = this.createGrownSword(setup.currentPlayer.inventory.manager);
            let sentBefore = setup.client.sentMessages.length;
            await itemsSender.sendItemGrowthData(item);
            await setup.currentPlayer.inventory.manager.fireEvent(ItemsEvents.GROWTH_LEVEL_UP_AFTER, item);
            let itemGrowthMessage = {
                act: ItemsConst.ACTION_ITEM_GROWTH,
                owner: 7,
                item: {
                    'idx': 'growing_sword',
                    id: 12,
                    key: 'growing_sword',
                    growthLevel: 2,
                    growthExperience: 9,
                    customData: {modifiersDisplay: [], growthLevel: 2}
                },
                targetProps: {}
            };
            this.assert.deepStrictEqual(
                [
                    Object.keys(itemsSender.sendProperties).filter(
                        itemAction => sc.get(itemsSender.sendProperties[itemAction], 'send', []).includes('customData')
                    ),
                    setup.client.sentMessages.slice(sentBefore)
                ],
                [[ItemsConst.ACTION_ADD, ItemsConst.ACTION_ITEM_GROWTH], [itemGrowthMessage, itemGrowthMessage]]
            );
        });
    }

    async testTheReceivedItemGrowthRendersTheItemBoxAgain()
    {
        await this.test('the item growth received by the client updates its item and renders its box again (ISSUE #602)', async () => {
            let setup = this.createSetup();
            let clientPlugin = await this.createInventoryWithClientPlugin(setup);
            let clientInventory = clientPlugin.gameManager.inventory;
            clientInventory.manager.events = new EventsManager();
            let serverManager = setup.currentPlayer.inventory.manager;
            let item = this.createGrownSword(serverManager);
            await serverManager.setItems({[item.getInventoryId()]: item});
            await clientInventory.processMessage([...setup.client.sentMessages].pop());
            let displayedItems = [];
            clientPlugin.itemDisplay = {
                displayItem: (displayedItem, uiScene, equipmentPanel, inventoryPanel, itemId) => displayedItems.push([
                    itemId,
                    equipmentPanel,
                    inventoryPanel,
                    displayedItem.growthLevel,
                    displayedItem.growthExperience,
                    displayedItem.rawCustomData
                ])
            };
            clientPlugin.listenInventoryEvents(
                {gameManager: clientPlugin.gameManager},
                'inventory-panel',
                'equipment-panel'
            );
            let clientItem = clientInventory.manager.items[item.getInventoryId()];
            let clientItemBefore = [sc.hasOwn(clientItem, 'growthExperience'), clientItem.growthLevel];
            item.growthLevel = 3;
            item.customData = {modifiersDisplay: [], growthLevel: 3};
            await setup.currentPlayer.inventory.client.sendItemGrowthData(item);
            this.assert.deepStrictEqual(
                [
                    clientItemBefore,
                    await clientInventory.processMessage([...setup.client.sentMessages].pop()),
                    displayedItems
                ],
                [
                    [false, 2],
                    true,
                    [['growing_sword', 'equipment-panel', 'inventory-panel', 3, 9, {modifiersDisplay: [], growthLevel: 3}]]
                ]
            );
        });
    }

}

module.exports.TestPlayerSubscriber = TestPlayerSubscriber;
