/**
 *
 * Reldens - Test Cross Server Clan Sync Failures
 *
 * Tests a clan members change that server-2 fails to load (exclusive group, the second house on server-2 and the town
 * on server-1): the clan owner plays the town on server-1 and its member walks into the second house on server-2, and
 * the owner removing that member sends it out of the clan on server-2 (the create form, the clan modifier reverted and
 * its only clan chat line the removed line, its chat recorded again on server-2); with the next clan members load of
 * server-2 rejected once (the members change route answers an error) the member is still sent there, so a failed members change never
 * leaves the removed member in its clan on the other server (code audit untested path, clan-cross-server-state-sync.js
 * members load throwing); with or without that failure the removal emits one "reldens.clanRemoveMemberBeforeSendUpdate"
 * for the member on server-1 (sent by the owner session) and one "reldens.clanLeaveBeforeSendUpdate" on server-2 when
 * it applies the members change (sent as the clan owner, the removed member as its remove id), each server only its
 * own one, ISSUE #594; and with the errors of server-1 recorded, server-2
 * answers the members change it applied as a success although the removed member was its last clan player online, so
 * server-1 logs no refusal of it; and a
 * clan of three disbanded by its owner while the first clan member row delete is rejected once (the members are deleted
 * by player id, the lowest one first) keeps the clan with that member and its panel while the other two leave.
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { CrossServerHouseAssignment } = require('./helpers/cross-server-house-assignment');
const { ClanSteps } = require('./helpers/clan-steps');
const { ServerEventsApi } = require('./helpers/server-events-api');
const { ChatSteps } = require('./helpers/chat-steps');
const { SecurityApi } = require('./helpers/security-api');
const { TimeConstants } = require('./helpers/time-constants');
const { LoginServerApi } = require('./helpers/login-server-api');
const { Selectors } = require('./selectors');
const { TeamsConst } = require('../../lib/teams/constants');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestCrossServerClanSyncFailures
{

    static MEMBERS_CHANGE_RETRY_WAIT_MS = TeamsConst.SYNC.MEMBERS_CHANGE_RETRY_MS + 1500;

    static async runRemovedRemoteMemberTest(context, isLoadFailing)
    {
        let {gameConfig, e2eGroup} = context;
        let secondServerConfig = await CrossServerHouseAssignment.assignHouseToSecondServer(context);
        let {clanId, players} = await ClanSteps.enterWithClan(context, 2, 1);
        let [owner, member] = players;
        await CrossServerHouseAssignment.walkFromTown(
            Object.assign({}, context, {page: member.page, gameConfig: Object.assign({}, gameConfig, {e2ePlayerName: member.playerName})}),
            CrossServerHouseAssignment.SECOND_HOUSE
        );
        let failure = await SecurityApi.request(secondServerConfig, 'POST', '/api/e2e/live-objects/entity-method-override', {
            group: e2eGroup,
            entityKey: 'clanMembers',
            methodKey: 'loadByWithRelations',
            failuresCount: isLoadFailing ? 1 : 0,
            rejects: true
        });
        expect(failure.methodKey, 'The clan members load of server-2 is overridden: '+failure.error).toBe('loadByWithRelations');
        let secondServerContext = {gameConfig: secondServerConfig, e2eGroup};
        await ServerEventsApi.record(context, ClanSteps.REMOVED_UPDATE_EVENTS);
        await ServerEventsApi.record(secondServerContext, ClanSteps.REMOVED_UPDATE_EVENTS);
        await ChatSteps.recordChat(member.page);
        await ClanSteps.leave(owner, clanId, String(member.playerId));
        await ClanSteps.expectOutOfClan(
            secondServerConfig,
            member,
            CrossServerHouseAssignment.SECOND_HOUSE,
            TeamsConst.CHAT.MESSAGE.REMOVED,
            member.playerName
        );
        await ClanSteps.expectRemovedUpdates(
            context,
            {clanId, players},
            [member],
            false,
            false,
            ClanSteps.REMOVE_MEMBER_EVENT
        );
        await ClanSteps.expectRemovedUpdates(
            secondServerContext,
            {clanId, players},
            [member],
            false,
            false,
            ClanSteps.MEMBERS_CHANGE_REMOVED_EVENT
        );
    }

    static async runAnsweredMembersChangeTest(context, isMemberOnSecondServer)
    {
        let {page, gameConfig, e2eGroup} = context;
        await LoginServerApi.setFakeDisconnectServers(gameConfig, e2eGroup, [], true);
        if(isMemberOnSecondServer){
            await TestCrossServerClanSyncFailures.runRemovedRemoteMemberTest(context, false);
        }
        if(!isMemberOnSecondServer){
            await CrossServerHouseAssignment.assignHouseToSecondServer(context);
            let {clanId, players} = await ClanSteps.enterWithClan(context, 2, 1);
            await ClanSteps.leave(players[0], clanId, String(players[1].playerId));
            await expect(players[1].page.locator(Selectors.clans.nameInput), 'The removed member on server-1 gets the create form')
                .toHaveCount(1, {timeout: TimeConstants.SERVER_RESPONSE});
        }
        await page.waitForTimeout(TestCrossServerClanSyncFailures.MEMBERS_CHANGE_RETRY_WAIT_MS);
        let {loggedErrors} = await SecurityApi.request(gameConfig, 'GET', '/api/e2e/login-server/fake-disconnect-state');
        expect(
            loggedErrors.filter(loggedError => loggedError.includes('Servers sync "'+TeamsConst.SYNC.MEMBERS+'" refused')),
            'Server-2 answers the members change as a success, with no clan player left online there or no copy of the clan'
        ).toEqual([]);
    }

    static async runFailedMemberDeleteDisbandTest(context)
    {
        let {gameConfig, e2eGroup} = context;
        let {clanId, players} = await ClanSteps.enterWithClan(context, 3, 2);
        let failure = await SecurityApi.request(gameConfig, 'POST', '/api/e2e/live-objects/entity-method-override', {
            group: e2eGroup,
            entityKey: 'clanMembers',
            methodKey: 'delete',
            failuresCount: 1,
            rejects: true
        });
        expect(failure.methodKey, 'The next clan member row delete fails: '+failure.error).toBe('delete');
        await ClanSteps.leave(players[0], clanId);
        let [keptMember, ...leftMembers] = [...players].sort((playerA, playerB) => playerA.playerId - playerB.playerId);
        for(let leftMember of leftMembers){
            await expect(leftMember.page.locator(Selectors.clans.nameInput), leftMember.playerName+' leaves the clan')
                .toHaveCount(1, {timeout: TimeConstants.SERVER_RESPONSE});
        }
        await ClanSteps.expectMembers(gameConfig, clanId, [keptMember.playerId], 'The clan stays with the member whose row was not deleted');
        await expect(keptMember.page.locator(Selectors.clans.container), keptMember.playerName+' keeps the clan panel').toHaveCount(1);
    }

    static run()
    {
        test.describe('Cross Server Clan Sync Failures', () => {
            test('a clan disband whose member row delete fails keeps the clan with that member and the others leave', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerClanSyncFailures.runFailedMemberDeleteDisbandTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a clan member on server-2 removed by its owner on server-1 gets the create form', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerClanSyncFailures.runRemovedRemoteMemberTest({page, secondPage, gameConfig, e2eGroup, longRun}, false);
            });
            test('a members change applied on server-2 with no clan player left online there is answered as a success', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerClanSyncFailures.runAnsweredMembersChangeTest({page, secondPage, gameConfig, e2eGroup, longRun}, true);
            });
            test('a members change for a clan server-2 does not hold is answered as a success', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerClanSyncFailures.runAnsweredMembersChangeTest({page, secondPage, gameConfig, e2eGroup, longRun}, false);
            });
            test('a clan member removed while server-2 fails to load the members change still leaves the clan there', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestCrossServerClanSyncFailures.runRemovedRemoteMemberTest({page, secondPage, gameConfig, e2eGroup, longRun}, true);
            });
        });
    }

}

TestCrossServerClanSyncFailures.run();
