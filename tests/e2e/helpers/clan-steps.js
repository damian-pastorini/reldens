/**
 *
 * Reldens - Clan Steps
 *
 * The steps of the clans specs: the clan rows of the group players preserved (the clans every player owns first and
 * then the memberships of every player, so the group restore, the last preserve first, deletes every membership a case
 * creates before the clans they point to), a clan created, an invite, an answer, a member joined by an invite and its
 * accept (or joined again with a new clan_members row), a leave and a remove sent with the clan messages a client
 * sends, the create answer a client received, the stored clans and memberships, and the loaded clans of the server
 * (TeamsProbe); an older clan update listing a member with the given membership (sent by a TeamsProbe fake server with
 * the given sender address) never listing that member again on the server nor in the clan panel of the given viewer
 * (checked once the sync route answered, it sends the clan players update before its answer, and the viewer scene room
 * that sends that update answered a ping, RoomMessagesRecorder.ping); the cross server steps (a clans sync method
 * overridden, a member listed or not as a remote member, the clan of three players entered with the viewer in the
 * second house on server-2, and the next clan members load of a server held before it runs or after it ran, with its
 * held call awaited); and the group players entered with
 * a clan level modifier of the stat atk seeded, the clan created by the first player and the given members joined
 * (each player with its stored atk and its chat recorded again), the live atk of a player with or without that
 * modifier, and a player out of its clan (the create form, the modifier reverted and its only clan chat line); and the
 * removed update emits a server recorded for a clan (ISSUE #594), "reldens.clanRemoveMemberBeforeSendUpdate" on the
 * server of the leave and "reldens.clanLeaveBeforeSendUpdate" on a server that applies the members change of another,
 * each server emitting only its own one: one per removed member, in any order, with the removed player id, the disband
 * flag, the remove id (the own id of each removed member when false), the removed update sent with the owner id (the
 * first entered player) and the player schema that removed it (the sender session on the server of the leave, the clan
 * owner on the other server).
 *
 */

const { expect } = require('@playwright/test');
const { TeamSteps } = require('./team-steps');
const { ChatSteps } = require('./chat-steps');
const { ClanSeed } = require('./clan-seed');
const { RoomMessagesRecorder } = require('./room-messages-recorder');
const { GameplayE2eStateApi } = require('./gameplay-e2e-state-api');
const { E2eSeedAndRestoreApi } = require('./e2e-seed-and-restore-api');
const { SecurityApi } = require('./security-api');
const { ServerEventsApi } = require('./server-events-api');
const { CrossServerHouseAssignment } = require('./cross-server-house-assignment');
const { TimeConstants } = require('./time-constants');
const { Selectors } = require('../selectors');
const { TeamsConst } = require('../../../lib/teams/constants');
const { ChatConst } = require('../../../lib/chat/constants');

class ClanSteps
{

    static ACCEPT = '1';
    static DECLINE = '2';
    static CLAN_GROUP = 'clan';
    static STAT_KEY = 'atk';
    static INCREMENT_OPERATION = 1;
    static MODIFIER_VALUE = 10;
    static REMOVE_MEMBER_EVENT = 'reldens.clanRemoveMemberBeforeSendUpdate';
    static MEMBERS_CHANGE_REMOVED_EVENT = 'reldens.clanLeaveBeforeSendUpdate';
    static REMOVED_UPDATE_EVENTS = [ClanSteps.REMOVE_MEMBER_EVENT, ClanSteps.MEMBERS_CHANGE_REMOVED_EVENT];
    static SENDER_SCHEMA = expect.stringMatching(/^sessionId:/);
    static MEMBERS_LOAD_CALLS_PATH = '/api/e2e/live-objects/room-method-failures?callsKey=entity.clanMembers&methodKey=loadByWithRelations';

