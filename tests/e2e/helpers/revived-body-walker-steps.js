/**
 *
 * Reldens - Revived Body Walker Steps
 *
 * The death revived body steps of the death specs with another player, the walker: the player is killed in the forest
 * by the configured enemy with a real hit (the death teleport off, so it revives in place; CombatSkillCasting enters
 * the forest with that enemy placed next to the player) once the walker, logged in on the second page and moved to the
 * forest, stands next to it and the player stands still; the death position is read once the server holds the player
 * dead and every enemy is disabled; the walker is placed on the death position; and the walker is sent by a pointer
 * move from its start position to a target tile until it touches the target contact or stands still on that tile, then
 * placed back on its start position.
 *
 */

const { expect } = require('@playwright/test');
const { DeathReviveSteps } = require('./death-revive-steps');
const { CombatSkillCasting } = require('./combat-skill-casting');
const { TestCombatDeath } = require('./test-combat-death');
const { TeamSteps } = require('./team-steps');
const { RoomObjectsApi } = require('./room-objects-api');
const { RoomMovementApi } = require('./room-movement-api');
const { RoomMessagesRecorder } = require('./room-messages-recorder');
const { Login } = require('./login');
const { TimeConstants } = require('./time-constants');
const { GameConst } = require('../../../lib/game/constants');

class RevivedBodyWalkerSteps
{

    static WALKER_SUFFIX = '2';

    static async killWithEnemy(context, combat)
    {
        let gameConfig = context.gameConfig;
        await TestCombatDeath.killPlayerWithEnemyAttack(
            context.page,
            gameConfig,
            combat.enemyKey,
            TimeConstants.ENEMY_KILL
        );
        return await TestCombatDeath.waitForServerDeath(gameConfig, Login.FOREST_ROOM_NAME, combat.playerName);
    }

    static async killNextToWalker(context)
    {
        await DeathReviveSteps.prepareDeath(context, DeathReviveSteps.TELEPORT_OFF);
        let combat = await CombatSkillCasting.prepareEnemyTarget(context.page, context.gameConfig, context.longRun);
        let walker = {page: context.secondPage, playerName: context.gameConfig.e2ePlayerName2};
        await Login.loginRootPlayer(
            walker.page,
            context.gameConfig,
            context.longRun,
            RevivedBodyWalkerSteps.WALKER_SUFFIX
        );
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
        let died = await RevivedBodyWalkerSteps.killWithEnemy(context, combat);
        await RoomObjectsApi.disableEnemies(context.gameConfig, Login.FOREST_ROOM_NAME, true);
        let dead = await RoomMovementApi.fetchPlayer(context.gameConfig, Login.FOREST_ROOM_NAME, combat.playerName);
        expect([dead.x, dead.y], 'The dead body stays where the player died').toEqual([died.x, died.y]);
        return {walker, placed, died, dead};
    }

    static async placeWalkerOnDeathPosition(context, walker, dead)
    {
        let placed = await RoomMovementApi.placePlayer(
            context.gameConfig,
            Login.FOREST_ROOM_NAME,
            walker.playerName,
            {x: dead.x, y: dead.y}
        );
        expect(placed.position, 'The walker stands on the death position: '+placed.error).toEqual(
            {x: dead.x, y: dead.y}
        );
    }

    static async walkIntoTarget(context, walkToTarget)
    {
        let walkerName = walkToTarget.walker.playerName;
        let targetTile = walkToTarget.targetTile;
        let startPosition = walkToTarget.startPosition;
        await RoomMovementApi.placePlayer(context.gameConfig, Login.FOREST_ROOM_NAME, walkerName, startPosition);
        await RoomMessagesRecorder.sendMessage(walkToTarget.walker.page, {
            act: GameConst.POINTER,
            column: targetTile[0],
            row: targetTile[1]
        });
        let walk = await RoomMovementApi.collectTrail(
            async () => RoomMovementApi.fetchPlayer(context.gameConfig, Login.FOREST_ROOM_NAME, walkerName),
            (snapshot) => snapshot.contacts.includes(walkToTarget.targetContact)
                || (targetTile[0] === snapshot.currentCol && targetTile[1] === snapshot.currentRow
                    && 0 === snapshot.pathSteps && 0 === snapshot.velocityX && 0 === snapshot.velocityY),
            TimeConstants.SERVER_RESPONSE
        );
        await RoomMovementApi.placePlayer(context.gameConfig, Login.FOREST_ROOM_NAME, walkerName, startPosition);
        return walk.last;
    }

}

module.exports.RevivedBodyWalkerSteps = RevivedBodyWalkerSteps;
