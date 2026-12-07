/**
 *
 * Reldens - Team Steps
 *
 * The steps of the teams specs: the group players logged in their scene (the first two on the spec pages and the third
 * one on its own client page) with the room messages and the chat messages recorded on each client, each player with
 * its page, config, name, player id and session id; a player moved to the next scene by its change point (its room
 * messages and chat recorded again once the preloader of the new scene runs); a server event cancelled for the group
 * (GameplayE2eStateApi.cancelEvent with the flag of that event) and the wait for its next cancelled run; an invite and
 * an answer sent with the
 * team messages a client sends
 * (the player ids as strings like the target and request boxes send them, the accept value "1" and the decline value
 * "2"), a team formed by an invite and its accept; the team messages a
 * client received; and the live teams and pending invites of the server (TeamsProbe); the TeamsProbe fake servers B and
 * C set up with one remote member each in a team or a clan, the answer mode of one of them, its member renamed, the
 * release of its held update answers (all, the oldest or the newest one, as answers or failures), its own signed
 * update, leave or clan members change sent to this server, an older update of another server listing one member with
 * the given membership (the stale update a server sent before that membership ended), a team player moved to it, the
 * wait for its held answers count, the wait for the name
 * of the member of C and their state (the requests they got, the unanswered servers, remote members, their names and
 * the outdated update ids of the group); two updates held by C with its member renamed between them, the late
 * answer of the first one checked against the newer data of the second one once the teams or clans sync finished both
 * updates (its sendUpdate calls counted, MessageActionsSteps); and a town player life lowered so its group update is
 * queued.
 *
 */

const { expect } = require('@playwright/test');
const { Login } = require('./login');
const { ChatSteps } = require('./chat-steps');
const { RoomMessagesRecorder } = require('./room-messages-recorder');
const { E2eSeedAndRestoreApi } = require('./e2e-seed-and-restore-api');
const { SecurityApi } = require('./security-api');
const { GameplayE2eStateApi } = require('./gameplay-e2e-state-api');
const { RoomObjectsApi } = require('./room-objects-api');
const { MessageActionsSteps } = require('./message-actions-steps');
const { TeamSyncMethodOverrides } = require('./team-sync-method-overrides');
const { TimeConstants } = require('./time-constants');
const { TeamsConst } = require('../../../lib/teams/constants');
const { GameConst } = require('../../../lib/game/constants');

class TeamSteps
{

    static ACCEPT = '1';
    static DECLINE = '2';
    static USER_SUFFIXES = ['', '2', '3'];
    static SETTLE_MS = 1500;
    static FAKE_MEMBERS = [
        {key: 'b', playerId: 900001, playerName: 'E2E Remote B'},
        {key: 'c', playerId: 900002, playerName: 'E2E Remote C'}
    ];
    static waitForScenePreloader = (page, roomName) => page.waitForFunction(
        (preloaderName) => Boolean(window.reldens.gameEngine.scene.getScene(preloaderName)?.sys.isActive()),
        GameConst.SCENE_PRELOADER+roomName,
        {timeout: TimeConstants.SCENE_LOAD}
    );

    static async enterPlayers(context, playersCount = 2)
    {
        let pages = [context.page, context.secondPage];
        let players = [];
        for(let playerIndex = 0; playerIndex < playersCount; playerIndex++){
            let suffix = TeamSteps.USER_SUFFIXES[playerIndex];
            let page = pages[playerIndex];
            if(!page){
                page = (await Login.openClientPage(context.page, context.gameConfig)).clientPage;
            }
            await Login.loginRootPlayer(page, context.gameConfig, context.longRun, suffix);
            let playerName = context.gameConfig['e2ePlayerName'+suffix];
            players.push({
                page,
                playerName,
                playerId: await E2eSeedAndRestoreApi.fetchRowId(context.gameConfig, 'players', {name: playerName}),
                sessionId: await page.evaluate(() => window.reldens.activeRoomEvents.room.sessionId)
            });
        }
        for(let player of players){
            await RoomMessagesRecorder.start(player.page);
            await ChatSteps.recordChat(player.page);
        }
        return players;
    }

