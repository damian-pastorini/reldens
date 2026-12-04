/**
 *
 * Reldens - Test Cross Server Team Owner Removal
 *
 * Tests that removing the team owner disbands the team on every path (exclusive group, the second house on server-2
 * and the town on server-1, a team of three, or of two with the TeamsProbe fake servers B and C listed, so a single
 * member removal would keep it going, ISSUE #564): the expired scene change record of the owner (its join to the
 * forest held by TeamSceneJoinGate, its client closed and its timer fired) disbands the team on server-1 and on server-2
 * where a member plays; the pending arrival of the owner moved to server-2 (TeamsProbe move-member) never joined there
 * (its timer fired), or its join rejected by a busy server-2, disbands the server-2 copy and the server-1 team, and
 * server-2 sends that disband only to server-1, never to itself (its teams sync requests recorded, ISSUE #565); the
 * owner arrival refused by server-2 disbands the server-1 team and the fake server C gets only the disband (no player,
 * the owner membership); the owner arrival server-2 applied with its answer lost on server-1 disbands the team on both
 * servers; a leave of the owner ID C sends to the server-2 copy is ignored with an older owner membership (kept as
 * ended) and disbands the copy with the current one; the owner removing its own ID, or accepting the invite of another
 * player, disbands its team and C gets only the disband, and the owner joins the new team; once the owner moved to
 * server-2 and, never joined there, logged in again on server-1 and formed its team again, the timer of its old
 * pending arrival disbands the server-2 copy and sends the owner leave of the older login, which server-1 ignores (the
 * older membership kept as ended), keeping the team of the newer login; and a server-2 copy created by the owner
 * arrival whose only remote entry is that owner (its member joined it on server-2, server-1 dropped its team) sends no
 * team request at all, never to itself, for the member join, its queued update or the dropped owner arrival
 * (ISSUE #565). Every member of a disbanded team gets its team box closed.
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { CrossServerHouseAssignment } = require('./helpers/cross-server-house-assignment');
const { E2eServerInstances } = require('./helpers/e2e-server-instances');
const { TeamSteps } = require('./helpers/team-steps');
const { TeamOwnerRemovalSteps } = require('./helpers/team-owner-removal-steps');
const { TeamSceneJoinGate } = require('./helpers/team-scene-join-gate');
const { RoomMessagesRecorder } = require('./helpers/room-messages-recorder');
const { RoomObjectsApi } = require('./helpers/room-objects-api');
const { GameplayE2eStateApi } = require('./helpers/gameplay-e2e-state-api');
const { LoginServerApi } = require('./helpers/login-server-api');
const { SecurityApi } = require('./helpers/security-api');
const { Login } = require('./helpers/login');
const { TimeConstants } = require('./helpers/time-constants');
const { Selectors } = require('./selectors');
const { TeamsConst } = require('../../lib/teams/constants');
const GameTranslations = require('../../lib/game/client/snippets/en_US');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestCrossServerTeamOwnerRemoval
{

    static OLDER_MEMBERSHIP_ID = 'e2eOlderMembershipOfTheOwner';
    static ANSWER_READS_PATH = '/api/e2e/live-objects/room-method-failures?callsKey=teamCrossServerStateSync&methodKey=readServerAnswer';
    static QUEUE_CALLS_PATH = '/api/e2e/live-objects/room-method-failures?callsKey=teamCrossServerStateSync&methodKey=queueUpdate';

    static async expectDisbandSentOnlyToServerOne(secondServerConfig, owner, page, message)
    {
        let serverOneLeave = {serverUrl: E2eServerInstances.fetchAllServersUrls()[0], action: TeamsConst.SYNC.LEAVE, targetId: String(owner.playerId)};
        await TeamOwnerRemovalSteps.expectSentRequests(secondServerConfig, page, [serverOneLeave], message);
    }

    static async runOwnerSceneChangeExpiryTest(context)
    {
        let {gameConfig} = context;
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let {owner, members} = await TeamOwnerRemovalSteps.enterTeam(context);
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE, members[0]);
        await TeamSteps.expectTeams(secondServerConfig, [[owner.playerId, TeamSteps.sortedIds([owner, ...members])]], 'Server-2 holds the copy of the member there');
        await TeamSteps.expectMemberBox(members[0], owner);
        let joinGate = await TeamSceneJoinGate.holdForestJoin(gameConfig, owner, owner, members);
        await TeamSceneJoinGate.expireHeldRecord(gameConfig, owner, joinGate);
        await TeamOwnerRemovalSteps.expectDisbanded(
            [gameConfig, secondServerConfig],
            owner,
            members,
            'The expired scene change record of the owner disbands its team on both servers'
        );
    }

    static async runOwnerArrivalTimerTest(context)
    {
        let {gameConfig, e2eGroup} = context;
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let {owner, members} = await TeamOwnerRemovalSteps.enterTeam(context);
        await TeamOwnerRemovalSteps.moveOwnerToSecondServer(gameConfig, secondServerConfig, owner);
        await TeamOwnerRemovalSteps.recordSentRequests(secondServerConfig, e2eGroup);
        expect(
            await TeamSceneJoinGate.fireRecord(secondServerConfig, owner, 'The pending arrival timer of the owner fires without a scene join'),
            'The dropped arrival of the owner sends its disband only to the other team servers, which answer it'
        ).toEqual({fired: true, dropped: true});
        await TeamOwnerRemovalSteps.expectDisbanded(
            [secondServerConfig, gameConfig],
            owner,
            members,
            'The pending arrival of the owner never joined on server-2 disbands the server-2 copy and the server-1 team'
        );
        await TestCrossServerTeamOwnerRemoval.expectDisbandSentOnlyToServerOne(
            secondServerConfig,
            owner,
            members[0].page,
            'Server-2 sends the disband of the owner only to server-1, never to itself'
        );
    }

    static async runOwnerRejectedJoinTest(context)
    {
        let {gameConfig, e2eGroup} = context;
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let {owner, members} = await TeamOwnerRemovalSteps.enterTeam(context);
        await TeamOwnerRemovalSteps.recordSentRequests(secondServerConfig, e2eGroup);
        await LoginServerApi.setServerOverloaded(secondServerConfig, true);
        await RoomObjectsApi.placePlayerOnChangePoint(owner.page, gameConfig, Login.TOWN_ROOM_NAME, CrossServerHouseAssignment.SECOND_HOUSE);
        await expect(owner.page.locator(Selectors.reloadModal.message), 'Server-2 rejects the owner join as busy')
            .toHaveText(GameTranslations.game.errors.roomServerBusy, {timeout: TimeConstants.ROOM_TRANSITION});
        await LoginServerApi.setServerOverloaded(secondServerConfig, false);
        await TeamOwnerRemovalSteps.expectDisbanded(
            [secondServerConfig, gameConfig],
            owner,
            members,
            'The owner join rejected by a busy server-2 disbands the server-2 copy and the server-1 team'
        );
        await TestCrossServerTeamOwnerRemoval.expectDisbandSentOnlyToServerOne(
            secondServerConfig,
            owner,
            members[0].page,
            'Server-2 sends the disband of the rejected owner only to server-1, never to itself'
        );
    }

    static async runOwnerRefusedArrivalTest(context)
    {
        let {gameConfig, e2eGroup} = context;
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let {owner, members} = await TeamOwnerRemovalSteps.enterTeam(context, 1);
        let fakeState = await TeamOwnerRemovalSteps.setupFakeServers(context, owner);
        await TeamSteps.refuseNextArrival(secondServerConfig, e2eGroup);
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE, owner);
        await TeamOwnerRemovalSteps.expectDisbanded(
            [gameConfig, secondServerConfig],
            owner,
            [owner, ...members],
            'The owner arrival refused by server-2 disbands its team'
        );
        await TeamOwnerRemovalSteps.expectOnlyDisbandSent(gameConfig, owner, fakeState, 'The fake server C gets the disband of the owner and no update');
    }

    static async runOwnerLostArrivalAnswerTest(context)
    {
        let {gameConfig, e2eGroup} = context;
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let {owner, members} = await TeamOwnerRemovalSteps.enterTeam(context);
        let lostAnswer = await SecurityApi.request(gameConfig, 'POST', '/api/e2e/teams/sync-method-failure', {
            group: e2eGroup,
            targetKeys: [],
            methodKey: 'readServerAnswer',
            failuresCount: 1
        });
        expect(lostAnswer.methodKey, 'Server-1 loses the next teams sync answer: '+lostAnswer.error).toBe('readServerAnswer');
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE, owner);
        await expect.poll(
            async () => (await SecurityApi.request(gameConfig, 'GET', TestCrossServerTeamOwnerRemoval.ANSWER_READS_PATH)).done,
            {message: 'Server-1 loses the answer of the owner arrival server-2 got', timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(1);
        await TeamOwnerRemovalSteps.expectDisbanded(
            [gameConfig, secondServerConfig],
            owner,
            [owner, ...members],
            'The owner arrival server-2 applied with its answer lost disbands the team on both servers'
        );
    }

    static async runReceivedOwnerLeaveTest(context)
    {
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let {owner, members} = await TeamOwnerRemovalSteps.enterTeam(context);
        let mover = members[0];
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE, mover);
        await TeamSteps.expectMemberBox(mover, owner);
        let fakeState = await TeamOwnerRemovalSteps.setupFakeServers(Object.assign({}, context, {gameConfig: secondServerConfig}), owner);
        let ownerMembershipId = fakeState.membershipIds[owner.playerId];
        let ownerLeave = {playerId: String(owner.playerId), membershipId: TestCrossServerTeamOwnerRemoval.OLDER_MEMBERSHIP_ID};
        await TeamSteps.sendAsFakeServer(secondServerConfig, 'c', TeamsConst.SYNC.LEAVE, owner.playerId, ownerLeave);
        await TeamSteps.expectTeams(
            secondServerConfig,
            [[owner.playerId, TeamSteps.sortedIds([owner, ...members, ...TeamSteps.FAKE_MEMBERS])]],
            'A leave of the owner ID with an older owner membership is ignored'
        );
        let endedIds = (await TeamSteps.fetchFakeServersState(secondServerConfig, owner.playerId, 'teams')).endedMembershipIds;
        expect(
            [endedIds.includes(ownerLeave.membershipId), endedIds.includes(ownerMembershipId)],
            'The ignored leave keeps the older membership it names as ended and the current owner membership live'
        ).toEqual([true, false]);
        let currentLeave = {playerId: String(owner.playerId), membershipId: ownerMembershipId};
        await TeamSteps.sendAsFakeServer(secondServerConfig, 'c', TeamsConst.SYNC.LEAVE, owner.playerId, currentLeave);
        await TeamOwnerRemovalSteps.expectDisbanded([secondServerConfig], owner, [mover], 'A leave of the owner ID with its current membership disbands the copy');
    }

    static async runOwnerRemovesItselfTest(context)
    {
        let {owner, members} = await TeamOwnerRemovalSteps.enterTeam(context);
        let fakeState = await TeamOwnerRemovalSteps.setupFakeServers(context, owner);
        await RoomMessagesRecorder.sendMessage(owner.page, {act: TeamsConst.ACTIONS.TEAM_REMOVE, remove: String(owner.playerId)});
        await TeamOwnerRemovalSteps.expectDisbanded([context.gameConfig], owner, [owner, ...members], 'The owner removing its own ID disbands the team');
        await TeamOwnerRemovalSteps.expectOnlyDisbandSent(context.gameConfig, owner, fakeState, 'The fake server C gets the disband of the owner');
    }

    static async runOwnerJoinsAnotherTeamTest(context)
    {
        let {gameConfig} = context;
        let {owner, members, others} = await TeamOwnerRemovalSteps.enterTeam(context, 1);
        let otherOwner = others[1];
        let fakeState = await TeamOwnerRemovalSteps.setupFakeServers(context, owner);
        await TeamSteps.invite(otherOwner, owner);
        await TeamSteps.waitForInvite(gameConfig, otherOwner, owner);
        await TeamSteps.answer(owner, otherOwner, TeamSteps.ACCEPT);
        await TeamSteps.expectTeams(
            gameConfig,
            [[otherOwner.playerId, TeamSteps.sortedIds([otherOwner, owner])]],
            'The owner accepting the invite of another player disbands its old team and joins the new one'
        );
        await TeamOwnerRemovalSteps.expectDisbanded([], owner, [owner, ...members], 'The old team of the owner is disbanded');
        await TeamSteps.expectMemberBox(owner, otherOwner);
        await TeamOwnerRemovalSteps.expectOnlyDisbandSent(gameConfig, owner, fakeState, 'The fake server C gets the disband of the old team');
    }

    static async runOlderOwnerLoginLeaveTest(context)
    {
        let {gameConfig} = context;
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let {owner, members, others} = await TeamOwnerRemovalSteps.enterTeam(context, 1);
        let [mover] = members;
        let newMember = others[1];
        let olderLoginCount = (await TeamSteps.fetchState(gameConfig)).teams[owner.playerId].loginCounts[owner.playerId];
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE, mover);
        await TeamSteps.expectMemberBox(mover, owner);
        await TeamOwnerRemovalSteps.moveOwnerToSecondServer(gameConfig, secondServerConfig, owner);
        await TeamSteps.expectTeams(gameConfig, [], 'Server-1 drops its team left without local members once the owner moved');
        let olderMembershipId = (await TeamSteps.fetchFakeServersState(secondServerConfig, owner.playerId, 'teams')).membershipIds[owner.playerId];
        await owner.page.reload();
        await Login.loginRootPlayer(owner.page, gameConfig, context.longRun);
        await TeamSteps.formTeam(gameConfig, owner, [newMember]);
        await TeamSteps.expectMemberBox(newMember, owner);
        let fetchNewerTeamState = async () => await TeamSteps.fetchFakeServersState(gameConfig, owner.playerId, 'teams');
        expect(
            [
                (await TeamSteps.fetchState(gameConfig)).teams[owner.playerId].loginCounts[owner.playerId] > olderLoginCount,
                (await fetchNewerTeamState()).endedMembershipIds.includes(olderMembershipId)
            ],
            'The owner formed its team again with a newer login and server-1 never ended its older membership'
        ).toEqual([true, false]);
        expect(
            await TeamSceneJoinGate.fireRecord(secondServerConfig, owner, 'The timer of the older pending arrival of the owner fires'),
            'The older pending arrival of the owner is dropped and its owner leave answered'
        ).toEqual({fired: true, dropped: true});
        await TeamOwnerRemovalSteps.expectDisbanded([secondServerConfig], owner, [mover], 'The older pending arrival of the owner disbands the server-2 copy');
        await expect.poll(
            async () => (await fetchNewerTeamState()).endedMembershipIds.includes(olderMembershipId),
            {message: 'The owner leave of the older login reaches server-1', timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(true);
        await TeamSteps.expectTeams(
            gameConfig,
            [[owner.playerId, TeamSteps.sortedIds([owner, newMember])]],
            'Server-1 ignores the owner leave of the older login and keeps the team of the newer login'
        );
        await expect(newMember.page.locator('#box-'+TeamsConst.KEY+owner.playerId), 'The member of the newer team keeps its team box')
            .toHaveCount(1);
    }

    static async runOwnerOnlyRemoteEntryTest(context)
    {
        let {gameConfig, e2eGroup} = context;
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let {owner, members} = await TeamOwnerRemovalSteps.enterTeam(context, 1);
        let [mover] = members;
        await TeamOwnerRemovalSteps.moveOwnerToSecondServer(gameConfig, secondServerConfig, owner);
        await TeamOwnerRemovalSteps.recordSentRequests(secondServerConfig, e2eGroup);
        let queueCounter = await SecurityApi.request(secondServerConfig, 'POST', '/api/e2e/teams/sync-method-failure', {
            group: e2eGroup,
            targetKeys: [],
            methodKey: 'queueUpdate',
            failuresCount: 0
        });
        expect(queueCounter.methodKey, 'The queued team updates of server-2 are counted: '+queueCounter.error).toBe('queueUpdate');
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE, mover);
        await TeamSteps.expectTeams(gameConfig, [], 'Server-1 drops its team once its last local member moved to server-2');
        await TeamSteps.expectMemberBox(mover, owner);
        expect(
            (await TeamSteps.fetchFakeServersState(secondServerConfig, owner.playerId, 'teams')).team.remotePlayersIds,
            'The owner its arrival created the copy with is the only remote entry of the server-2 copy the member joined'
        ).toEqual([owner.playerId]);
        let moverLife = (await GameplayE2eStateApi.fetchPlayer(secondServerConfig, CrossServerHouseAssignment.SECOND_HOUSE, mover.playerName)).life;
        let lowered = await RoomObjectsApi.setPlayerAffectedProperty(secondServerConfig, CrossServerHouseAssignment.SECOND_HOUSE, mover.playerName, moverLife - 1);
        expect(lowered.value, 'The life of the member on server-2 is lowered, so its team update is queued').toBe(moverLife - 1);
        await expect.poll(
            async () => (await SecurityApi.request(secondServerConfig, 'GET', TestCrossServerTeamOwnerRemoval.QUEUE_CALLS_PATH)).called,
            {message: 'Server-2 queues the team update of the member', timeout: TimeConstants.SERVER_RESPONSE}
        ).toBeGreaterThan(0);
        await TeamOwnerRemovalSteps.expectSentRequests(secondServerConfig, mover.page, [], 'Server-2 sends no team request to itself for the member join or its queued update');
        expect(
            await TeamSceneJoinGate.fireRecord(secondServerConfig, owner, 'The pending arrival timer of the owner fires without a scene join'),
            'The dropped arrival of the owner has no other team server to send its disband to'
        ).toEqual({fired: true, dropped: true});
        await TeamOwnerRemovalSteps.expectDisbanded([secondServerConfig], owner, [mover], 'The dropped arrival of the owner disbands the server-2 copy');
        await TeamOwnerRemovalSteps.expectSentRequests(secondServerConfig, mover.page, [], 'Server-2 sends the disband to no server, never to itself');
    }

    static run()
    {
        test.describe('Cross Server Team Owner Removal', () => {
            test('the expired scene change record of the owner disbands its team on both servers', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamOwnerRemoval.runOwnerSceneChangeExpiryTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('the pending arrival of the owner never joined on server-2 disbands the team on both servers', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamOwnerRemoval.runOwnerArrivalTimerTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('the owner join rejected by a busy server-2 disbands the team on both servers', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamOwnerRemoval.runOwnerRejectedJoinTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('the owner arrival refused by server-2 disbands the team and sends only the disband', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamOwnerRemoval.runOwnerRefusedArrivalTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('the owner arrival applied by server-2 with its answer lost disbands the team on both servers', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamOwnerRemoval.runOwnerLostArrivalAnswerTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a received leave of the owner ID is ignored with an older membership and disbands the copy with the current one', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamOwnerRemoval.runReceivedOwnerLeaveTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('the owner removing its own ID disbands the team and sends only the disband', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamOwnerRemoval.runOwnerRemovesItselfTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('the owner accepting the invite of another player disbands its old team and joins the new one', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamOwnerRemoval.runOwnerJoinsAnotherTeamTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('the owner leave of an older login never disbands the team the owner formed again with a newer login', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamOwnerRemoval.runOlderOwnerLoginLeaveTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a copy whose only remote entry is its owner on the same server never sends a team request to itself', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamOwnerRemoval.runOwnerOnlyRemoteEntryTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
        });
    }

}

TestCrossServerTeamOwnerRemoval.run();
