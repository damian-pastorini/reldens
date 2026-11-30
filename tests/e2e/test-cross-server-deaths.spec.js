/**
 *
 * Reldens - Test Cross Server Deaths
 *
 * Tests the death teleport to a town room of another server (exclusive group, the second house on server-2 and the town
 * on server-1 set by CrossServerHouseAssignment, the second house set as the death teleport room in the stored config
 * row read by the revive messages checks and in the live config of the group, both restored by the group reset): the
 * player killed in the forest on server-1 with the auto revive on and no restoration item is told it revives in the
 * second house and arrives there alive on server-2 on its default return point; with the auto revive off the Revive
 * button sends it there alive; and carrying the restoration item it keeps when asked, it revives there with the item
 * kept; and a player killed in the server-1 forest (auto revive on, a 15 s game over time) that leaves dead and logs in
 * on server-2 before its revive time keeps the server-2 stored state and stats once that time passed (the server-1
 * offline revive stores nothing after a newer login, ISSUE #516); and a player killed in the forest (teleport off) that
 * leaves dead, logs in again on server-1 and stays on the player selection until its game over time passed joins the
 * forest revived (code audit A12); a team member killed in the forest on server-1 revives in the second house on
 * server-2 keeping its team box, server-2 holding the team with the owner on server-1 (code audit untested path, teams
 * plugin playerRelocateToRoom to a death town room of another server), and a clan member killed there revives in the
 * second house on server-2 keeping its clan panel and its clan modifier once. The death and revive steps are the DeathReviveSteps
 * ones.
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { CrossServerHouseAssignment } = require('./helpers/cross-server-house-assignment');
const { DeathReviveSteps } = require('./helpers/death-revive-steps');
const { DeathReviveShowcase } = require('./helpers/death-revive-showcase');
const { E2eSeedAndRestoreApi } = require('./helpers/e2e-seed-and-restore-api');
const { ForestEnemyKill } = require('./helpers/forest-enemy-kill');
const { LoginServerApi } = require('./helpers/login-server-api');
const { TeamSteps } = require('./helpers/team-steps');
const { ClanSteps } = require('./helpers/clan-steps');
const { Login } = require('./helpers/login');
const { Navigation } = require('./helpers/navigation');
const { E2eServerInstances } = require('./helpers/e2e-server-instances');
const { GameplayE2eStateApi } = require('./helpers/gameplay-e2e-state-api');
const { TimeConstants } = require('./helpers/time-constants');
const { Selectors } = require('./selectors');
const { ActionsConst } = require('../../lib/actions/constants');
const { GameConst } = require('../../lib/game/constants');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestCrossServerDeaths
{

    static OFFLINE_REVIVE_GAME_OVER_MS = 15000;
    static OTHER_SERVER_JOIN_DELAY_MS = 5000;

    static async assignSecondServerTown(context, configValues = {})
    {
        context.secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let teleportRoomPath = ActionsConst.DEATH.CONFIG_PATHS.TELEPORT_ROOM_ID.split('/');
        let houseId = await E2eSeedAndRestoreApi.fetchRowId(
            context.gameConfig,
            'rooms',
            {name: CrossServerHouseAssignment.SECOND_HOUSE}
        );
        await E2eSeedAndRestoreApi.updateWithPreserve(
            context.gameConfig,
            context.e2eGroup,
            'config',
            {scope: teleportRoomPath.shift(), path: teleportRoomPath.join('/')},
            {value: String(houseId)}
        );
        return Object.assign({[ActionsConst.DEATH.CONFIG_PATHS.TELEPORT_ROOM_ID]: houseId}, configValues);
    }

    static async expectAliveOnSecondServer(context)
    {
        await DeathReviveSteps.expectRevivedInTown(
            Object.assign({}, context, {gameConfig: context.secondServerConfig}),
            CrossServerHouseAssignment.SECOND_HOUSE
        );
    }

    static async expectRevivedOnSecondServer(context)
    {
        expect(
            await DeathReviveSteps.expectTownGameOverMessage(context, 0),
            'The game over box tells the player revives in the second house'
        ).toBe(CrossServerHouseAssignment.SECOND_HOUSE);
        await TestCrossServerDeaths.expectAliveOnSecondServer(context);
    }

    static async killInForest(context, configValues)
    {
        await DeathReviveSteps.prepareDeath(context, await TestCrossServerDeaths.assignSecondServerTown(context, configValues));
        await DeathReviveSteps.killPlayerInForest(
            context,
            await DeathReviveSteps.enterForest(context),
            'The player died in the forest on server-1'
        );
    }

    static async runAutoReviveTest(context)
    {
        await TestCrossServerDeaths.killInForest(context, {});
        await TestCrossServerDeaths.expectRevivedOnSecondServer(context);
    }

    static async runTeamMemberRevivedTest(context)
    {
        let {page, gameConfig} = context;
        await DeathReviveSteps.prepareDeath(context, await TestCrossServerDeaths.assignSecondServerTown(context, {}));
        let [member, owner] = await TeamSteps.enterPlayers(context, 2);
        await TeamSteps.formTeam(gameConfig, owner, [member]);
        await Login.moveThroughChangePoint(page, gameConfig, Login.TOWN_ROOM_NAME, Login.FOREST_ROOM_NAME, member.playerName);
        await DeathReviveShowcase.lowerLife(context);
        await DeathReviveSteps.killPlayerInForest(context, {}, 'The team member died in the forest on server-1');
        await TestCrossServerDeaths.expectRevivedOnSecondServer(context);
        await TeamSteps.expectMemberBox(member, owner);
        await TeamSteps.expectTeams(
            context.secondServerConfig,
            [[owner.playerId, TeamSteps.sortedIds([owner, member])]],
            'Server-2 holds the team of the member revived there with its owner on server-1'
        );
    }

    static async runClanMemberRevivedTest(context)
    {
        let {page, gameConfig} = context;
        await DeathReviveSteps.prepareDeath(context, await TestCrossServerDeaths.assignSecondServerTown(context, {}));
        let {players} = await ClanSteps.enterWithClan(context, 2, 1);
        let member = players[0];
        await Login.moveThroughChangePoint(page, gameConfig, Login.TOWN_ROOM_NAME, Login.FOREST_ROOM_NAME, member.playerName);
        await DeathReviveShowcase.lowerLife(context);
        await DeathReviveSteps.killPlayerInForest(context, {}, 'The clan member died in the forest on server-1');
        await TestCrossServerDeaths.expectRevivedOnSecondServer(context);
        await expect(page.locator(Selectors.clans.container), 'The clan member revived on server-2 keeps its clan panel')
            .toHaveCount(1, {timeout: TimeConstants.SERVER_RESPONSE});
        await ClanSteps.expectStat(
            context.secondServerConfig,
            member,
            CrossServerHouseAssignment.SECOND_HOUSE,
            true,
            'The clan member revived on server-2 keeps its clan modifier once'
        );
    }

    static async runManualReviveTest(context)
    {
        await TestCrossServerDeaths.killInForest(context, DeathReviveSteps.MANUAL_REVIVE_CONFIG);
        await DeathReviveSteps.expectReviveWait(context);
        await DeathReviveSteps.requestReviveInForest(context);
        await TestCrossServerDeaths.expectAliveOnSecondServer(context);
    }

    static async runKeptRestorationItemTest(context)
    {
        let restorationItemKey = await DeathReviveSteps.killPlayerAskedForTheItem(
            context,
            await TestCrossServerDeaths.assignSecondServerTown(context)
        );
        await DeathReviveShowcase.clickButton(context, Selectors.gameOver.restorationItemKeepButton);
        await TestCrossServerDeaths.expectRevivedOnSecondServer(context);
        await DeathReviveSteps.expectRestorationItemQuantity(context, restorationItemKey, 1);
    }

    static async runOfflineReviveAfterNewerLoginTest(context)
    {
        let {page, secondPage, gameConfig, e2eGroup, longRun} = context;
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        await DeathReviveSteps.prepareDeath(context, {
            [ActionsConst.DEATH.CONFIG_PATHS.AUTO_REVIVE]: true,
            [ActionsConst.DEATH.CONFIG_PATHS.GAME_OVER_TIME_OUT]: TestCrossServerDeaths.OFFLINE_REVIVE_GAME_OVER_MS
        });
        await DeathReviveSteps.killPlayerInForest(context, await DeathReviveSteps.enterForest(context), 'The player died on server-1');
        await expect.poll(
            async () => await ForestEnemyKill.fetchStoredLife(gameConfig, gameConfig.e2ePlayerName),
            {message: 'The death on server-1 is stored', timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(0);
        await page.close();
        await expect.poll(
            async () => await LoginServerApi.fetchActiveSessionsCount(gameConfig, gameConfig.e2eUsername),
            {message: 'The dead player left server-1 before its revive time', timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(0);
        await CrossServerHouseAssignment.storePlayerInHouse(context, gameConfig.e2ePlayerName, 0);
        await E2eSeedAndRestoreApi.updatePlayerStats(gameConfig, e2eGroup, gameConfig.e2ePlayerName, row => Number(row.base_value) - 1);
        await Login.loginRootPlayer(secondPage, secondServerConfig, longRun);
        await secondPage.waitForTimeout(CrossServerHouseAssignment.QUIET_MS);
        let newerData = await E2eSeedAndRestoreApi.fetchPlayerData(gameConfig, gameConfig.e2ePlayerName);
        await secondPage.waitForTimeout(TestCrossServerDeaths.OFFLINE_REVIVE_GAME_OVER_MS);
        let storedData = await E2eSeedAndRestoreApi.fetchPlayerData(gameConfig, gameConfig.e2ePlayerName);
        expect(storedData, 'The server-1 offline revive never writes over the server-2 login data').toEqual(newerData);
    }

    static async leaveDead(page, gameConfig)
    {
        await page.goto('about:blank');
        await expect.poll(
            async () => await LoginServerApi.fetchActiveSessionsCount(gameConfig, gameConfig.e2eUsername),
            {message: 'The dead player left server-1 before its revive time', timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(0);
    }

    static async runSameServerLoginBeforeReviveTest(context)
    {
        let {page, gameConfig, longRun} = context;
        await DeathReviveSteps.killPlayerCarryingItems(context, {[ActionsConst.DEATH.CONFIG_PATHS.TELEPORT_ENABLED]: false}, 0);
        await TestCrossServerDeaths.leaveDead(page, gameConfig);
        await Login.loginToSelection(page, gameConfig.e2eUsername, gameConfig.e2ePassword, longRun);
        test.setTimeout(test.info().timeout + context.gameOverTimeOut);
        await page.waitForTimeout(context.gameOverTimeOut + CrossServerHouseAssignment.QUIET_MS);
        expect(await Login.selectPlayer(page, gameConfig.e2ePlayerName), 'The player is selected').toBe(true);
        await page.click(Selectors.characterSelect.selectorSubmit);
        await Navigation.waitForRoom(page, Login.FOREST_ROOM_NAME, TimeConstants.forLongRun(TimeConstants.SCENE_LOAD, longRun));
        await page.waitForTimeout(CrossServerHouseAssignment.QUIET_MS);
        let joinedPlayer = await DeathReviveSteps.fetchPlayer(context, Login.FOREST_ROOM_NAME);
        expect(
            {isDead: GameConst.STATUS.DEATH === joinedPlayer.inState, hasLife: 0 < Number(joinedPlayer.life)},
            'A player that logs in again on the same server and joins once its game over time passed offline joins revived'
        ).toEqual({isDead: false, hasLife: true});
    }

    static async runOtherServerRestoredDeathTest(context)
    {
        let {page, gameConfig, longRun} = context;
        let gameOverTimeOut = TestCrossServerDeaths.OFFLINE_REVIVE_GAME_OVER_MS;
        await DeathReviveSteps.prepareDeath(context, {
            [ActionsConst.DEATH.CONFIG_PATHS.AUTO_REVIVE]: true,
            [ActionsConst.DEATH.CONFIG_PATHS.TELEPORT_ENABLED]: false,
            [ActionsConst.DEATH.CONFIG_PATHS.GAME_OVER_TIME_OUT]: gameOverTimeOut
        });
        await DeathReviveSteps.killPlayerInForest(context, await DeathReviveSteps.enterForest(context), 'The player died on server-1');
        let killedAt = Date.now();
        await TestCrossServerDeaths.leaveDead(page, gameConfig);
        let leftAt = Date.now();
        let secondServerConfig = await CrossServerHouseAssignment.assignRoomsServersUrls(context, {
            [Login.FOREST_ROOM_NAME]: E2eServerInstances.forServer(gameConfig, CrossServerHouseAssignment.SECOND_SERVER).serverBaseUrl,
            [Login.TOWN_ROOM_NAME]: E2eServerInstances.fetchAllServersUrls()[0]
        });
        await page.waitForTimeout(Math.max(0, killedAt + TestCrossServerDeaths.OTHER_SERVER_JOIN_DELAY_MS - Date.now()));
        await Login.loginRootPlayer(page, gameConfig, longRun);
        await Navigation.waitForRoom(page, Login.FOREST_ROOM_NAME, TimeConstants.forLongRun(TimeConstants.SCENE_LOAD, longRun));
        await expect.poll(
            async () => Number((await GameplayE2eStateApi.fetchPlayer(secondServerConfig, Login.FOREST_ROOM_NAME, gameConfig.e2ePlayerName)).life),
            {
                message: 'The player that died on server-1 revives on server-2 once its game over time passed, not a full new one',
                timeout: Math.max(
                    0,
                    leftAt + gameOverTimeOut + CrossServerHouseAssignment.QUIET_MS + ActionsConst.DEATH.DEFAULTS.SECOND_MS - Date.now()
                )
            }
        ).toBeGreaterThan(0);
    }

    static run()
    {
        test.describe('Cross Server Deaths', () => {
            test('the offline revive of a player that left dead never writes over its newer login on server-2', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerDeaths.runOfflineReviveAfterNewerLoginTest({page, secondPage, screenshots, gameConfig, e2eGroup, longRun});
            });
            test('a player that died on server-1 and joins its room on server-2 revives once its game over time passed', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerDeaths.runOtherServerRestoredDeathTest({page, screenshots, gameConfig, e2eGroup, longRun});
            });
            test('a dead player that logs in again on the same server and joins after its game over time joins revived', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerDeaths.runSameServerLoginBeforeReviveTest({page, screenshots, gameConfig, e2eGroup, longRun});
            });
            test('a player killed on server-1 revives alive in the death town room of server-2', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerDeaths.runAutoReviveTest({page, screenshots, gameConfig, e2eGroup, longRun});
            });
            test('a team member killed on server-1 revives in the death town room of server-2 keeping its team', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerDeaths.runTeamMemberRevivedTest({page, secondPage, screenshots, gameConfig, e2eGroup, longRun});
            });
            test('a clan member killed on server-1 revives in the death town room of server-2 keeping its clan', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerDeaths.runClanMemberRevivedTest({page, secondPage, screenshots, gameConfig, e2eGroup, longRun});
            });
            test('without the auto revive the Revive button sends the player alive to the death town room of server-2', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerDeaths.runManualReviveTest({page, screenshots, gameConfig, e2eGroup, longRun});
            });
            test('a player keeping its restoration item revives in the death town room of server-2 with the item kept', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerDeaths.runKeptRestorationItemTest({page, screenshots, gameConfig, e2eGroup, longRun});
            });
        });
    }

}

TestCrossServerDeaths.run();
