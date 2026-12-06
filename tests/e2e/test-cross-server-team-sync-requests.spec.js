/**
 *
 * Reldens - Test Cross Server Team Sync Requests
 *
 * Tests the signed teams sync requests a configured other server sends with an action or a payload this server can not
 * apply (exclusive group, a team of two on server-1 with one remote member on each fake server of TeamsProbe, the raw
 * payload sent as the fake server B and its sync answer read back): an unknown action is refused; an arrival with an
 * invalid arriving player id is refused and leaves no team copy; an update whose players is not an object changes none
 * of the team members; and an update of B whose players only have ids that are not positive integers adds none of
 * them, its players replacing the ones of B so the member of B is dropped; and a real team member walking into the
 * second house on server-2 while server-2 cancels its team copy creations (reldens.beforeTeamCreate) is refused
 * there, so server-1 drops it, ends the team of one and tells the mover it left, the invite team create on server-1
 * emitting only reldens.beforeInviteAcceptedTeamCreate and the cancelled arrival team copy create on server-2 only
 * reldens.beforeTeamCreate, once each (ISSUE #596; code audit untested paths,
 * team-cross-server-state-sync.js and group-cross-server-state-sync.js received requests); and the owner removing the
 * member of the fake server C, then the team update C sent before it got that removal (its member still listed) never
 * adds the removed member back (ISSUE #544, PR #385 review comment 4744111612).
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { TeamSteps } = require('./helpers/team-steps');
const { SecurityApi } = require('./helpers/security-api');
const { CrossServerHouseAssignment } = require('./helpers/cross-server-house-assignment');
const { GameplayE2eStateApi } = require('./helpers/gameplay-e2e-state-api');
const { ServerEventsApi } = require('./helpers/server-events-api');
const { TimeConstants } = require('./helpers/time-constants');
const { RoomMessagesRecorder } = require('./helpers/room-messages-recorder');
const { TeamsConst } = require('../../lib/teams/constants');
const { GameConst } = require('../../lib/game/constants');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestCrossServerTeamSyncRequests
{

    static SEND_PATH = '/api/e2e/teams/fake-servers/send';
    static CREATE_EVENT = 'reldens.beforeTeamCreate';
    static INVITE_CREATE_EVENT = 'reldens.beforeInviteAcceptedTeamCreate';
    static UNKNOWN_ACTION = 'e2e-unknown-action';
    static INVALID_ARRIVING_PLAYER_ID = '-3';
    static INVALID_GROUP_ID = '990001';
    static SMALL_PAYLOAD_LENGTH = 32;
    static LIFETIME_EXCESS_MS = 5000;
    static LIMITER_REQUESTS_CAP = 1000;

    static async formTeamWithFakeServers(context)
    {
        let {gameConfig} = context;
        let [owner, member] = await TeamSteps.enterPlayers(context, 2);
        await TeamSteps.formTeam(gameConfig, owner, [member]);
        await TeamSteps.setupFakeServers(context, 'teams', owner.playerId);
        return {owner, member};
    }

    static async sendRaw(gameConfig, action, groupId, rawPayload)
    {
        let sent = await SecurityApi.request(gameConfig, 'POST', TestCrossServerTeamSyncRequests.SEND_PATH, {
            key: 'b',
            action,
            groupId: String(groupId),
            rawPayload
        });
        expect(sent.sent, 'The fake server B sends its raw '+action+' request: '+sent.error).toBe(true);
        return sent.answer;
    }

    static async expectMembersKept(gameConfig, owner, member, message, fakeMembers = TeamSteps.FAKE_MEMBERS)
    {
        await TeamSteps.expectTeams(
            gameConfig,
            [[owner.playerId, TeamSteps.sortedIds([owner, member, ...fakeMembers])]],
            message
        );
    }

    static async runRemovedMemberStaleUpdateTest(context)
    {
        let {gameConfig} = context;
        let {owner, member} = await TestCrossServerTeamSyncRequests.formTeamWithFakeServers(context);
        let [keptFakeMember, removedFakeMember] = TeamSteps.FAKE_MEMBERS;
        await RoomMessagesRecorder.sendMessage(owner.page, {act: TeamsConst.ACTIONS.TEAM_REMOVE, remove: String(removedFakeMember.playerId)});
        await TestCrossServerTeamSyncRequests.expectMembersKept(gameConfig, owner, member, 'The owner removes the member of C', [keptFakeMember]);
        await TeamSteps.sendAsFakeServer(gameConfig, 'c', TeamsConst.SYNC.UPDATE, owner.playerId);
        await owner.page.waitForTimeout(TeamSteps.SETTLE_MS);
        await TestCrossServerTeamSyncRequests.expectMembersKept(
            gameConfig,
            owner,
            member,
            'The update C sent before it got the removal never adds the removed member back',
            [keptFakeMember]
        );
    }

    static async runUnknownActionTest(context)
    {
        let {gameConfig} = context;
        let {owner, member} = await TestCrossServerTeamSyncRequests.formTeamWithFakeServers(context);
        expect(
            await TestCrossServerTeamSyncRequests.sendRaw(gameConfig, TestCrossServerTeamSyncRequests.UNKNOWN_ACTION, owner.playerId, {}),
            'An unknown sync action is refused'
        ).toBe(false);
        await TestCrossServerTeamSyncRequests.expectMembersKept(gameConfig, owner, member, 'The unknown action changes no member');
    }

    static async runInvalidArrivalTest(context)
    {
        let {gameConfig} = context;
        await TestCrossServerTeamSyncRequests.formTeamWithFakeServers(context);
        expect(
            await TestCrossServerTeamSyncRequests.sendRaw(gameConfig, TeamsConst.SYNC.ARRIVE, TestCrossServerTeamSyncRequests.INVALID_GROUP_ID, {
                arrivingPlayerId: TestCrossServerTeamSyncRequests.INVALID_ARRIVING_PLAYER_ID,
                players: {}
            }),
            'An arrival with an invalid arriving player id is refused'
        ).toBe(false);
        expect(
            Boolean((await TeamSteps.fetchState(gameConfig)).teams?.[TestCrossServerTeamSyncRequests.INVALID_GROUP_ID]),
            'The refused arrival leaves no team copy'
        ).toBe(false);
    }

    static async runInvalidOwnerArrivalTest(context, isOwnerOnUnknownServer)
    {
        let {gameConfig} = context;
        let {owner} = await TestCrossServerTeamSyncRequests.formTeamWithFakeServers(context);
        let fakeServerUrl = (await TeamSteps.fetchFakeServersState(gameConfig, owner.playerId)).servers.b.serverUrl;
        let arrivingPlayerId = String(TeamSteps.FAKE_MEMBERS[0].playerId);
        let players = {[arrivingPlayerId]: {serverUrl: fakeServerUrl, data: {player_id: Number(arrivingPlayerId), name: 'E2eArriving'}}};
        if(isOwnerOnUnknownServer){
            players[TestCrossServerTeamSyncRequests.INVALID_GROUP_ID] = {
                serverUrl: fakeServerUrl+'-unknown',
                data: {player_id: Number(TestCrossServerTeamSyncRequests.INVALID_GROUP_ID), name: 'E2eOwner'}
            };
        }
        expect(
            await TestCrossServerTeamSyncRequests.sendRaw(gameConfig, TeamsConst.SYNC.ARRIVE, TestCrossServerTeamSyncRequests.INVALID_GROUP_ID, {
                arrivingPlayerId,
                players
            }),
            'An arrival for a new team whose owner entry is '+(isOwnerOnUnknownServer ? 'on an unknown server' : 'missing')+' is refused'
        ).toBe(false);
        expect(
            Boolean((await TeamSteps.fetchState(gameConfig)).teams?.[TestCrossServerTeamSyncRequests.INVALID_GROUP_ID]),
            'The refused arrival creates no team copy'
        ).toBe(false);
    }

    static async runInvalidUpdatePlayersTest(context, players)
    {
        let {gameConfig} = context;
        let {owner, member} = await TestCrossServerTeamSyncRequests.formTeamWithFakeServers(context);
        let fakeServerUrl = (await TeamSteps.fetchFakeServersState(gameConfig, owner.playerId)).servers.b.serverUrl;
        await TestCrossServerTeamSyncRequests.sendRaw(gameConfig, TeamsConst.SYNC.UPDATE, owner.playerId, {
            serverUrl: fakeServerUrl,
            players: 'object' === players ? {'-1': {serverUrl: fakeServerUrl, data: {}}, abc: {serverUrl: fakeServerUrl, data: {}}} : players
        });
        await TestCrossServerTeamSyncRequests.expectMembersKept(
            gameConfig,
            owner,
            member,
            'object' === players
                ? 'The update of B with only invalid ids adds none of them and leaves B with no member'
                : 'An update whose players is not an object changes no member',
            'object' === players ? TeamSteps.FAKE_MEMBERS.slice(1) : TeamSteps.FAKE_MEMBERS
        );
    }

    static async runCancelledRemoteTeamTest(context)
    {
        let {page, gameConfig, e2eGroup} = context;
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let [member, owner] = await TeamSteps.enterPlayers(context, 2);
        let secondServerContext = {gameConfig: secondServerConfig, e2eGroup};
        let createEvents = [
            TestCrossServerTeamSyncRequests.INVITE_CREATE_EVENT,
            TestCrossServerTeamSyncRequests.CREATE_EVENT
        ];
        await ServerEventsApi.record(context, createEvents);
        await TeamSteps.formTeam(gameConfig, owner, [member]);
        let cancelled = await GameplayE2eStateApi.cancelEvent(
            secondServerConfig,
            e2eGroup,
            TestCrossServerTeamSyncRequests.CREATE_EVENT,
            'continueBeforeCreate'
        );
        expect(cancelled.cancelled, 'Server-2 cancels its next team copy creations: '+cancelled.error).toBe(true);
        await ServerEventsApi.record(secondServerContext, createEvents);
        await CrossServerHouseAssignment.walkFromTown(context, CrossServerHouseAssignment.SECOND_HOUSE);
        await TeamSteps.expectTeams(gameConfig, [], 'Server-1 drops the mover whose team copy server-2 could not create and the team of one ends');
        await expect(page.locator('#box-'+TeamsConst.KEY+owner.playerId), 'The mover is told it left the team')
            .toHaveCount(0, {timeout: TimeConstants.SERVER_RESPONSE});
        let createdEvent = (isContinued) => [{teamProps: 'object', teamsPlugin: 'object', continueBeforeCreate: isContinued}];
        let serverCreates = [
            {serverContext: context, expectedEvents: [[createdEvent(true)], []]},
            {serverContext: secondServerContext, expectedEvents: [[], [createdEvent(false)]]}
        ];
        for(let serverCreate of serverCreates){
            await expect.poll(
                async () => await ServerEventsApi.fetchRecordedByEvent(
                    serverCreate.serverContext,
                    createEvents,
                    () => true
                ),
                {
                    message: 'The invite team create of server-1 emits only reldens.beforeInviteAcceptedTeamCreate and'
                        +' the cancelled arrival team copy create of server-2 only reldens.beforeTeamCreate, once each'
                        +' (ISSUE #596)',
                    timeout: TimeConstants.SERVER_RESPONSE
                }
            ).toEqual(serverCreate.expectedEvents);
        }
    }

    static async postSignedSyncRequest(page, gameConfig, payloadLength, expiresInMs)
    {
        let signed = await SecurityApi.request(gameConfig, 'POST', '/api/e2e/security/signed-sync-request', {payloadLength, expiresInMs});
        expect(signed.payloadLength, 'The signed request payload has the asked length').toBe(payloadLength);
        let answer = await page.request.post(SecurityApi.baseUrl(gameConfig)+signed.routePath, {data: signed.requestBody});
        expect(answer.status(), 'The signed route never answers a server error').toBeLessThan(500);
        return {status: answer.status(), isSuccess: (await answer.json()).isSuccess};
    }

    static async runSignedShapeLimitsTest(context)
    {
        let {page, gameConfig} = context;
        let maxLength = GameConst.SIGNED_TOKENS.SERVERS_SYNC_MAX_PAYLOAD_LENGTH;
        let maxLifetime = GameConst.SIGNED_TOKENS.SERVERS_SYNC_MAX_LIFETIME;
        let post = (payloadLength, expiresInMs) => TestCrossServerTeamSyncRequests.postSignedSyncRequest(page, gameConfig, payloadLength, expiresInMs);
        expect(
            [
                await post(TestCrossServerTeamSyncRequests.SMALL_PAYLOAD_LENGTH, GameConst.SIGNED_TOKENS.SERVERS_SYNC_EXPIRATION),
                await post(maxLength, GameConst.SIGNED_TOKENS.SERVERS_SYNC_EXPIRATION),
                await post(TestCrossServerTeamSyncRequests.SMALL_PAYLOAD_LENGTH, maxLifetime),
                await post(maxLength + 1, GameConst.SIGNED_TOKENS.SERVERS_SYNC_EXPIRATION),
                await post(TestCrossServerTeamSyncRequests.SMALL_PAYLOAD_LENGTH, maxLifetime + TestCrossServerTeamSyncRequests.LIFETIME_EXCESS_MS)
            ],
            'Signed requests within the payload and lifetime limits pass, one character or a token lifetime over them is refused'
        ).toEqual([
            {status: 200, isSuccess: true},
            {status: 200, isSuccess: true},
            {status: 200, isSuccess: true},
            {status: 200, isSuccess: false},
            {status: 200, isSuccess: false}
        ]);
    }

    static async runCountedShapeLimitsTest(context)
    {
        let {page, gameConfig} = context;
        let limited = false;
        for(let requestIndex = 0; !limited && requestIndex < TestCrossServerTeamSyncRequests.LIMITER_REQUESTS_CAP; requestIndex++){
            let answer = await TestCrossServerTeamSyncRequests.postSignedSyncRequest(
                page,
                gameConfig,
                TestCrossServerTeamSyncRequests.SMALL_PAYLOAD_LENGTH,
                GameConst.SIGNED_TOKENS.SERVERS_SYNC_MAX_LIFETIME + TestCrossServerTeamSyncRequests.LIFETIME_EXCESS_MS
            );
            limited = SecurityApi.TOO_MANY_REQUESTS_STATUS === answer.status ? answer : false;
        }
        expect(limited, 'Signed requests whose token outlives the max lifetime are counted by the invalid requests limiter')
            .toEqual({status: SecurityApi.TOO_MANY_REQUESTS_STATUS, isSuccess: false});
        expect(
            await TestCrossServerTeamSyncRequests.postSignedSyncRequest(
                page,
                gameConfig,
                TestCrossServerTeamSyncRequests.SMALL_PAYLOAD_LENGTH,
                GameConst.SIGNED_TOKENS.SERVERS_SYNC_EXPIRATION
            ),
            'A normal signed request still passes while the invalid requests limiter is exhausted'
        ).toEqual({status: 200, isSuccess: true});
    }

    static run()
    {
        test.describe('Cross Server Team Sync Requests', () => {
            test('a team update of a server sent before it got the removal of its member never adds that member back', async ({ page, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamSyncRequests.runRemovedMemberStaleUpdateTest({page, gameConfig, e2eGroup, longRun});
            });
            test('signed teams sync requests over the payload length or the token lifetime limit are refused, within them pass', async ({ page, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamSyncRequests.runSignedShapeLimitsTest({page, gameConfig, e2eGroup, longRun});
            });
            test('signed requests over the token lifetime limit are counted by the invalid requests limiter and a normal one still passes', async ({ page, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamSyncRequests.runCountedShapeLimitsTest({page, gameConfig, e2eGroup, longRun});
            });
            test('a team arrival whose team copy creation server-2 cancels is refused and the mover leaves the team', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamSyncRequests.runCancelledRemoteTeamTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a teams sync request with an unknown action is refused and changes no member', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamSyncRequests.runUnknownActionTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a team arrival with an invalid arriving player id is refused and leaves no team copy', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamSyncRequests.runInvalidArrivalTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a team arrival for a new team with no owner entry is refused and creates no team copy', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamSyncRequests.runInvalidOwnerArrivalTest({page, secondPage, gameConfig, e2eGroup, longRun}, false);
            });
            test('a team arrival for a new team whose owner plays on an unknown server is refused and creates no team copy', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamSyncRequests.runInvalidOwnerArrivalTest({page, secondPage, gameConfig, e2eGroup, longRun}, true);
            });
            test('a team update whose players is not an object changes no member', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamSyncRequests.runInvalidUpdatePlayersTest({page, secondPage, gameConfig, e2eGroup, longRun}, 'e2e-not-an-object');
            });
            test('a team update whose players ids are not positive integers adds none of them', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerTeamSyncRequests.runInvalidUpdatePlayersTest({page, secondPage, gameConfig, e2eGroup, longRun}, 'object');
            });
        });
    }

}

TestCrossServerTeamSyncRequests.run();
