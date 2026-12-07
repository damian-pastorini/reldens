/**
 *
 * Reldens - Player State Reset
 *
 * Captures and restores player stats, room state, and inventory equipped status between
 * e2e tests to ensure isolation. Every reset belongs to one parallel spec group (ParallelSpecGroups) and only touches
 * that group: it first waits until no scene room holds a player of the group (the closed page of the previous test
 * makes its session leave, and the room leave saves the player and then removes it, so its pending save never
 * overwrites the restored state and its body never stays in a room the next test uses; a session still there after the
 * wait, left by a room leave that failed, is removed with its team and its active player entry), the teams owned by the
 * group players (a team left with no players), the team invites they sent and their team records of a scene change are
 * cleared (the teams plugin keeps them over a new login), then the group players are
 * reset to full HP (every stat value and base value back to the captured base value, so a level up of an earlier test
 * that raised the stored base never leaves a value below its base for the next test), placed on the default return point of the group start room, have all equipped items unequipped
 * and their scores and score details back to the rows captured on the setup (a kill of an earlier test never leaves a
 * score row the next test does not expect), the live objects and skills properties changed by the group (LiveObjectsOverrides) are restored, and the
 * enemies and the random movement are restored and the drops left by the tests removed only in the group rooms. The
 * exclusive group runs after every other group ended, so its reset also restores the seeded rows, the config values and
 * the live overrides every other group left from its last test (a clan level modifier seeded by the last social test
 * would else be loaded twice by the first exclusive clan).
 *
 */

const { setTimeout: waitMs } = require('timers/promises');
const { Logger, sc } = require('@reldens/utils');
const { TestDataSetup } = require('./test-data-setup');
const { RoomEnemiesReset } = require('./room-enemies-reset');
const { DropsProbe } = require('./drops-probe');
const { RoomMovementState } = require('./room-movement-state');
const { LiveObjectsOverrides } = require('./live-objects-overrides');
const { ServerEventsRecorder } = require('./server-events-recorder');
const { SecurityState } = require('./security-state');
const { E2eSeedAndRestoreEndpoints } = require('./e2e-seed-and-restore-endpoints');
const { ParallelSpecGroups } = require('./parallel-spec-groups');

class PlayerStateReset
{
    static LEAVE_CHECKS = 100;
    static LEAVE_CHECK_MS = 100;
    static SCORES_ENTITIES = ['scores', 'scoresDetail'];

    static async captureSnapshots(dataServer, config)
    {
        let snapshots = {};
        for(let testUser of ParallelSpecGroups.fetchAllUsers(config)){
            let user = await dataServer.getEntity('users').loadOneBy('username', testUser.username);
            if(!user){
                continue;
            }
            let players = await dataServer.getEntity('players').loadBy('user_id', user.id);
            if(!players || !players.length){
                continue;
            }
            let matched = players.find(p => p.name === testUser.playerName) || players[0];
            let playerId = matched.id;
            Logger.info('[player-state-reset] Snapshot for: '+matched.name+' (id: '+playerId+')');
            let stats = await dataServer.getEntity('playersStats').loadBy('player_id', playerId);
            let state = await dataServer.getEntity('playersState').loadOneBy('player_id', playerId);
            let inventoryItems = await dataServer.getEntity('itemsInventory').loadBy('owner_id', playerId);
            snapshots[String(playerId)] = {
                stats,
                state,
                inventoryItems: inventoryItems || [],
                scoresRows: await PlayerStateReset.loadScoresRows(dataServer, playerId),
                userId: user.id,
                username: testUser.username,
                playerName: matched.name
            };
        }
        Logger.info('[player-state-reset] Snapshots captured for '+Object.keys(snapshots).length+' players.');
        return snapshots;
    }

    static async restorePlayerStats(dataServer, stats)
    {
        for(let stat of stats){
            await dataServer.getEntity('playersStats').updateById(stat.id, {value: stat.base_value, base_value: stat.base_value});
        }
    }

    static async restorePlayerInventory(dataServer, playerId, inventoryItems)
    {
        let inventoryRepository = dataServer.getEntity('itemsInventory');
        let snapshotItemsIds = inventoryItems.map((invItem) => String(invItem.id));
        let currentItems = await inventoryRepository.loadBy('owner_id', playerId) || [];
        let removedItems = currentItems.filter((currentItem) => -1 === snapshotItemsIds.indexOf(String(currentItem.id)));
        for(let removedItem of removedItems){
            await inventoryRepository.deleteById(removedItem.id);
        }
        Logger.info('[player-state-reset] Removed '+removedItems.length+' items added by the tests to player '+playerId);
        for(let invItem of inventoryItems){
            await dataServer.getEntity('itemsInventory').updateById(invItem.id, {
                'is_active': 0,
                qty: invItem.qty,
                remaining_uses: invItem.remaining_uses
            });
        }
    }

    static async loadScoresRows(dataServer, playerId)
    {
        let scoresRows = {};
        for(let entityKey of PlayerStateReset.SCORES_ENTITIES){
            scoresRows[entityKey] = await dataServer.getEntity(entityKey).loadBy('player_id', playerId) || [];
        }
        return scoresRows;
    }

