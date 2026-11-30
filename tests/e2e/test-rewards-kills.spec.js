/**
 *
 * Reldens - Test Rewards Kills
 *
 * Tests the rewards a player gets for killing the configured forest enemy (exclusive group, KillRewardsSteps: the
 * enemy placed with one hit point and the reward of its live instances changed for the group): a non droppable item
 * reward goes straight to the inventory with its experience, also every non stackable item of a drop quantity above one
 * (ISSUE #150), and a reward of several non stackable items whose second unit fails to be added removes the unit added
 * before it and the next kill gives the whole quantity once (ISSUE #477, the inventory add answers false once after one
 * passed call), also when that add throws, while an added unit whose removal answers false or throws stays as given
 * and the next kill gives the whole quantity again (PR #401 review comment 4685401569); a reward with a drop rate or a drop quantity of zero gives nothing; a reward with no item, modifier or experience gives nothing; an item reward with no drop animation goes
 * straight to the inventory; a reldens.beforeGiveRewards listener that cancels the event leaves nothing given; a
 * reward with a missing item record gives no item and no experience; a unique reward is given and its
 * stored was_given is set, and once the killed enemy respawns the next kill of a placed enemy of the same object does
 * not give it again; and a modifier reward is applied to the killer.
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { KillRewardsSteps } = require('./helpers/kill-rewards-steps');
const { ForestEnemyKill } = require('./helpers/forest-enemy-kill');
const { GameplayE2eStateApi } = require('./helpers/gameplay-e2e-state-api');
const { E2eSeedAndRestoreApi } = require('./helpers/e2e-seed-and-restore-api');
const { Login } = require('./helpers/login');
const { SecurityApi } = require('./helpers/security-api');
const { TimingObjectSession } = require('./helpers/timing-object-session');
const { TimeConstants } = require('./helpers/time-constants');
const { ModifierConst } = require('@reldens/modifiers');
const { sc } = require('@reldens/utils');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestRewardsKills
{

    static UNKNOWN_ITEM_ID = 999999;
    static MODIFIER_VALUE = 5;
    static CASES = {
        nonDroppable: {rewardChanges: {hasDropBody: false, dropQuantity: 1}, givenItems: 1, experienceShare: 1},
        nonDroppableQuantity: {rewardChanges: {hasDropBody: false, dropQuantity: 3}, givenItems: 3, experienceShare: 1},
        dropRateZero: {rewardChanges: {hasDropBody: false, dropQuantity: 1, dropRate: 0}, givenItems: 0, experienceShare: 0},
        dropQuantityZero: {rewardChanges: {hasDropBody: false, dropQuantity: 0}, givenItems: 0, experienceShare: 0},
        invalid: {rewardChanges: {itemId: null, experience: 0}, givenItems: 0, experienceShare: 0},
        noAnimation: {rewardChanges: {animationData: null, dropQuantity: 1}, givenItems: 1, experienceShare: 1},
        cancelled: {
            rewardChanges: {hasDropBody: false, dropQuantity: 1},
            cancelledEvents: ['reldens.beforeGiveRewards'],
            givenItems: 0,
            experienceShare: 0
        },
        missingItem: {
            rewardChanges: {hasDropBody: false, dropQuantity: 1, itemId: TestRewardsKills.UNKNOWN_ITEM_ID, item: null},
            givenItems: 0,
            experienceShare: 0
        }
    };

    static FAILED_SECOND_UNIT = {passesCount: 1, failuresCount: 1};
    static PARTLY_FAILED_GIVES = [
        {
            title: 'a reward of several items that fails on its second unit gives nothing and the next kill gives them all once',
            inventoryFailures: {addItem: Object.assign({rejects: false}, TestRewardsKills.FAILED_SECOND_UNIT)},
            keptUnits: 0,
            keptMessage: 'The unit added before the refused one is removed, nothing is given'
        },
        {
            title: 'a reward of several items whose second unit add throws gives nothing and the next kill gives them all once',
            inventoryFailures: {addItem: Object.assign({rejects: true}, TestRewardsKills.FAILED_SECOND_UNIT)},
            keptUnits: 0,
            keptMessage: 'The unit added before the thrown one is removed, nothing is given'
        },
        {
            title: 'a reward of several items whose added unit is not removed after a failed unit keeps that unit as given',
            inventoryFailures: {
                addItem: Object.assign({rejects: false}, TestRewardsKills.FAILED_SECOND_UNIT),
                removeItem: {failuresCount: 1, rejects: false}
            },
            keptUnits: 1,
            keptMessage: 'The unit that could not be removed stays as given'
        },
        {
            title: 'a reward of several items whose added unit removal throws after a failed unit keeps that unit as given',
            inventoryFailures: {
                addItem: Object.assign({rejects: false}, TestRewardsKills.FAILED_SECOND_UNIT),
                removeItem: {failuresCount: 1, rejects: true}
            },
            keptUnits: 1,
            keptMessage: 'The unit whose removal threw stays as given'
        }
    ];

    static async fetchKillerRewards(context, itemKey)
    {
        let gameConfig = context.gameConfig;
        let killerRewards = {
            quantity: await E2eSeedAndRestoreApi.fetchInventoryQuantity(gameConfig, gameConfig.e2ePlayerName, itemKey)
        };
        let player = await GameplayE2eStateApi.fetchPlayer(gameConfig, Login.FOREST_ROOM_NAME, gameConfig.e2ePlayerName);
        killerRewards.experience = player.experience;
        killerRewards.atk = player.stats.atk;
        return killerRewards;
    }

    static async killWithReward(context, rewardChanges, inventoryFailures = {})
    {
        test.setTimeout(TimeConstants.forLongRun(TimeConstants.GAME_START + TimeConstants.NAVIGATION, context.longRun)
            + 2 * TimeConstants.ENEMY_KILL);
        let reward = await KillRewardsSteps.fetchEnemyReward(context.gameConfig);
        let placement = await KillRewardsSteps.enterWithPlacedEnemy(context);
        await KillRewardsSteps.changeEnemyReward(context, rewardChanges);
        let before = await TestRewardsKills.fetchKillerRewards(context, reward.item.key);
        for(let methodKey of Object.keys(inventoryFailures)){
            await TimingObjectSession.overrideInventoryMethod(context.gameConfig, context.e2eGroup, methodKey, inventoryFailures[methodKey]);
        }
        await KillRewardsSteps.killPlacedEnemy(context, placement);
        return {reward, before, placement};
    }

    static async runKillRewardTest(context, caseKey)
    {
        let killCase = TestRewardsKills.CASES[caseKey];
        for(let eventName of sc.get(killCase, 'cancelledEvents', [])){
            let cancelled = await GameplayE2eStateApi.cancelEvent(context.gameConfig, context.e2eGroup, eventName);
            expect(cancelled.cancelled, 'The '+eventName+' event is cancelled').toBe(true);
        }
        let killed = await TestRewardsKills.killWithReward(context, killCase.rewardChanges);
        await expect.poll(async () => await TestRewardsKills.fetchKillerRewards(context, killed.reward.item.key), {
            message: 'The killer rewards',
            timeout: TimeConstants.SERVER_RESPONSE
        }).toEqual({
            quantity: killed.before.quantity + killCase.givenItems,
            experience: killed.before.experience + killCase.experienceShare * Number(killed.reward.experience),
            atk: killed.before.atk
        });
    }

    static async prepareUniqueReward(context)
    {
        let reward = await KillRewardsSteps.fetchEnemyReward(context.gameConfig);
        await E2eSeedAndRestoreApi.preserveRows(context.gameConfig, context.e2eGroup, 'rewards', {id: reward.id});
        let reservations = await GameplayE2eStateApi.changeFeatureProperty(
            context.gameConfig,
            context.e2eGroup,
            'rewards/package/rewardsSubscriber',
            'givenUniqueRewardsIds',
            {}
        );
        expect(reservations.error, 'The unique rewards reservations of the earlier kills are cleared').toBeUndefined();
        return reward;
    }

    static async runUniqueTest(context)
    {
        let reward = await TestRewardsKills.prepareUniqueReward(context);
        let killed = await TestRewardsKills.killWithReward(
            context,
            {isUnique: true, wasGiven: false, hasDropBody: false, dropQuantity: 1}
        );
        let givenOnce = killed.before.quantity + 1;
        await expect.poll(
            async () => (await TestRewardsKills.fetchKillerRewards(context, reward.item.key)).quantity,
            {message: 'The unique reward is given', timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(givenOnce);
        await expect.poll(
            async () => await TestRewardsKills.fetchWasGiven(context, reward.id),
            {message: 'The unique reward is stored as given', timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(1);
        await TestRewardsKills.killAfterRespawn(context, killed.placement);
        expect(
            (await TestRewardsKills.fetchKillerRewards(context, reward.item.key)).quantity,
            'The next kill of the enemy does not give the unique reward again'
        ).toBe(givenOnce);
    }

    static async killAfterRespawn(context, placement)
    {
        await expect.poll(
            async () => (await GameplayE2eStateApi.fetchEnemyLife(
                context.gameConfig,
                Login.FOREST_ROOM_NAME,
                placement.bodyKey
            )).life,
            {message: 'The killed enemy respawns', timeout: TimeConstants.GAME_START}
        ).toBeGreaterThan(ForestEnemyKill.ONE_HIT_LIFE);
        let nextPlacement = await ForestEnemyKill.placeTargetedEnemy(
            context.page,
            context.gameConfig,
            context.gameConfig.e2eEnemyKey,
            ForestEnemyKill.ONE_HIT_LIFE,
            TimeConstants.SCENE_LOAD,
            false
        );
        await KillRewardsSteps.killPlacedEnemy(context, nextPlacement);
    }

    static async fetchWasGiven(context, rewardId)
    {
        let rewardRow = [...await E2eSeedAndRestoreApi.loadRows(context.gameConfig, 'rewards', {id: rewardId})].shift();
        expect(rewardRow, 'The reward row '+rewardId+' exists').toBeTruthy();
        return Number(rewardRow.was_given);
    }

    static async runUniqueRetryTest(context)
    {
        let reward = await TestRewardsKills.prepareUniqueReward(context);
        let killed = await TestRewardsKills.killWithReward(context, {
            isUnique: true,
            wasGiven: false,
            hasDropBody: false,
            dropQuantity: 1,
            itemId: TestRewardsKills.UNKNOWN_ITEM_ID,
            item: null
        });
        expect(
            await TestRewardsKills.fetchKillerRewards(context, reward.item.key),
            'The unique reward with a failed item gives no item and no experience'
        ).toEqual(killed.before);
        expect(await TestRewardsKills.fetchWasGiven(context, reward.id), 'The failed unique reward is not stored').toBe(0);
        await KillRewardsSteps.changeEnemyReward(context, {itemId: reward.item_id, item: reward.item});
        await TestRewardsKills.killAfterRespawn(context, killed.placement);
        await expect.poll(async () => await TestRewardsKills.fetchKillerRewards(context, reward.item.key), {
            message: 'The next kill gives the unique reward item and its experience once',
            timeout: TimeConstants.SERVER_RESPONSE
        }).toEqual({
            quantity: killed.before.quantity + 1,
            experience: killed.before.experience + Number(reward.experience),
            atk: killed.before.atk
        });
        await expect.poll(
            async () => await TestRewardsKills.fetchWasGiven(context, reward.id),
            {message: 'The unique reward is stored as given', timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(1);
    }

    static async runPartlyFailedGiveTest(context, failedGive)
    {
        let gameConfig = context.gameConfig;
        let killed = await TestRewardsKills.killWithReward(
            context,
            TestRewardsKills.CASES.nonDroppableQuantity.rewardChanges,
            failedGive.inventoryFailures
        );
        for(let methodKey of Object.keys(failedGive.inventoryFailures)){
            await expect.poll(
                async () => (await SecurityApi.request(
                    gameConfig,
                    'GET',
                    '/api/e2e/live-objects/room-method-failures?callsKey='+encodeURIComponent('inventory.'+gameConfig.e2ePlayerName)
                        +'&methodKey='+methodKey
                )).done,
                {message: 'The forced inventory '+methodKey+' failure runs', timeout: TimeConstants.SERVER_RESPONSE}
            ).toBe(1);
        }
        await expect.poll(
            async () => (await TestRewardsKills.fetchKillerRewards(context, killed.reward.item.key)).quantity,
            {message: failedGive.keptMessage, timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(killed.before.quantity + failedGive.keptUnits);
        await TestRewardsKills.killAfterRespawn(context, killed.placement);
        await expect.poll(
            async () => (await TestRewardsKills.fetchKillerRewards(context, killed.reward.item.key)).quantity,
            {message: 'The next kill gives the whole quantity once', timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(killed.before.quantity + failedGive.keptUnits + TestRewardsKills.CASES.nonDroppableQuantity.givenItems);
    }

    static async runModifierTest(context)
    {
        let killed = await TestRewardsKills.killWithReward(context, {
            modifierId: TestRewardsKills.UNKNOWN_ITEM_ID,
            modifier: {
                key: 'e2e-reward-atk',
                property_key: 'stats/atk',
                operation: ModifierConst.OPS.INC,
                value: TestRewardsKills.MODIFIER_VALUE
            }
        });
        await expect.poll(
            async () => (await TestRewardsKills.fetchKillerRewards(context, killed.reward.item.key)).atk,
            {message: 'The modifier reward is applied to the killer', timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(killed.before.atk + TestRewardsKills.MODIFIER_VALUE);
    }

    static run()
    {
        test.describe('Rewards Kills', () => {
            test('non droppable item reward goes straight to the inventory', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestRewardsKills.runKillRewardTest({page, screenshots, gameConfig, e2eGroup, longRun}, 'nonDroppable');
            });
            test('non droppable reward with a drop quantity above one gives every non stackable item', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestRewardsKills.runKillRewardTest({page, screenshots, gameConfig, e2eGroup, longRun}, 'nonDroppableQuantity');
            });
            test('reward with drop rate zero gives nothing', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestRewardsKills.runKillRewardTest({page, screenshots, gameConfig, e2eGroup, longRun}, 'dropRateZero');
            });
            test('reward with drop quantity zero gives nothing', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestRewardsKills.runKillRewardTest({page, screenshots, gameConfig, e2eGroup, longRun}, 'dropQuantityZero');
            });
            test('reward without item, modifier or experience gives nothing', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestRewardsKills.runKillRewardTest({page, screenshots, gameConfig, e2eGroup, longRun}, 'invalid');
            });
            test('item reward without drop animation goes straight to the inventory', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestRewardsKills.runKillRewardTest({page, screenshots, gameConfig, e2eGroup, longRun}, 'noAnimation');
            });
            test('rewards cancelled by a beforeGiveRewards listener give nothing', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestRewardsKills.runKillRewardTest({page, screenshots, gameConfig, e2eGroup, longRun}, 'cancelled');
            });
            test('reward with a missing item record gives no item and no experience', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestRewardsKills.runKillRewardTest({page, screenshots, gameConfig, e2eGroup, longRun}, 'missingItem');
            });
            test('unique reward is given and stored as given', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestRewardsKills.runUniqueTest({page, screenshots, gameConfig, e2eGroup, longRun});
            });
            test('unique reward with a failed item gives nothing and the next kill gives it once', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestRewardsKills.runUniqueRetryTest({page, screenshots, gameConfig, e2eGroup, longRun});
            });
            for(let failedGive of TestRewardsKills.PARTLY_FAILED_GIVES){
                test(failedGive.title, async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                    await TestRewardsKills.runPartlyFailedGiveTest({page, screenshots, gameConfig, e2eGroup, longRun}, failedGive);
                });
            }
            test('modifier reward is applied to the killer', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestRewardsKills.runModifierTest({page, screenshots, gameConfig, e2eGroup, longRun});
            });
        });
    }

}

TestRewardsKills.run();
