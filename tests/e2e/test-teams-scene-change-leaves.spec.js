/**
 *
 * Reldens - Test Teams Scene Change Leaves
 *
 * Tests a team of three on one server whose member B changes the scene to the forest with its join held
 * (TeamSceneJoinGate) while another member leaves the team: the member A leaving, or the owner removing A, keeps the
 * team with its owner and B, B joins it once its join is released and both boxes list each other (the member changing
 * the scene still counts as a team member); and the owner removing B while it changes the scene is accepted (B counts
 * as a team member), the team keeps the owner and A and B gets its team box closed on its join. The scene change record
 * of a held member whose client closes before its join (page reload) expires (ISSUE #561, its TeamsConst.SYNC
 * ARRIVAL_TIMEOUT_MS timer captured and fired by TeamArrivalTimerProbe): a team of two ends, the owner gets its box
 * closed and the member logging in again never rejoins; a team of three keeps the owner and the other member and its
 * update drops the member from both boxes; and the leave of that member goes to the other servers (TeamsProbe fake
 * server C). A join within the time keeps the team (the held joins released above and the rejoin after a disconnect
 * in test-teams-scene-change.spec.js).
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { TeamSteps } = require('./helpers/team-steps');
const { TeamSceneJoinGate } = require('./helpers/team-scene-join-gate');
const { RoomMessagesRecorder } = require('./helpers/room-messages-recorder');
const { Navigation } = require('./helpers/navigation');
const { Login } = require('./helpers/login');
const { TimeConstants } = require('./helpers/time-constants');
const { TeamsConst } = require('../../lib/teams/constants');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestTeamsSceneChangeLeaves
{

    static async enterWithHeldMember(context, playersCount = 3)
    {
        let {gameConfig} = context;
        test.setTimeout(TimeConstants.forLongRun(TimeConstants.GAME_START * (playersCount + 4), context.longRun));
        let [owner, ...members] = await TeamSteps.enterPlayers(context, playersCount);
        await TeamSteps.formTeam(gameConfig, owner, members);
        let stayers = members.slice(0, -1);
        let held = members[members.length - 1];
        held.userSuffix = TeamSteps.USER_SUFFIXES[playersCount - 1];
        return {owner, leaver: stayers[0], stayers, held, joinGate: await TeamSceneJoinGate.holdForestJoin(gameConfig, owner, held, stayers)};
    }

    static async runExpiredTeamOfTwoTest(context)
    {
        let {gameConfig, longRun} = context;
        let {owner, held, joinGate} = await TestTeamsSceneChangeLeaves.enterWithHeldMember(context, 2);
        await TeamSceneJoinGate.expireHeldRecord(gameConfig, held, joinGate);
        await TeamSteps.expectTeams(gameConfig, [], 'The expired scene change record of the member ends the team of two, like a logout');
        await expect(owner.page.locator('#box-'+TeamsConst.KEY+owner.playerId), 'The owner gets its team box closed')
            .toHaveCount(0, {timeout: TimeConstants.SERVER_RESPONSE});
        await Login.loginRootPlayer(held.page, gameConfig, longRun, held.userSuffix);
        await Navigation.waitForRoom(held.page, Login.FOREST_ROOM_NAME, TimeConstants.ROOM_TRANSITION);
        await TeamSteps.expectTeams(gameConfig, [], 'The member logging in after the expiry never rejoins the team');
        await expect(held.page.locator('#box-'+TeamsConst.KEY+owner.playerId), 'The member logging in again has no team box').toHaveCount(0);
    }

    static async runExpiredTeamOfThreeTest(context)
    {
        let {owner, stayers, held, joinGate} = await TestTeamsSceneChangeLeaves.enterWithHeldMember(context, 3);
        await TeamSceneJoinGate.expireHeldRecord(context.gameConfig, held, joinGate);
        await TeamSteps.expectTeams(
            context.gameConfig,
            [[owner.playerId, TeamSteps.sortedIds([owner, ...stayers])]],
            'The expired scene change record of a member of a team of three keeps the owner and the other member'
        );
        for(let player of [owner, ...stayers]){
            await expect(player.page.locator('#box-'+TeamsConst.KEY+owner.playerId+' .team-player-'+held.playerId), 'The team update drops it')
                .toHaveCount(0, {timeout: TimeConstants.SERVER_RESPONSE});
        }
    }

    static async runExpiredLeaveSentTest(context)
    {
        let {gameConfig} = context;
        let {owner, held, joinGate} = await TestTeamsSceneChangeLeaves.enterWithHeldMember(context, 2);
        await TeamSteps.setupFakeServers(context, 'teams', owner.playerId);
        await TeamSceneJoinGate.expireHeldRecord(gameConfig, held, joinGate);
        await expect.poll(
            async () => (await TeamSteps.fetchFakeServersState(gameConfig, owner.playerId, 'teams')).servers.c.requests.filter(
                sentRequest => TeamsConst.SYNC.LEAVE+':'+held.playerId === sentRequest.action+':'+sentRequest.playerId
            ).length,
            {message: 'The other servers get the leave of the expired member', timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(1);
        await TeamSteps.expectTeams(
            gameConfig,
            [[owner.playerId, TeamSteps.sortedIds([owner, ...TeamSteps.FAKE_MEMBERS])]],
            'The team keeps the owner and the members of the other servers'
        );
    }

    static async expectBoxesListEachOther(owner, member)
    {
        await TeamSteps.expectMemberBox(member, owner);
        await expect(owner.page.locator('#box-'+TeamsConst.KEY+owner.playerId+' .team-player-'+member.playerId), 'The owner box lists the member')
            .toHaveCount(1, {timeout: TimeConstants.SERVER_RESPONSE});
    }

    static async runMemberLeavesWhileOtherChangesSceneTest(context, isRemovedByOwner)
    {
        let {owner, leaver, held, joinGate} = await TestTeamsSceneChangeLeaves.enterWithHeldMember(context);
        await RoomMessagesRecorder.sendMessage(
            isRemovedByOwner ? owner.page : leaver.page,
            isRemovedByOwner ? {act: TeamsConst.ACTIONS.TEAM_REMOVE, remove: String(leaver.playerId)} : {act: TeamsConst.ACTIONS.TEAM_LEAVE}
        );
        await TeamSceneJoinGate.releaseForestJoin(
            joinGate,
            held,
            context.gameConfig,
            [[owner.playerId, TeamSteps.sortedIds([owner, held])]],
            'A member leaving while another one changes the scene keeps the team with the owner and the member that changes the scene'
        );
        await TestTeamsSceneChangeLeaves.expectBoxesListEachOther(owner, held);
    }

    static async runOwnerRemovesMemberChangingSceneTest(context)
    {
        let {owner, leaver, held, joinGate} = await TestTeamsSceneChangeLeaves.enterWithHeldMember(context);
        await RoomMessagesRecorder.sendMessage(owner.page, {act: TeamsConst.ACTIONS.TEAM_REMOVE, remove: String(held.playerId)});
        await TeamSceneJoinGate.releaseForestJoin(
            joinGate,
            held,
            context.gameConfig,
            [[owner.playerId, TeamSteps.sortedIds([owner, leaver])]],
            'The owner removing a member that changes the scene is accepted, the team keeps the owner and the other member'
        );
        await expect(held.page.locator('#box-'+TeamsConst.KEY+owner.playerId), 'The removed member gets its team box closed on its join')
            .toHaveCount(0, {timeout: TimeConstants.SERVER_RESPONSE});
        await expect(owner.page.locator('#box-'+TeamsConst.KEY+owner.playerId+' .team-player-'+held.playerId), 'The owner box drops it')
            .toHaveCount(0, {timeout: TimeConstants.SERVER_RESPONSE});
    }

    static run()
    {
        test.describe('Teams Scene Change Leaves', () => {
            test('a member leaving while another member changes the scene keeps the team with the member that changes the scene', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestTeamsSceneChangeLeaves.runMemberLeavesWhileOtherChangesSceneTest({page, secondPage, gameConfig, e2eGroup, longRun}, false);
            });
            test('the owner removing a member while another member changes the scene keeps the team with the member that changes the scene', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestTeamsSceneChangeLeaves.runMemberLeavesWhileOtherChangesSceneTest({page, secondPage, gameConfig, e2eGroup, longRun}, true);
            });
            test('the owner removing a member that changes the scene is accepted and that member gets its team box closed on its join', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestTeamsSceneChangeLeaves.runOwnerRemovesMemberChangingSceneTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('an expired scene change record ends a team of two, closes the owner box and a later login never rejoins', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestTeamsSceneChangeLeaves.runExpiredTeamOfTwoTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('an expired scene change record keeps a team of three going and its update drops the member', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestTeamsSceneChangeLeaves.runExpiredTeamOfThreeTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('an expired scene change record sends the leave of that member to the other servers', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestTeamsSceneChangeLeaves.runExpiredLeaveSentTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
        });
    }

}

TestTeamsSceneChangeLeaves.run();