    static async restorePlayerScores(dataServer, playerId, scoresRows)
    {
        for(let entityKey of PlayerStateReset.SCORES_ENTITIES){
            await PlayerStateReset.restorePlayerRows(
                dataServer.getEntity(entityKey),
                playerId,
                sc.get(scoresRows, entityKey, [])
            );
        }
    }

    static async restorePlayerRows(repository, playerId, snapshotRows)
    {
        let snapshotIds = snapshotRows.map(row => String(row.id));
        for(let currentRow of await repository.loadBy('player_id', playerId) || []){
            if(!snapshotIds.includes(String(currentRow.id))){
                await repository.deleteById(currentRow.id);
            }
        }
        for(let snapshotRow of snapshotRows){
            await repository.updateById(snapshotRow.id, TestDataSetup.copyRow(snapshotRow, {}));
        }
    }

    static async clearRewardsState(dataServer, playerId)
    {
        try {
            let rewardsStateRepo = dataServer.getEntity('rewardsEventsState');
            let existing = await rewardsStateRepo.loadBy('player_id', playerId);
            if(!existing || !existing.length){
                return;
            }
            let now = new Date();
            let todayString = now.getFullYear()
                +'-'+String(now.getMonth() + 1).padStart(2, '0')
                +'-'+String(now.getDate()).padStart(2, '0');
            for(let stateRow of existing){
                let readyState = { 'ready': true, 'date': todayString, 'complete': false };
                await rewardsStateRepo.updateById(stateRow.id, { 'state': JSON.stringify(readyState) });
            }
            Logger.info('[player-state-reset] Reset '+existing.length+' rewards states to ready for player '+playerId);
        } catch(error){
            Logger.warning('[player-state-reset] Could not reset rewards state for player '+playerId+': '+error.message);
        }
    }

    static async ensureTodayLogin(dataServer, userId)
    {
        try {
            let usersLoginRepo = dataServer.getEntity('usersLogin');
            await usersLoginRepo.create({ 'user_id': userId, 'login_date': sc.getCurrentDate() });
            Logger.info('[player-state-reset] Added users_login row for user '+userId);
        } catch(error){
            Logger.warning('[player-state-reset] Could not add users_login for user '+userId+': '+error.message);
        }
    }

    static async fetchStartPoint(dataServer, roomName)
    {
        let room = await dataServer.getEntity('rooms').loadOneBy('name', roomName);
        if(!room){
            Logger.error('[player-state-reset] Start room not found: '+roomName);
            return false;
        }
        let returnPoint = (await dataServer.getEntity('roomsReturnPoints').loadBy('room_id', room.id) || []).find(
            roomReturnPoint => 1 === Number(roomReturnPoint.is_default)
        );
        if(!returnPoint){
            Logger.error('[player-state-reset] Default return point not found for room: '+roomName);
            return false;
        }
        return {room_id: room.id, x: returnPoint.x, y: returnPoint.y, dir: returnPoint.direction};
    }

    static async fetchGroupsStartPoints(dataServer)
    {
        let startPoints = {};
        for(let groupKey of Object.keys(ParallelSpecGroups.GROUPS)){
            startPoints[groupKey] = await PlayerStateReset.fetchStartPoint(
                dataServer,
                ParallelSpecGroups.GROUPS[groupKey].startRoomName
            );
        }
        return startPoints;
    }

    static fetchGroupSnapshots(snapshots, groupUsers)
    {
        let groupUsernames = groupUsers.map(user => user.username);
        let groupSnapshots = {};
        for(let playerId of Object.keys(snapshots)){
            if(groupUsernames.includes(snapshots[playerId].username)){
                groupSnapshots[playerId] = snapshots[playerId];
            }
        }
        return groupSnapshots;
    }

    static async restoreSnapshots(dataServer, snapshots, startPoint)
    {
        for(let playerId of Object.keys(snapshots)){
            let snap = snapshots[playerId];
            await PlayerStateReset.restorePlayerStats(dataServer, snap.stats);
            await PlayerStateReset.restorePlayerInventory(dataServer, playerId, snap.inventoryItems || []);
            await PlayerStateReset.restorePlayerScores(dataServer, playerId, snap.scoresRows);
            await PlayerStateReset.clearRewardsState(dataServer, playerId);
            if(snap.userId){
                await PlayerStateReset.ensureTodayLogin(dataServer, snap.userId);
            }
            if(!snap.state){
                continue;
            }
            await dataServer.getEntity('playersState').updateById(snap.state.id, startPoint);
        }
        Logger.info('[player-state-reset] Players restored: '+Object.keys(snapshots).length);
    }

    static findTestPlayersSessions(createdInstances, playerNames)
    {
        let sessions = [];
        for(let instanceId of Object.keys(createdInstances)){
            let room = createdInstances[instanceId];
            if(!room.state?.players){
                continue;
            }
            PlayerStateReset.appendRoomTestSessions(sessions, room, playerNames);
        }
        return sessions;
    }