    static async enterWithClan(context, playersCount, membersCount)
    {
        let gameConfig = context.gameConfig;
        await ClanSeed.seedLevelModifier(
            gameConfig,
            context.e2eGroup,
            ClanSteps.STAT_KEY,
            ClanSteps.INCREMENT_OPERATION,
            ClanSteps.MODIFIER_VALUE
        );
        let players = await TeamSteps.enterPlayers(context, playersCount);
        await ClanSteps.preserveClanRows(gameConfig, context.e2eGroup, players);
        let clanId = (await ClanSteps.createClan(players[0], 'E2eClan'+Date.now())).id;
        let membersIds = [players[0].playerId];
        for(let member of players.slice(1, membersCount + 1)){
            membersIds.push(member.playerId);
            await ClanSteps.join(gameConfig, players[0], member, clanId, membersIds);
        }
        for(let player of players){
            player.storedStat = await ClanSeed.fetchStoredStatValue(gameConfig, player.playerId, ClanSteps.STAT_KEY);
            await ChatSteps.recordChat(player.page);
        }
        return {players, clanId};
    }

    static async seedGroupClan(context, ownerIndex, membersIndexes, isOwnerIdClanId = false)
    {
        let gameConfig = context.gameConfig;
        let players = [];
        for(let suffix of TeamSteps.USER_SUFFIXES){
            let playerName = gameConfig['e2ePlayerName'+suffix];
            players.push({playerName, playerId: await E2eSeedAndRestoreApi.fetchRowId(gameConfig, 'players', {name: playerName})});
        }
        await ClanSteps.preserveClanRows(gameConfig, context.e2eGroup, players);
        return {
            clanId: await ClanSeed.seedClanWithMembers(
                gameConfig,
                context.e2eGroup,
                players[ownerIndex].playerId,
                membersIndexes.map(memberIndex => players[memberIndex].playerId),
                isOwnerIdClanId ? players[ownerIndex].playerId : false
            ),
            players
        };
    }

