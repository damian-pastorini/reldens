/**
 *
 * Reldens - Test Death Revived Body
 *
 * Tests the body of a player revived in place (the death teleport is off; CombatSkillCasting enters the forest with the
 * configured enemy placed next to the player, every other enemy disabled and the player skills recorded, and that enemy
 * kills the player with a real hit): after the revive the player body is back in the room physics world (so it
 * collides again), the player walks with a tap move two tiles away, and its attack skill hits the enemy again (the
 * attack range check is off for the group); a player killed while its held key presses it against a wall (placed on
 * the tile before a wall, ISSUE #460) revives standing where the same player rests against that wall once its key is
 * released (the pressed body sits a few pixels inside the wall, the soft contact of the physics, ISSUE #505 false), and
 * stays still there, the other enemies disabled after the death so no contact moves it. Another player placed next to the player before its death (the death
 * position is read once the server holds the player dead, since the enemy attack placement can move the player to a
 * free tile pair and the enemy contact can push it, and the dead body keeps that position; its tile comes from that
 * position, since a body out of the world has no map to give its tiles) walks with a pointer move
 * onto the dead player tile, standing still there without colliding (the dead body is out of the world) and, once the
 * player revived in place, the same pointer move collides with it on its way (the dead body can stand off its tile
 * center, so the walk waits for the contact or the walker standing still on the tile, never only its tile entry; the
 * contact is sampled and can end between two samples while the blocked walker rests against the body, so a walker that
 * stops farther from the revived player real position than the same walk ended through the dead body, with no
 * collision, counts as blocked by it). A
 * player revived in place while the other player stands on its death position (ISSUE #557) revives on the nearest free
 * tile, one to WorldConst.ARRIVAL_FREE_TILE_RADIUS tiles away, and its REVIVED message carries that position; with the
 * four straight tiles around its death tile closed too (their path finder grid nodes made not walkable, a dead end), a
 * diagonal tile counts only when both tiles next to it are walkable, so no diagonal is reached across a corner, no
 * tile is free within that radius and the player revives on its death position (the warning logged, the physics then
 * pushes: the REVIVED message is sent after the stats save, so it can carry the pushed position, never a neighbour tile
 * center and always within a tile of the death position).
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { DeathReviveSteps } = require('./helpers/death-revive-steps');
const { CombatSkillCasting } = require('./helpers/combat-skill-casting');
const { TestCombatDeath } = require('./helpers/test-combat-death');
const { Navigation } = require('./helpers/navigation');
const { TeamSteps } = require('./helpers/team-steps');
const { RoomObjectsApi } = require('./helpers/room-objects-api');
const { RoomMovementApi } = require('./helpers/room-movement-api');
const { RoomMessagesRecorder } = require('./helpers/room-messages-recorder');
const { GameplayE2eStateApi } = require('./helpers/gameplay-e2e-state-api');
const { GameConst } = require('../../lib/game/constants');
const { Login } = require('./helpers/login');
const { TimeConstants } = require('./helpers/time-constants');
const { ActionsConst } = require('../../lib/actions/constants');
const { WorldConst } = require('../../lib/world/constants');
const { sc } = require('@reldens/utils');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestDeathRevivedBody
{

    static TELEPORT_OFF = {[ActionsConst.DEATH.CONFIG_PATHS.TELEPORT_ENABLED]: false};
    static ATTACK_SHORT = 'attackShort';
    static DIRECT_ATTACK = {criticalChance: 0, range: 0};
    static WALK_TILES = 2;
    static WALKER_SUFFIX = '2';
    static WALL_KEYS = {'1,0': 'ArrowRight', '-1,0': 'ArrowLeft', '0,1': 'ArrowDown', '0,-1': 'ArrowUp'};
    static QUIET_MS = 1500;
    static WALL_CONTACT = 'wall';
    static NEIGHBOUR_OFFSETS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    static DIAGONAL_OFFSETS = [[-1, -1], [1, -1], [-1, 1], [1, 1]];

    static async runRevivedBodyTest(context)
    {
        await DeathReviveSteps.prepareDeath(context, TestDeathRevivedBody.TELEPORT_OFF);
        let combat = await CombatSkillCasting.prepareEnemyTarget(context.page, context.gameConfig, context.longRun);
        await CombatSkillCasting.changeSkill(
            combat,
            context.e2eGroup,
            TestDeathRevivedBody.ATTACK_SHORT,
            TestDeathRevivedBody.DIRECT_ATTACK
        );
        await TestCombatDeath.killPlayerWithEnemyAttack(
            context.page,
            context.gameConfig,
            combat.enemyKey,
            TimeConstants.ENEMY_KILL
        );
        let revivedPlayer = await DeathReviveSteps.expectAliveInForest(context);
        expect(revivedPlayer.bodyInWorld, 'The revived player body is back in the room physics world').toBe(true);
        await Navigation.moveToWorldPoint(
            context.page,
            revivedPlayer.x + TestDeathRevivedBody.WALK_TILES * Navigation.TILE_SIZE,
            revivedPlayer.y
        );
        await expect.poll(
            async () => [await DeathReviveSteps.fetchPlayer(context, Login.FOREST_ROOM_NAME)].map(
                (walkedPlayer) => [walkedPlayer.x, walkedPlayer.y]
            ).pop(),
            {message: 'The revived player walks', timeout: TimeConstants.SERVER_RESPONSE}
        ).not.toEqual([revivedPlayer.x, revivedPlayer.y]);
        await CombatSkillCasting.targetEnemy(context.page, combat);
        let hit = await CombatSkillCasting.castSkill(context.page, combat, TestDeathRevivedBody.ATTACK_SHORT, 1);
        expect(hit, 'The revived player attack hits the enemy').toBeTruthy();
    }

    static async runRevivedAgainstWallTest(context)
    {
        let {page, gameConfig} = context;
        await DeathReviveSteps.prepareDeath(context, TestDeathRevivedBody.TELEPORT_OFF);
        let combat = await CombatSkillCasting.prepareEnemyTarget(page, gameConfig, context.longRun);
        let beforeWall = await RoomObjectsApi.placePlayerBeforeWall(page, gameConfig, Login.FOREST_ROOM_NAME, TimeConstants.SCENE_LOAD);
        expect(beforeWall.position, 'The player stands on the tile before a wall: '+beforeWall.error).toBeTruthy();
        let wallKey = TestDeathRevivedBody.WALL_KEYS[beforeWall.direction.join(',')];
        await TestDeathRevivedBody.pressWall(context, wallKey);
        await TestCombatDeath.killPlayerWithEnemyAttack(page, gameConfig, combat.enemyKey, TimeConstants.ENEMY_KILL);
        await page.keyboard.up(wallKey);
        let dead = await TestCombatDeath.waitForServerDeath(gameConfig, Login.FOREST_ROOM_NAME, gameConfig.e2ePlayerName);
        await RoomObjectsApi.disableEnemies(gameConfig, Login.FOREST_ROOM_NAME);
        await DeathReviveSteps.expectAliveInForest(context);
        let revived = await TestDeathRevivedBody.fetchSettledPlayer(context);
        await TestDeathRevivedBody.pressWall(context, wallKey);
        await page.keyboard.up(wallKey);
        let wallContact = await TestDeathRevivedBody.fetchSettledPlayer(context);
        expect(
            [revived.x, revived.y],
            'The player killed while pressing a wall (dead at '+sc.toJsonString([dead.x, dead.y])+') revives standing where'
                +' it rests against that wall once its key is released, the pressed depth away from its death position'
        ).toEqual([wallContact.x, wallContact.y]);
        await page.waitForTimeout(TestDeathRevivedBody.QUIET_MS);
        let stillPlayer = await DeathReviveSteps.fetchPlayer(context, Login.FOREST_ROOM_NAME);
        expect([stillPlayer.x, stillPlayer.y], 'The revived player stays still on the wall contact position')
            .toEqual([revived.x, revived.y]);
    }

    static async pressWall(context, wallKey)
    {
        await context.page.keyboard.down(wallKey);
        await expect.poll(
            async () => (await RoomMovementApi.fetchPlayer(
                context.gameConfig,
                Login.FOREST_ROOM_NAME,
                context.gameConfig.e2ePlayerName
            )).contacts,
            {message: 'The held key presses the player against the wall', timeout: TimeConstants.SERVER_RESPONSE}
        ).toContain(TestDeathRevivedBody.WALL_CONTACT);
    }

    static async fetchSettledPlayer(context)
    {
        await RoomMovementApi.waitForPlayerSettled(
            context.gameConfig,
            Login.FOREST_ROOM_NAME,
            context.gameConfig.e2ePlayerName,
            TimeConstants.SERVER_RESPONSE
        );
        return await DeathReviveSteps.fetchPlayer(context, Login.FOREST_ROOM_NAME);
    }

    static async walkIntoTarget(context, walker, startPosition, targetTile, targetContact)
    {
        await RoomMovementApi.placePlayer(context.gameConfig, Login.FOREST_ROOM_NAME, walker.playerName, startPosition);
        await RoomMessagesRecorder.sendMessage(walker.page, {
            act: GameConst.POINTER,
            column: targetTile[0],
            row: targetTile[1]
        });
        let walk = await RoomMovementApi.collectTrail(
            async () => RoomMovementApi.fetchPlayer(context.gameConfig, Login.FOREST_ROOM_NAME, walker.playerName),
            (snapshot) => snapshot.contacts.includes(targetContact)
                || (targetTile[0] === snapshot.currentCol && targetTile[1] === snapshot.currentRow
                    && 0 === snapshot.pathSteps && 0 === snapshot.velocityX && 0 === snapshot.velocityY),
            TimeConstants.SERVER_RESPONSE
        );
        await RoomMovementApi.placePlayer(context.gameConfig, Login.FOREST_ROOM_NAME, walker.playerName, startPosition);
        return walk.last;
    }

    static async killNextToWalker(context)
    {
        await DeathReviveSteps.prepareDeath(context, TestDeathRevivedBody.TELEPORT_OFF);
        let combat = await CombatSkillCasting.prepareEnemyTarget(context.page, context.gameConfig, context.longRun);
        let walker = {page: context.secondPage, playerName: context.gameConfig.e2ePlayerName2};
        await Login.loginRootPlayer(walker.page, context.gameConfig, context.longRun, TestDeathRevivedBody.WALKER_SUFFIX);
        await TeamSteps.changeScene(context, walker, Login.TOWN_ROOM_NAME, Login.FOREST_ROOM_NAME);
        let placed = await RoomObjectsApi.placePlayerNearPlayer(
            context.gameConfig,
            Login.FOREST_ROOM_NAME,
            walker.playerName,
            combat.playerName
        );
        expect(placed.position, 'The walker is placed next to the player: '+placed.error).toBeTruthy();
        await RoomMovementApi.waitForPlayerStill(
            context.gameConfig,
            Login.FOREST_ROOM_NAME,
            combat.playerName,
            TimeConstants.SERVER_RESPONSE
        );
        await RoomMessagesRecorder.start(context.page);
        await TestCombatDeath.killPlayerWithEnemyAttack(context.page, context.gameConfig, combat.enemyKey, TimeConstants.ENEMY_KILL);
        let died = await TestCombatDeath.waitForServerDeath(context.gameConfig, Login.FOREST_ROOM_NAME, combat.playerName);
        await RoomObjectsApi.disableEnemies(context.gameConfig, Login.FOREST_ROOM_NAME, true);
        let dead = await RoomMovementApi.fetchPlayer(context.gameConfig, Login.FOREST_ROOM_NAME, combat.playerName);
        expect([dead.x, dead.y], 'The dead body stays where the player died').toEqual([died.x, died.y]);
        return {walker, placed, died, dead};
    }

    static async runOccupiedReviveTileTest(context)
    {
        let {walker, dead} = await TestDeathRevivedBody.killNextToWalker(context);
        await RoomMovementApi.placePlayer(context.gameConfig, Login.FOREST_ROOM_NAME, walker.playerName, {x: dead.x, y: dead.y});
        let revived = await DeathReviveSteps.expectAliveInForest(context);
        let tilesAway = Math.max(
            Math.round(Math.abs(dead.x - revived.x) / Navigation.TILE_SIZE),
            Math.round(Math.abs(dead.y - revived.y) / Navigation.TILE_SIZE)
        );
        expect(
            0 < tilesAway && WorldConst.ARRIVAL_FREE_TILE_RADIUS >= tilesAway,
            'A player revived in place while another player stands on its death tile revives on a free tile, '+tilesAway+' tiles away'
        ).toBe(true);
        let revivedMessage = [...await RoomMessagesRecorder.fetchMessages(context.page, GameConst.REVIVED)].pop();
        expect([revivedMessage?.x, revivedMessage?.y], 'The revived message carries the free tile position').toEqual([revived.x, revived.y]);
    }

    static async runClosedReviveSpotTest(context)
    {
        let {walker, dead} = await TestDeathRevivedBody.killNextToWalker(context);
        await RoomMovementApi.placePlayer(context.gameConfig, Login.FOREST_ROOM_NAME, walker.playerName, {x: dead.x, y: dead.y});
        let deadTile = [Math.floor(dead.x / Navigation.TILE_SIZE), Math.floor(dead.y / Navigation.TILE_SIZE)];
        for(let neighbourOffset of TestDeathRevivedBody.NEIGHBOUR_OFFSETS){
            let column = deadTile[0] + neighbourOffset[0];
            let row = deadTile[1] + neighbourOffset[1];
            let closed = await GameplayE2eStateApi.changeRoomProperty(
                context.gameConfig,
                context.e2eGroup,
                Login.FOREST_ROOM_NAME,
                'roomWorld/pathFinder/grid/nodes/'+row+'/'+column+'/walkable',
                false
            );
            expect(closed.value, 'The tile '+column+','+row+' next to the death tile is closed: '+closed.error).toBe(false);
        }
        await DeathReviveSteps.expectAliveInForest(context);
        let revivedMessage = [...await RoomMessagesRecorder.fetchMessages(context.page, GameConst.REVIVED)].pop();
        let revivedPosition = [Math.round(revivedMessage?.x), Math.round(revivedMessage?.y)];
        let neighbourCenters = [...TestDeathRevivedBody.NEIGHBOUR_OFFSETS, ...TestDeathRevivedBody.DIAGONAL_OFFSETS].map(offset => [
            (deadTile[0] + offset[0]) * Navigation.TILE_SIZE + Navigation.TILE_SIZE / 2,
            (deadTile[1] + offset[1]) * Navigation.TILE_SIZE + Navigation.TILE_SIZE / 2
        ].join(','));
        expect(
            [
                neighbourCenters.includes(revivedPosition.join(',')),
                Math.hypot(revivedPosition[0] - dead.x, revivedPosition[1] - dead.y) < Navigation.TILE_SIZE
            ],
            'A player revived in place whose death tile is taken and every tile around it closed keeps its death position'
                +' (no free tile within WorldConst.ARRIVAL_FREE_TILE_RADIUS): no neighbour tile center, and the REVIVED'
                +' message, read after the stats save, carries that position or the physics push from the other player'
                +' (dead at '+sc.toJsonString([dead.x, dead.y])+', revived at '+sc.toJsonString(revivedPosition)+')'
        ).toEqual([false, true]);
    }

    static async runOtherPlayerBodyTest(context)
    {
        let {walker, placed, died, dead} = await TestDeathRevivedBody.killNextToWalker(context);
        let deadContact = 'player:'+(await context.page.evaluate(() => window.reldens.activeRoomEvents.room.sessionId));
        let deadTile = [Math.floor(dead.x / Navigation.TILE_SIZE), Math.floor(dead.y / Navigation.TILE_SIZE)];
        expect((await DeathReviveSteps.fetchPlayer(context, Login.FOREST_ROOM_NAME)).bodyInWorld, 'The dead body is removed')
            .toBe(false);
        let throughDead = await TestDeathRevivedBody.walkIntoTarget(context, walker, placed.position, deadTile, deadContact);
        expect(
            [throughDead.currentCol, throughDead.currentRow, throughDead.contacts.includes(deadContact)],
            'The other player walks onto the dead player tile without colliding'
        ).toEqual([deadTile[0], deadTile[1], false]);
        let revived = await DeathReviveSteps.expectAliveInForest(context);
        expect(revived.bodyInWorld, 'The revived body is back').toBe(true);
        let intoRevived = await TestDeathRevivedBody.walkIntoTarget(context, walker, placed.position, deadTile, deadContact);
        let freeWalkDistance = Math.hypot(throughDead.x - revived.x, throughDead.y - revived.y);
        let isBlocked = freeWalkDistance + 1 < Math.hypot(intoRevived.x - revived.x, intoRevived.y - revived.y);
        expect(
            intoRevived.contacts.includes(deadContact) || isBlocked,
            'The other player collides with the revived player on its way to the revived player tile, a contact or stopped'
                +' farther from the revived player real position than the same walk ended through the dead body (the death, revive,'
                +' walker start and walker end positions: '
                +sc.toJsonString([[died.x, died.y], [revived.x, revived.y], placed.position, [intoRevived.x, intoRevived.y]])+')'
        ).toBe(true);
    }

    static run()
    {
        test.describe('Death Revived Body', () => {
            test('another player walks through the dead player body and collides with it once revived', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathRevivedBody.runOtherPlayerBodyTest({page, secondPage, screenshots, gameConfig, e2eGroup, longRun});
            });
            test('a player revived in place while another player stands on its death tile revives on a free tile', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathRevivedBody.runOccupiedReviveTileTest({page, secondPage, screenshots, gameConfig, e2eGroup, longRun});
            });
            test('a player revived in place on a taken death tile with every tile around it closed keeps its death position', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathRevivedBody.runClosedReviveSpotTest({page, secondPage, screenshots, gameConfig, e2eGroup, longRun});
            });
            test('player killed while pressing a wall revives standing on its death position', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathRevivedBody.runRevivedAgainstWallTest({page, screenshots, gameConfig, e2eGroup, longRun});
            });
            test('player revived in place walks, collides and casts its skills again', async ({ page, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestDeathRevivedBody.runRevivedBodyTest({page, screenshots, gameConfig, e2eGroup, longRun});
            });
        });
    }

}

TestDeathRevivedBody.run();
