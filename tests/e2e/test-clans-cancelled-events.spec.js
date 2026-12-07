/**
 *
 * Reldens - Test Clans Cancelled Events
 *
 * Tests the clan flows when a server listener cancels one of their events (TeamSteps.cancelEvent sets the event flag
 * false for the group, the events are server wide so the spec runs in the exclusive group, ClanSteps enters the group
 * players with their clan and their room messages are recorded, every case waits for the cancelled run of the event
 * with TeamSteps.waitForCancelled): a cancelled clan invite start sends no invite; a cancelled clan join stores no
 * membership and restores the invite; a cancelled clan players update keeps the stored member but sends no clan update
 * and no accepted line; a cancelled clan disband deletes the memberships but keeps the clan row; cancelled updates
 * after a clan leave or a disconnection send the remaining owner no clan update without the member (the clan updates
 * of the join, still listing the member online, can reach the owner after the recording starts); a cancelled clan
 * enrich on a login leaves the member out of its clan with no panel; and a cancelled enrich update connects the member
 * but sends no clan update. The team cases are in test-teams-cancelled-events.spec.js.
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { TeamSteps } = require('./helpers/team-steps');
const { ClanSteps } = require('./helpers/clan-steps');
const { ChatSteps } = require('./helpers/chat-steps');
const { RoomMessagesRecorder } = require('./helpers/room-messages-recorder');
const { Login } = require('./helpers/login');
const { TimeConstants } = require('./helpers/time-constants');
const { Selectors } = require('./selectors');
const { TeamsConst } = require('../../lib/teams/constants');
const { ChatConst } = require('../../lib/chat/constants');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestClansCancelledEvents
{

    static async enterClan(context, membersCount, eventName, flagKey)
    {
        test.setTimeout(TimeConstants.forLongRun(TimeConstants.GAME_START * 6, context.longRun));
        let entered = await ClanSteps.enterWithClan(context, 2, membersCount);
        entered.cancelledCount = await TeamSteps.cancelEvent(context, eventName, flagKey);
        entered.eventName = eventName;
        for(let player of entered.players){
            await RoomMessagesRecorder.start(player.page);
        }
        return entered;
    }

    static async expectNoClanUpdates(players)
    {
        for(let player of players){
            expect(await TeamSteps.fetchMessages(player, TeamsConst.ACTIONS.CLAN_UPDATE), 'No clan update').toEqual([]);
        }
    }

    static async runClanInviteCancelledTest(context)
    {
        let entered = await TestClansCancelledEvents.enterClan(context, 0, 'reldens.tryClanStart', 'continueStart');
        await ClanSteps.invite(entered.players[0], entered.players[1]);
        await TeamSteps.waitForCancelled(context, entered.eventName, entered.cancelledCount);
        expect(
            await TeamSteps.fetchMessages(entered.players[1], TeamsConst.ACTIONS.CLAN_INVITE),
            'No invite'
        ).toEqual([]);
        expect(
            (await ClanSteps.fetchClans(context.gameConfig))[entered.clanId].pendingInvites,
            'None pending'
        ).toEqual([]);
    }

    static async runClanJoinCancelledTest(context)
    {
        let entered = await TestClansCancelledEvents.enterClan(
            context,
            0,
            'reldens.beforeClanJoin',
            'continueBeforeJoin'
        );
        let owner = entered.players[0];
        let invited = entered.players[1];
        await ClanSteps.join(context.gameConfig, owner, invited, entered.clanId, [owner.playerId]);
        await TeamSteps.waitForCancelled(context, entered.eventName, entered.cancelledCount);
        expect(
            await ClanSteps.fetchStoredMemberships(context.gameConfig, invited.playerId),
            'No membership'
        ).toEqual([]);
        expect(
            (await ClanSteps.fetchClans(context.gameConfig))[entered.clanId].pendingInvites,
            'The invite is restored'
        ).toEqual([invited.playerId]);
    }

    static async runClanUpdateCancelledTest(context)
    {
        let entered = await TestClansCancelledEvents.enterClan(
            context,
            0,
            'reldens.beforeClanUpdatePlayers',
            'continueBeforeJoinUpdate'
        );
        let owner = entered.players[0];
        let invited = entered.players[1];
        await ClanSteps.join(context.gameConfig, owner, invited, entered.clanId, TeamSteps.sortedIds(entered.players));
        await TeamSteps.waitForCancelled(context, entered.eventName, entered.cancelledCount);
        expect((await ClanSteps.fetchStoredMemberships(context.gameConfig, invited.playerId)).length, 'Stored').toBe(1);
        await TestClansCancelledEvents.expectNoClanUpdates(entered.players);
        expect(await ChatSteps.fetchTexts(owner.page, ChatConst.TYPES.TEAMS), 'No accepted line').toEqual([]);
    }

    static async runClanDisbandCancelledTest(context)
    {
        let entered = await TestClansCancelledEvents.enterClan(
            context,
            1,
            'reldens.beforeClanDisband',
            'continueDisband'
        );
        await ClanSteps.leave(entered.players[0], entered.clanId);
        await TeamSteps.waitForCancelled(context, entered.eventName, entered.cancelledCount);
        for(let player of entered.players){
            expect(await ClanSteps.fetchStoredMemberships(context.gameConfig, player.playerId), 'Deleted').toEqual([]);
        }
        expect(await ClanSteps.fetchStoredClans(context.gameConfig, {id: entered.clanId}), 'The clan row is kept')
            .toHaveLength(1);
    }

    static async runClanLeaveUpdateCancelledTest(context, eventName, leaveMember)
    {
        let entered = await TestClansCancelledEvents.enterClan(context, 1, eventName, 'continueLeave');
        let owner = entered.players[0];
        let member = entered.players[1];
        await leaveMember(member, entered.clanId);
        await TeamSteps.waitForCancelled(context, entered.eventName, entered.cancelledCount);
        await ClanSteps.expectConnected(context.gameConfig, entered.clanId, [owner], 'Only the owner is connected');
        expect(
            (await TeamSteps.fetchMessages(owner, TeamsConst.ACTIONS.CLAN_UPDATE)).filter(
                (clanUpdate) => !Object.keys(clanUpdate.players || {}).includes(String(member.playerId))
            ),
            'No clan update without the member reaches the owner'
        ).toEqual([]);
    }

    static async runClanEnrichCancelledTest(context, eventName, connectedPlayers)
    {
        test.setTimeout(TimeConstants.forLongRun(TimeConstants.GAME_START * 4, context.longRun));
        let seeded = await ClanSteps.seedGroupClan(context, 0, [0, 1]);
        await Login.loginRootPlayer(context.page, context.gameConfig, context.longRun);
        let owner = Object.assign({page: context.page}, seeded.players[0]);
        await RoomMessagesRecorder.start(owner.page);
        let cancelledCount = await TeamSteps.cancelEvent(context, eventName, 'continueProcess');
        await Login.loginRootPlayer(context.secondPage, context.gameConfig, context.longRun, '2');
        await TeamSteps.waitForCancelled(context, eventName, cancelledCount);
        await ClanSteps.expectConnected(
            context.gameConfig,
            seeded.clanId,
            connectedPlayers(seeded.players),
            'Connected'
        );
        await TestClansCancelledEvents.expectNoClanUpdates([owner]);
        await expect(context.secondPage.locator(Selectors.clans.container), 'The member gets no clan panel')
            .toHaveCount(0);
    }

    static run()
    {
        test.describe('Clans Cancelled Events', () => {
            test('cancelled clan invite start sends no clan invite', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestClansCancelledEvents.runClanInviteCancelledTest(
                    {page, secondPage, screenshots, gameConfig, e2eGroup, longRun}
                );
            });
            test('cancelled clan join stores no membership and restores the invite', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestClansCancelledEvents.runClanJoinCancelledTest(
                    {page, secondPage, screenshots, gameConfig, e2eGroup, longRun}
                );
            });
            test('cancelled clan players update sends no clan update and no accepted line', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestClansCancelledEvents.runClanUpdateCancelledTest(
                    {page, secondPage, screenshots, gameConfig, e2eGroup, longRun}
                );
            });
            test('cancelled clan disband keeps the clan row', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestClansCancelledEvents.runClanDisbandCancelledTest(
                    {page, secondPage, screenshots, gameConfig, e2eGroup, longRun}
                );
            });
            test('cancelled update after a clan leave sends the owner no clan update', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestClansCancelledEvents.runClanLeaveUpdateCancelledTest(
                    {page, secondPage, screenshots, gameConfig, e2eGroup, longRun},
                    'reldens.clanLeaveAfterSendUpdate',
                    (member, clanId) => ClanSteps.leave(member, clanId)
                );
            });
            test('cancelled update after a clan disconnection sends the owner no clan update', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestClansCancelledEvents.runClanLeaveUpdateCancelledTest(
                    {page, secondPage, screenshots, gameConfig, e2eGroup, longRun},
                    'reldens.clanDisconnectAfterSendUpdate',
                    (member) => member.page.reload()
                );
            });
            test('cancelled clan enrich leaves the member out of its clan', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestClansCancelledEvents.runClanEnrichCancelledTest(
                    {page, secondPage, screenshots, gameConfig, e2eGroup, longRun},
                    'reldens.beforeEnrichPlayerWithClan',
                    (players) => players.slice(0, 1)
                );
            });
            test('cancelled clan enrich update connects the member with no clan update', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestClansCancelledEvents.runClanEnrichCancelledTest(
                    {page, secondPage, screenshots, gameConfig, e2eGroup, longRun},
                    'reldens.beforeEnrichPlayerWithClanUpdate',
                    (players) => players.slice(0, 2)
                );
            });
        });
    }

}

TestClansCancelledEvents.run();