    static async expectStat(gameConfig, player, roomName, withModifier, message)
    {
        let expectedValue = player.storedStat + (withModifier ? ClanSteps.MODIFIER_VALUE : 0);
        await expect.poll(
            async () => ((await GameplayE2eStateApi.fetchPlayer(gameConfig, roomName, player.playerName)).stats || {})[
                ClanSteps.STAT_KEY
            ],
            {message, timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(expectedValue);
    }

    static async expectOutOfClan(gameConfig, player, roomName, chatLine, linePlayerName)
    {
        await expect(player.page.locator(Selectors.clans.nameInput), player.playerName+' gets the create form')
            .toHaveCount(1, {timeout: TimeConstants.SERVER_RESPONSE});
        await ClanSteps.expectStat(gameConfig, player, roomName, false, 'The clan modifier is reverted on '+player.playerName);
        let expectedLine = chatLine.replace('%playerName', linePlayerName).replace('%groupName', ClanSteps.CLAN_GROUP);
        await expect.poll(async () => await ChatSteps.fetchTexts(player.page, ChatConst.TYPES.TEAMS), {
            message: player.playerName+' gets the clan line',
            timeout: TimeConstants.SERVER_RESPONSE
        }).toEqual([expectedLine]);
    }

    static async preserveClanRows(gameConfig, group, players)
    {
        for(let player of players){
            await E2eSeedAndRestoreApi.preserveRows(gameConfig, group, 'clan', {owner_id: player.playerId});
        }
        for(let player of players){
            await E2eSeedAndRestoreApi.preserveRows(gameConfig, group, 'clanMembers', {player_id: player.playerId});
        }
    }

    static async create(player, clanName)
    {
        await RoomMessagesRecorder.start(player.page);
        await RoomMessagesRecorder.sendMessage(player.page, {
            act: TeamsConst.ACTIONS.CLAN_CREATE,
            [TeamsConst.ACTIONS.CLAN_NAME]: clanName
        });
        await RoomMessagesRecorder.waitForMessage(player.page, TeamsConst.ACTIONS.CLAN_CREATE, TimeConstants.SERVER_RESPONSE);
        return [...await RoomMessagesRecorder.fetchMessages(player.page, TeamsConst.ACTIONS.CLAN_CREATE)].pop();
    }

    static async createClan(player, clanName)
    {
        let created = await ClanSteps.create(player, clanName);
        expect(created.result, 'The clan '+clanName+' is created').toBe(TeamsConst.VALIDATION.SUCCESS);
        return created;
    }

    static async invite(ownerPlayer, invitedPlayer)
    {
        await RoomMessagesRecorder.sendMessage(ownerPlayer.page, {act: TeamsConst.ACTIONS.CLAN_INVITE, id: invitedPlayer.playerId});
    }

    static async answer(player, clanId, value)
    {
        await RoomMessagesRecorder.sendMessage(player.page, {act: TeamsConst.ACTIONS.CLAN_ACCEPTED, id: clanId, value});
    }

    static async inviteAndAccept(gameConfig, ownerPlayer, memberPlayer, clanId)
    {
        await ClanSteps.invite(ownerPlayer, memberPlayer);
        await expect.poll(async () => (await ClanSteps.fetchClans(gameConfig))[clanId]?.pendingInvites || [], {
            message: 'The clan invite is pending',
            timeout: TimeConstants.SERVER_RESPONSE
        }).toContain(memberPlayer.playerId);
        await ClanSteps.answer(memberPlayer, clanId, ClanSteps.ACCEPT);
    }

    static async join(gameConfig, ownerPlayer, memberPlayer, clanId, expectedIds)
    {
        await ClanSteps.inviteAndAccept(gameConfig, ownerPlayer, memberPlayer, clanId);
        await ClanSteps.expectMembers(gameConfig, clanId, expectedIds, 'The member joined');
    }

    static async joinAgain(gameConfig, ownerPlayer, memberPlayer, clanId, oldMembershipId, expectedIds = false)
    {
        await ClanSteps.join(gameConfig, ownerPlayer, memberPlayer, clanId, expectedIds || [ownerPlayer.playerId, memberPlayer.playerId]);
        expect(
            [...await ClanSteps.fetchStoredMemberships(gameConfig, memberPlayer.playerId)].shift().id,
            'The member joins the clan again with a new clan_members row'
        ).not.toBe(oldMembershipId);
    }

    static async leave(player, clanId, removeId = false)
    {
        let message = {act: false === removeId ? TeamsConst.ACTIONS.CLAN_LEAVE : TeamsConst.ACTIONS.CLAN_REMOVE, id: clanId};
        if(false !== removeId){
            message.remove = removeId;
        }
        await RoomMessagesRecorder.sendMessage(player.page, message);
    }

    static async fetchClans(gameConfig)
    {
        return (await SecurityApi.request(gameConfig, 'GET', '/api/e2e/teams/state')).clans || {};
    }

    static async expectMembers(gameConfig, clanId, expectedIds, message)
    {
        await expect.poll(
            async () => (await ClanSteps.fetchClans(gameConfig))[clanId]?.membersIds || [],
            {message, timeout: TimeConstants.SERVER_RESPONSE}
        ).toEqual([...expectedIds].sort((idA, idB) => idA - idB));
    }

    static async expectMemberInNewRoom(gameConfig, owner, member, roomName)
    {
        await ClanSteps.expectStat(gameConfig, member, roomName, true, 'The modifier is applied once');
        await expect(member.page.locator(Selectors.clans.container), 'The member keeps the clan panel')
            .toHaveCount(1, {timeout: TimeConstants.SERVER_RESPONSE});
        await expect(owner.page.locator('.clan-player-'+member.playerId), 'The owner still sees it connected')
            .toHaveCount(1, {timeout: TimeConstants.SERVER_RESPONSE});
    }

    static async expectConnected(gameConfig, clanId, players, message)
    {
        await expect.poll(async () => (await ClanSteps.fetchClans(gameConfig))[clanId]?.connectedIds || [], {
            message,
            timeout: TimeConstants.SERVER_RESPONSE
        }).toEqual(players.map(player => player.playerId).sort((idA, idB) => idA - idB));
    }

    static async expectStaleUpdateKeepsOut(serverConfig, stale, viewer, message)
    {
        let {clanId, senderUrl, member, membershipId} = stale;
        await TeamSteps.sendStaleUpdate(serverConfig, clanId, senderUrl, member, membershipId, stale.fakeKey);
        await RoomMessagesRecorder.ping(viewer.page);
        expect(
            (await TeamSteps.fetchFakeServersState(serverConfig, clanId, 'clans')).team.remotePlayersIds,
            message
        ).not.toContain(member.playerId);
        await expect(viewer.page.locator('.clan-player-'+member.playerId), message+': not listed').toHaveCount(0);
    }

    static async overrideSyncMethod(serverConfig, e2eGroup, methodKey, behavior)
    {
        let override = await SecurityApi.request(
            serverConfig,
            'POST',
            '/api/e2e/teams/sync-method-failure',
            Object.assign({group: e2eGroup, kind: 'clans', targetKeys: [], methodKey}, behavior)
        );
        expect(override.methodKey, 'The clans sync '+methodKey+' calls are overridden: '+override.error).toBe(methodKey);
    }

    static async expectRemoteMember(serverConfig, clanId, member, isListed, message)
    {
        await expect.poll(
            async () => (await TeamSteps.fetchFakeServersState(serverConfig, clanId, 'clans')).team.remotePlayersIds.includes(member.playerId),
            {message, timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(isListed);
    }

    static async enterWithViewerOnSecondServer(context)
    {
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let {clanId, players} = await ClanSteps.enterWithClan(context, 3, 2);
        let [owner, member, viewer] = players;
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE, viewer);
        let allIds = TeamSteps.sortedIds([owner, member, viewer]);
        await ClanSteps.expectMembers(secondServerConfig, clanId, allIds, 'Server-2 loads the clan of the member playing there');
        return {
            secondServerConfig,
            clanId,
            owner,
            member,
            viewer,
            allIds,
            keptIds: TeamSteps.sortedIds([owner, viewer]),
            membershipId: [...await ClanSteps.fetchStoredMemberships(context.gameConfig, member.playerId)].shift().id
        };
    }

    static async holdMembersLoad(serverConfig, e2eGroup, holdsAfterCall)
    {
        let held = await SecurityApi.request(serverConfig, 'POST', '/api/e2e/live-objects/entity-method-override', {
            group: e2eGroup,
            entityKey: 'clanMembers',
            methodKey: 'loadByWithRelations',
            holdsCount: 1,
            holdsAfterCall
        });
        expect(held.holdsAfterCall, 'The next clan members load of the server is held: '+held.error).toBe(holdsAfterCall);
    }

    static async expectMembersLoadHeld(serverConfig, message)
    {
        await expect.poll(
            async () => (await SecurityApi.request(serverConfig, 'GET', ClanSteps.MEMBERS_LOAD_CALLS_PATH)).held,
            {message, timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(1);
    }

    static async expectRemovedUpdates(
        serverContext,
        entered,
        removedPlayers,
        isDisband,
        singleRemoveId,
        removedEventName
    ){
        let byPlayerId = (updateA, updateB) => Number(updateA.playerId) - Number(updateB.playerId);
        let ownerId = entered.players.slice(0, 1).pop().playerId;
        let expectedUpdates = removedPlayers.map(removedPlayer => ({
            playerId: String(removedPlayer.playerId),
            disbandClan: isDisband,
            singleRemoveId: String(false === singleRemoveId ? removedPlayer.playerId : singleRemoveId),
            sendUpdate: 'id:'+ownerId,
            playerSchema: ClanSteps.REMOVE_MEMBER_EVENT === removedEventName
                ? ClanSteps.SENDER_SCHEMA
                : 'player_id:'+ownerId
        })).sort(byPlayerId);
        await expect.poll(
            async () => (await ServerEventsApi.fetchRecordedByEvent(
                serverContext,
                ClanSteps.REMOVED_UPDATE_EVENTS,
                eventData => 'id:'+entered.clanId === eventData[0].currentClan
            )).map(clanEmits => clanEmits.map(([removedUpdate]) => ({
                playerId: removedUpdate.playerId,
                disbandClan: removedUpdate.disbandClan,
                singleRemoveId: String(removedUpdate.singleRemoveId),
                sendUpdate: removedUpdate.sendUpdate,
                playerSchema: removedUpdate.playerSchema
            })).sort(byPlayerId)),
            {
                message: 'Each removed member gets one removed update "'+removedEventName+'" and no other removed'
                    +' update event (ISSUE #594)',
                timeout: TimeConstants.SERVER_RESPONSE
            }
        ).toEqual(ClanSteps.REMOVED_UPDATE_EVENTS.map(
            eventName => removedEventName === eventName ? expectedUpdates : []
        ));
    }

    static async fetchStoredClans(gameConfig, filters)
    {
        return await E2eSeedAndRestoreApi.loadRows(gameConfig, 'clan', filters);
    }

    static async fetchStoredMemberships(gameConfig, playerId)
    {
        return await E2eSeedAndRestoreApi.loadRows(gameConfig, 'clanMembers', {player_id: playerId});
    }

}

module.exports.ClanSteps = ClanSteps;
