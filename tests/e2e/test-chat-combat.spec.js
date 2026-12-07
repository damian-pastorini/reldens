/**
 *
 * Reldens - Test Chat Combat
 *
 * Tests the combat chat lines (ChatSteps, the messages each client receives recorded): a PvP hit in the town
 * (CombatSkillCasting.preparePlayerTarget, the direct attack) sends the damage line to the attacker and to the damaged
 * player and not to an unrelated third player; a fully dodged PvP hit sends the dodge line to both; a heal on the other
 * player sends the modifiers line to both; a hit dealing 0 sends no line; with the damage, effect and dodge messages
 * off (changed for the group before the logins, the server attaches the chat listeners on the join) no line is sent;
 * and an enemy hit on a player in the forest sends the enemy damage line to that player, and none with the damage
 * messages off (the forest room disposed first, so its enemies attach the chat listeners with the config of the case).
 * A line that must not arrive is checked once the server recorded the skill damage or end state (the e2e recorder
 * listens after the chat listeners, which send the line before their first await) or the player life lowered by the
 * enemy hit (the chat listener is the only one on the enemy attack damage, run right after the life change), and once
 * the rooms of the receiver answered a ping (ChatSteps.pingRooms).
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { ChatSteps } = require('./helpers/chat-steps');
const { CombatSkillCasting } = require('./helpers/combat-skill-casting');
const { E2eSeedAndRestoreApi } = require('./helpers/e2e-seed-and-restore-api');
const { RoomObjectsApi } = require('./helpers/room-objects-api');
const { GameplayE2eStateApi } = require('./helpers/gameplay-e2e-state-api');
const { TestCombatDeath } = require('./helpers/test-combat-death');
const { Login } = require('./helpers/login');
const { TimeConstants } = require('./helpers/time-constants');
const { ChatConst } = require('../../lib/chat/constants');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestChatCombat
{

    static ATTACK = 'skillsSkillAttack';
    static ATTACK_SHORT = 'attackShort';
    static HEAL = 'heal';
    static DIRECT_ATTACK = {criticalChance: 0, range: 0};
    static MESSAGES_OFF = {
        'client/ui/chat/damageMessages': false,
        'client/ui/chat/effectMessages': false,
        'client/ui/chat/dodgeMessages': false
    };

    static async preparePvp(context, configValues = {}, withThird = false)
    {
        test.setTimeout(TimeConstants.forLongRun(TimeConstants.GAME_START * 4, context.longRun));
        await E2eSeedAndRestoreApi.overrideConfigs(context.gameConfig, context.e2eGroup, configValues);
        let combat = await CombatSkillCasting.preparePlayerTarget(
            context.page,
            context.secondPage,
            context.gameConfig,
            context.longRun,
            context.e2eGroup
        );
        await CombatSkillCasting.changeSkill(
            combat,
            context.e2eGroup,
            TestChatCombat.ATTACK_SHORT,
            TestChatCombat.DIRECT_ATTACK
        );
        return {combat, pages: await ChatSteps.recordPlayersChat(context, withThird)};
    }

    static async fetchLines(page, snippet)
    {
        return (await ChatSteps.fetchChat(page)).filter(message => snippet === message[ChatConst.MESSAGE.KEY]);
    }

    static async expectLine(page, snippet, message)
    {
        await expect.poll(
            async () => (await TestChatCombat.fetchLines(page, snippet)).length,
            {message, timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(1);
    }

    static async runPvpDamageTest(context)
    {
        let pvp = await TestChatCombat.preparePvp(context, {}, true);
        let hit = await CombatSkillCasting.castSkill(context.page, pvp.combat, TestChatCombat.ATTACK_SHORT, 1);
        for(let page of [context.page, context.secondPage]){
            await TestChatCombat.expectLine(
                page,
                ChatConst.SNIPPETS.PLAYER.DAMAGE,
                'The damage line reaches the attacker and the target'
            );
            let line = [...await TestChatCombat.fetchLines(page, ChatConst.SNIPPETS.PLAYER.DAMAGE)].shift();
            expect(line[ChatConst.MESSAGE.DATA.KEY][ChatConst.MESSAGE.DATA.DAMAGE], 'The line damage').toBe(hit.damage);
        }
        await ChatSteps.pingRooms([pvp.pages[2]]);
        expect(
            await TestChatCombat.fetchLines(pvp.pages[2], ChatConst.SNIPPETS.PLAYER.DAMAGE),
            'The third player gets nothing'
        ).toEqual([]);
    }

    static async runPvpDodgeTest(context)
    {
        let pvp = await TestChatCombat.preparePvp(context);
        let attackRow = await CombatSkillCasting.loadSkillRow(
            context.gameConfig,
            TestChatCombat.ATTACK,
            TestChatCombat.ATTACK_SHORT
        );
        let dodgeLimit = CombatSkillCasting.BALANCED_PLAYER_STATS.aim * Number(attackRow.dodgeOverAimSuccess);
        await CombatSkillCasting.changeSkill(
            pvp.combat,
            context.e2eGroup,
            TestChatCombat.ATTACK_SHORT,
            {dodgeFullEnabled: true}
        );
        let dodged = await CombatSkillCasting.setPlayerStats(
            Object.assign({}, pvp.combat, {playerName: pvp.combat.targetPlayer.playerName}),
            {dodge: dodgeLimit + 1}
        );
        expect(dodged.error, 'The target dodge is raised').toBeUndefined();
        await CombatSkillCasting.clickWhenReady(context.page, pvp.combat, TestChatCombat.ATTACK_SHORT);
        for(let page of [context.page, context.secondPage]){
            await TestChatCombat.expectLine(
                page,
                ChatConst.SNIPPETS.PLAYER.DODGED_SKILL,
                'The dodge line reaches both players'
            );
        }
    }

    static async runHealModifiersTest(context)
    {
        let pvp = await TestChatCombat.preparePvp(context);
        await CombatSkillCasting.expectSkillRun(
            context.page,
            pvp.combat,
            TestChatCombat.HEAL,
            true,
            'The heal runs on the other player'
        );
        for(let page of [context.page, context.secondPage]){
            await TestChatCombat.expectLine(
                page,
                ChatConst.SNIPPETS.MODIFIERS_APPLY,
                'The modifiers line reaches both players'
            );
        }
    }

    static async runZeroDamageTest(context)
    {
        let pvp = await TestChatCombat.preparePvp(context);
        await CombatSkillCasting.changeSkill(pvp.combat, context.e2eGroup, TestChatCombat.ATTACK_SHORT, {hitDamage: 0});
        await CombatSkillCasting.clickWhenReady(context.page, pvp.combat, TestChatCombat.ATTACK_SHORT);
        await CombatSkillCasting.waitForEndStates(pvp.combat, TestChatCombat.ATTACK_SHORT, 1);
        await ChatSteps.pingRooms([context.page]);
        expect(
            await TestChatCombat.fetchLines(context.page, ChatConst.SNIPPETS.PLAYER.DAMAGE),
            'No line for 0 damage'
        ).toEqual([]);
    }

    static async runPlayerLinesOffTest(context)
    {
        let pvp = await TestChatCombat.preparePvp(context, TestChatCombat.MESSAGES_OFF);
        await CombatSkillCasting.castSkill(context.page, pvp.combat, TestChatCombat.ATTACK_SHORT, 1);
        await CombatSkillCasting.expectSkillRun(context.page, pvp.combat, TestChatCombat.HEAL, true, 'The heal runs');
        await ChatSteps.pingRooms([context.page, context.secondPage]);
        for(let page of [context.page, context.secondPage]){
            expect(
                (await ChatSteps.fetchChat(page)).filter(
                    message => ChatConst.TYPES.MESSAGE !== message[ChatConst.TYPES.KEY]
                        && ChatConst.TYPES.SYSTEM !== message[ChatConst.TYPES.KEY]
                ),
                'No combat line with the messages off'
            ).toEqual([]);
        }
    }

    static async runEnemyHitTest(context, configValues, expectedLines)
    {
        test.setTimeout(TimeConstants.forLongRun(TimeConstants.GAME_START * 2, context.longRun));
        await E2eSeedAndRestoreApi.overrideConfigs(context.gameConfig, context.e2eGroup, configValues);
        await GameplayE2eStateApi.disposeRoom(context.gameConfig, Login.FOREST_ROOM_NAME);
        let passiveEnemyKey = TestCombatDeath.loadPassiveEnemyKey();
        await Login.loginAndEnterForest(context.page, context.gameConfig, context.longRun);
        await RoomObjectsApi.disableEnemies(context.gameConfig, Login.FOREST_ROOM_NAME);
        await ChatSteps.recordChat(context.page);
        let fetchHp = async () => (await GameplayE2eStateApi.fetchPlayer(
            context.gameConfig,
            Login.FOREST_ROOM_NAME,
            context.gameConfig.e2ePlayerName
        )).stats.hp;
        let hpBefore = await fetchHp();
        await TestCombatDeath.startEnemyAttack(context.gameConfig, passiveEnemyKey);
        await expect.poll(fetchHp, {message: 'The enemy hit the player', timeout: TimeConstants.SERVER_RESPONSE})
            .toBeLessThan(hpBefore);
        await RoomObjectsApi.disableEnemies(context.gameConfig, Login.FOREST_ROOM_NAME);
        await ChatSteps.pingRooms([context.page]);
        expect(
            0 < (await TestChatCombat.fetchLines(context.page, ChatConst.SNIPPETS.NPC_DAMAGE)).length,
            'The enemy damage lines'
        ).toBe(expectedLines);
    }

    static run()
    {
        test.describe('Chat Combat', () => {
            test('PvP hit sends the damage line to the attacker and the target only', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestChatCombat.runPvpDamageTest({page, secondPage, screenshots, gameConfig, e2eGroup, longRun});
            });
            test('PvP dodge sends the dodge line to both players', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestChatCombat.runPvpDodgeTest({page, secondPage, screenshots, gameConfig, e2eGroup, longRun});
            });
            test('heal on a player sends the modifiers line to both players', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestChatCombat.runHealModifiersTest(
                    {page, secondPage, screenshots, gameConfig, e2eGroup, longRun}
                );
            });
            test('hit dealing 0 sends no damage line', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestChatCombat.runZeroDamageTest({page, secondPage, screenshots, gameConfig, e2eGroup, longRun});
            });
            test('player combat lines off send no line', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestChatCombat.runPlayerLinesOffTest(
                    {page, secondPage, screenshots, gameConfig, e2eGroup, longRun}
                );
            });
            test('enemy hit sends the enemy damage line to the player', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestChatCombat.runEnemyHitTest({page, screenshots, gameConfig, e2eGroup, longRun}, {}, true);
            });
            test('enemy damage lines off send no line', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestChatCombat.runEnemyHitTest(
                    {page, screenshots, gameConfig, e2eGroup, longRun},
                    TestChatCombat.MESSAGES_OFF,
                    false
                );
            });
        });
    }

}

TestChatCombat.run();