    static appendRoomTestSessions(sessions, room, playerNames)
    {
        for(let sessionId of room.state.players.keys()){
            if(playerNames.includes(room.state.players.get(sessionId).playerName)){
                sessions.push({room, sessionId});
            }
        }
    }

    static async waitForTestPlayersToLeave(createdInstances, snapshots)
    {
        let playerNames = Object.keys(snapshots).map(playerId => snapshots[playerId].playerName);
        for(let check = 0; check < PlayerStateReset.LEAVE_CHECKS; check++){
            let remaining = PlayerStateReset.findTestPlayersSessions(createdInstances, playerNames);
            if(0 === remaining.length){
                return true;
            }
            await waitMs(PlayerStateReset.LEAVE_CHECK_MS);
        }
        Logger.error('[player-state-reset] Test players still in a room after '+PlayerStateReset.LEAVE_CHECKS+' checks.');
        return false;
    }

    static removeStaleSessions(serverManager, snapshots)
    {
        let playerNames = Object.keys(snapshots).map(playerId => snapshots[playerId].playerName);
        let teams = sc.get(serverManager.featuresManager.featuresList?.teams?.package, 'teams', {});
        for(let staleSession of PlayerStateReset.findTestPlayersSessions(serverManager.roomsManager.createdInstances, playerNames)){
            let room = staleSession.room;
            let playerSchema = room.state.players.get(staleSession.sessionId);
            Logger.warning('[player-state-reset] Removing the session of '+playerSchema.playerName+' left by a failed room leave.');
            delete teams[playerSchema.currentTeam];
            room.removeAllPlayerReferences(playerSchema, staleSession.sessionId);
            room.loginManager.activePlayers.removeByRoomAndSessionId(staleSession.sessionId, room.roomId);
        }
    }

    static clearTeamsPlayersState(serverManager, snapshots)
    {
        let teamsPlugin = sc.get(serverManager.featuresManager.featuresList?.teams, 'package', {});
        let teams = sc.get(teamsPlugin, 'teams', {});
        let teamPendingInvites = sc.get(teamsPlugin, 'teamPendingInvites', {});
        let teamChangingRoomPlayers = sc.get(teamsPlugin, 'teamChangingRoomPlayers', {});
        for(let playerId of Object.keys(snapshots)){
            delete teams[playerId];
            delete teamPendingInvites[playerId];
            delete teamChangingRoomPlayers[playerId];
        }
    }

    static async registerResetEndpoint(serverManager, snapshots, config)
    {
        let startPoints = await PlayerStateReset.fetchGroupsStartPoints(serverManager.dataServer);
        serverManager.app.post('/api/e2e/reset-players', async (request, response) => {
            try {
                let groupKey = sc.get(request.body, 'group', ParallelSpecGroups.EXCLUSIVE_GROUP);
                let group = ParallelSpecGroups.fetchGroup(groupKey);
                let groupUsers = ParallelSpecGroups.fetchSetUsers(config, group.usersSet);
                let groupSnapshots = PlayerStateReset.fetchGroupSnapshots(snapshots, groupUsers);
                let roomsNames = group.resetsEveryRoom ? false : [group.startRoomName];
                await PlayerStateReset.waitForTestPlayersToLeave(
                    serverManager.roomsManager.createdInstances,
                    groupSnapshots
                );
                PlayerStateReset.removeStaleSessions(serverManager, groupSnapshots);
                PlayerStateReset.clearTeamsPlayersState(serverManager, groupSnapshots);
                await SecurityState.resetAll(serverManager);
                let isExclusive = ParallelSpecGroups.EXCLUSIVE_GROUP === groupKey;
                for(let restoredGroupKey of (isExclusive ? Object.keys(ParallelSpecGroups.GROUPS) : [groupKey])){
                    LiveObjectsOverrides.restoreGroup(restoredGroupKey);
                    ServerEventsRecorder.stop(serverManager.events, restoredGroupKey);
                    await E2eSeedAndRestoreEndpoints.resetGroup(serverManager, restoredGroupKey);
                }
                await PlayerStateReset.restoreSnapshots(
                    serverManager.dataServer,
                    groupSnapshots,
                    sc.get(startPoints, groupKey, startPoints[ParallelSpecGroups.EXCLUSIVE_GROUP])
                );
                await TestDataSetup.ensureRequiredItems(serverManager.dataServer, config, groupUsers);
                await RoomEnemiesReset.restoreAll(serverManager.roomsManager, roomsNames);
                DropsProbe.clearRoomsDrops(serverManager.roomsManager, roomsNames);
                RoomMovementState.restoreRandomMovement(serverManager.roomsManager, roomsNames);
                response.json({ ok: true });
            } catch(error){
                Logger.error('[player-state-reset] Reset failed: '+error.message);
                response.status(500).json({ ok: false, error: error.message });
            }
        });
        Logger.info('[player-state-reset] Reset endpoint registered.');
    }
}

module.exports.PlayerStateReset = PlayerStateReset;