    static async changeScene(context, player, roomName = Login.TOWN_ROOM_NAME, nextRoomName = Login.FOREST_ROOM_NAME)
    {
        await Login.moveThroughChangePoint(player.page, context.gameConfig, roomName, nextRoomName, player.playerName);
        await TeamSteps.waitForScenePreloader(player.page, nextRoomName);
        await RoomMessagesRecorder.start(player.page);
        await ChatSteps.recordChat(player.page);
    }

    static async cancelEvent(context, eventName, flagKey)
    {
        let cancelled = await GameplayE2eStateApi.cancelEvent(context.gameConfig, context.e2eGroup, eventName, flagKey);
        expect(cancelled.cancelled, 'The event '+eventName+' is cancelled for the group: '+cancelled.error).toBe(true);
        return cancelled.cancelledCount;
    }

    static async waitForCancelled(context, eventName, previousCount)
    {
        await expect.poll(
            async () => (await SecurityApi.request(
                context.gameConfig,
                'GET',
                '/api/e2e/live-objects/cancelled-events'
            ))[eventName] || 0,
            {message: 'The event '+eventName+' runs and is cancelled', timeout: TimeConstants.SERVER_RESPONSE}
        ).toBeGreaterThan(previousCount);
    }

    static async invite(fromPlayer, toPlayer)
    {
        await RoomMessagesRecorder.sendMessage(fromPlayer.page, {act: TeamsConst.ACTIONS.TEAM_INVITE, id: String(toPlayer.playerId)});
    }

    static async answer(answeringPlayer, inviterPlayer, value)
    {
        await RoomMessagesRecorder.sendMessage(
            answeringPlayer.page,
            {act: TeamsConst.ACTIONS.TEAM_ACCEPTED, id: String(inviterPlayer.playerId), value}
        );
    }

    static async formTeam(gameConfig, ownerPlayer, memberPlayers)
    {
        for(let memberPlayer of memberPlayers){
            await TeamSteps.invite(ownerPlayer, memberPlayer);
            await TeamSteps.waitForInvite(gameConfig, ownerPlayer, memberPlayer);
            await TeamSteps.answer(memberPlayer, ownerPlayer, TeamSteps.ACCEPT);
        }
        await expect.poll(
            async () => (await TeamSteps.fetchState(gameConfig)).teams[ownerPlayer.playerId]?.playersIds || [],
            {message: 'The team is formed', timeout: TimeConstants.SERVER_RESPONSE}
        ).toEqual([ownerPlayer, ...memberPlayers].map(player => player.playerId).sort((idA, idB) => idA - idB));
    }

    static async waitForInvite(gameConfig, inviterPlayer, invitedPlayer)
    {
        await expect.poll(
            async () => (await TeamSteps.fetchState(gameConfig)).pendingInvites[inviterPlayer.playerId] || [],
            {message: 'The invite is pending', timeout: TimeConstants.SERVER_RESPONSE}
        ).toContain(invitedPlayer.playerId);
    }

    static async fetchMessages(player, act)
    {
        return await RoomMessagesRecorder.fetchMessages(player.page, act);
    }

    static sortedIds(players)
    {
        return players.map(player => player.playerId).sort((idA, idB) => idA - idB);
    }

    static async expectTeams(gameConfig, expectedTeams, message)
    {
        await expect.poll(async () => {
            let teams = (await TeamSteps.fetchState(gameConfig)).teams || {};
            return Object.keys(teams).map(ownerId => [Number(ownerId), teams[ownerId].playersIds]);
        }, {message, timeout: TimeConstants.SERVER_RESPONSE}).toEqual(expectedTeams);
    }

    static async fetchState(gameConfig)
    {
        return await SecurityApi.request(gameConfig, 'GET', '/api/e2e/teams/state');
    }

    static async expectUpdateWith(player, owner, memberId, message)
    {
        await expect.poll(
            async () => (await TeamSteps.fetchMessages(player, TeamsConst.ACTIONS.TEAM_UPDATE)).some(
                update => owner.playerName === update.leaderName && Object.keys(update.players).includes(String(memberId))
            ),
            {message, timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(true);
    }

    static async setupFakeServers(context, kind, groupId)
    {
        let setup = await SecurityApi.request(context.gameConfig, 'POST', '/api/e2e/teams/fake-servers', {
            group: context.e2eGroup,
            kind,
            groupId,
            servers: TeamSteps.FAKE_MEMBERS
        });
        expect(setup.serversUrls, 'The '+kind+' group has one remote member on each fake server: '+setup.error).toHaveLength(2);
        return setup.serversUrls;
    }

    static async refuseNextArrival(serverConfig, group)
    {
        let failure = await SecurityApi.request(serverConfig, 'POST', '/api/e2e/teams/sync-method-failure', {
            group,
            targetKeys: ['arrivals'],
            methodKey: 'receiveArrival',
            failuresCount: 1
        });
        expect(failure.methodKey, 'The server refuses the next team arrival: '+failure.error).toBe('receiveArrival');
    }

    static async setFakeServerMode(gameConfig, key, mode)
    {
        let changed = await SecurityApi.request(gameConfig, 'POST', '/api/e2e/teams/fake-servers/mode', {key, mode});
        expect(changed.mode, 'The fake server '+key+' answers in the '+mode+' mode: '+changed.error).toBe(mode);
    }

    static async releaseFakeServer(gameConfig, key, pick = 'all', isFailure = false)
    {
        let released = await SecurityApi.request(gameConfig, 'POST', '/api/e2e/teams/fake-servers/release', {
            key,
            pick,
            isFailure
        });
        expect(released.released, 'The held update answers of '+key+' are released: '+released.error).toBeGreaterThan(0);
    }

    static async sendAsFakeServer(gameConfig, key, action, groupId, leave = {}, isUnknownSender = false)
    {
        let sent = await SecurityApi.request(gameConfig, 'POST', '/api/e2e/teams/fake-servers/send', {
            key,
            action,
            groupId,
            leave,
            isUnknownSender
        });
        expect(sent.sent, 'The fake server '+key+' sends its '+action+' to this server: '+sent.error).toBe(true);
        return sent.answer;
    }

    static async sendStaleUpdate(gameConfig, groupId, senderUrl, player, membershipId, fakeServerKey = 'b')
    {
        let staleEntry = {serverUrl: senderUrl, membershipId, data: {player_id: player.playerId, name: player.playerName}};
        let sent = await SecurityApi.request(gameConfig, 'POST', '/api/e2e/teams/fake-servers/send', {
            key: fakeServerKey,
            action: TeamsConst.SYNC.UPDATE,
            groupId: String(groupId),
            rawPayload: {serverUrl: senderUrl, players: {[player.playerId]: staleEntry}}
        });
        expect(sent.sent, 'The older update listing the ended membership arrives: '+sent.error).toBe(true);
    }

    static async sendFakeArrival(gameConfig, owner, arriving, entries)
    {
        let players = {};
        for(let player of [owner, arriving]){
            players[player.playerId] = Object.assign({data: {player_id: player.playerId, name: player.playerName}}, entries[player.playerId]);
        }
        let sent = await SecurityApi.request(gameConfig, 'POST', '/api/e2e/teams/fake-servers/send', {
            key: 'c',
            action: TeamsConst.SYNC.ARRIVE,
            groupId: String(owner.playerId),
            rawPayload: {arrivingPlayerId: String(arriving.playerId), players}
        });
        expect(sent.sent, 'The fake server c sends the arrival of '+arriving.playerName+': '+sent.error).toBe(true);
        return sent.answer;
    }

    static async moveToServer(gameConfig, target, teamId, player)
    {
        let moved = await SecurityApi.request(
            gameConfig,
            'POST',
            '/api/e2e/teams/move-member',
            Object.assign({groupId: teamId, playerId: player.playerId}, target)
        );
        expect(moved.moved, player.playerName+' moves to '+(target.key || target.serverUrl)+': '+moved.error).toBe(true);
    }

    static async holdTwoUpdates(gameConfig, owner, ownerLife, groupId)
    {
        let newerName = TeamSteps.FAKE_MEMBERS[1].playerName+' Newer';
        await TeamSteps.setFakeServerMode(gameConfig, 'c', 'hold');
        await TeamSteps.lowerTownLife(gameConfig, owner, ownerLife - 1);
        await TeamSteps.expectHeldAnswers(gameConfig, groupId, 'c', 1, 'The first update waits for the held answer of C');
        await TeamSteps.renameFakeServerMember(gameConfig, 'c', newerName);
        await TeamSteps.lowerTownLife(gameConfig, owner, ownerLife - 2);
        await TeamSteps.expectHeldAnswers(gameConfig, groupId, 'c', 2, 'The second update is sent while the first one waits for C');
        return newerName;
    }

    static async expectRemoteName(gameConfig, groupId, name, message)
    {
        await expect.poll(
            async () => (await TeamSteps.fetchFakeServersState(gameConfig, groupId)).remoteNames[TeamSteps.FAKE_MEMBERS[1].playerId],
            {message, timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(name);
    }

    static async expectNewerAnswerKept(context, owner, ownerLife, groupId, kind = 'teams')
    {
        let gameConfig = context.gameConfig;
        let syncPath = 'teams/package/'+TeamSyncMethodOverrides.SYNC_KEYS[kind];
        await MessageActionsSteps.countHandled(context, MessageActionsSteps.FEATURE, syncPath, [], [], 'sendUpdate');
        let newerName = await TeamSteps.holdTwoUpdates(gameConfig, owner, ownerLife, groupId);
        await TeamSteps.releaseFakeServer(gameConfig, 'c', 'newest');
        await TeamSteps.expectRemoteName(gameConfig, groupId, newerName, 'The answer of the second update gives the newer member data');
        await TeamSteps.releaseFakeServer(gameConfig, 'c');
        await MessageActionsSteps.expectHandled(
            context,
            MessageActionsSteps.FEATURE,
            syncPath,
            2,
            'Both updates finished with their answers, the late one included',
            'sendUpdate'
        );
        expect(
            (await TeamSteps.fetchFakeServersState(gameConfig, groupId)).remoteNames[TeamSteps.FAKE_MEMBERS[1].playerId],
            'The late answer of the first update does not replace the newer member data the second update got from C'
        ).toBe(newerName);
    }

    static async renameFakeServerMember(gameConfig, key, name)
    {
        let renamed = await SecurityApi.request(gameConfig, 'POST', '/api/e2e/teams/fake-servers/member-name', {key, name});
        expect(renamed.name, 'The member of the fake server '+key+' is renamed: '+renamed.error).toBe(name);
    }

    static async fetchFakeServersState(gameConfig, groupId, kind = '')
    {
        return await SecurityApi.request(
            gameConfig,
            'GET',
            '/api/e2e/teams/fake-servers/state?teamId='+encodeURIComponent(String(groupId))+'&kind='+encodeURIComponent(kind)
        );
    }

    static async expectHeldAnswers(gameConfig, groupId, key, heldCount, message)
    {
        await expect.poll(
            async () => (await TeamSteps.fetchFakeServersState(gameConfig, groupId)).servers[key].held,
            {message, timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(heldCount);
    }

    static async lowerTownLife(gameConfig, player, life)
    {
        let lowered = await RoomObjectsApi.setPlayerAffectedProperty(gameConfig, Login.TOWN_ROOM_NAME, player.playerName, life);
        expect(lowered.value, 'The life of '+player.playerName+' is lowered, so its group update is queued').toBe(life);
    }

    static async expectMemberBox(member, owner)
    {
        await expect(member.page.locator('#box-'+TeamsConst.KEY+owner.playerId), 'The member box in the new room')
            .toContainText(
                TeamsConst.LABELS.TEAM.LEADER_NAME_TITLE.replace('%leaderName', owner.playerName),
                {timeout: TimeConstants.SERVER_RESPONSE}
            );
    }

}

module.exports.TeamSteps = TeamSteps;
