/**
 *
 * Reldens - Test Team Update Multi Server Answers
 *
 * Tests a team update sent to several other servers whose answers are applied one by one (exclusive group, the teams
 * sync servers change for the group; TeamsProbe fake servers B and C on the teams sync route, each with one remote
 * member put in the team of two players logged in the town): with B failing and the update answer of C held, B is a
 * team server while the update waits for C, so the owner disband sent in that window reaches B and C (ISSUE #504
 * follow up) and the answer C gives once released after the disband changes nothing (the team stays removed); two
 * updates in flight at once (both answers of C held, its member renamed between them) keep the newer member data when
 * the first answer arrives after the second one (ISSUE #506), an older failure arriving after the newer answer does not
 * drop the member of C nor makes C unanswered, and answers arriving in order end with the newer data; a team disbanded
 * and formed again by the same owner while the old update waits for C does not get the old answer members; a queued
 * update of a team disbanded before its interval ends is never sent (B and C only get the leave); a B that failed an
 * update leaves the unanswered servers with its member back in the team once it answers the next update, while C kept
 * its member; and while the update waits for C, the member of C removed by the owner (its leave reaches B and C), the
 * member of C that C reports as gone (its signed leave), the newer member data C sends in its own signed update and a
 * local member moved to C are all kept once the late answer of C arrives (ISSUES #507 to #510).
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { TeamSteps } = require('./helpers/team-steps');
const { GameplayE2eStateApi } = require('./helpers/gameplay-e2e-state-api');
const { RoomMessagesRecorder } = require('./helpers/room-messages-recorder');
const { Login } = require('./helpers/login');
const { TimeConstants } = require('./helpers/time-constants');
const { TeamsConst } = require('../../lib/teams/constants');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestTeamUpdateMultiServerAnswers
{

    static TEAMS_SYNC_PATH = 'teams/package/teamCrossServerStateSync';
    static HELD_UPDATE_INTERVAL_MS = 4000;

    static async formTeamWithFakeServers(context)
    {
        let gameConfig = context.gameConfig;
        let [owner, member] = await TeamSteps.enterPlayers(context, 2);
        await TeamSteps.formTeam(gameConfig, owner, [member]);
        let [bUrl, cUrl] = await TeamSteps.setupFakeServers(context, 'teams', owner.playerId);
        return {
            owner,
            member,
            teamId: owner.playerId,
            ownerLife: (await GameplayE2eStateApi.fetchPlayer(gameConfig, Login.TOWN_ROOM_NAME, owner.playerName)).life,
            bUrl,
            cUrl
        };
    }

    static async holdUpdateAfterFailedServer(context)
    {
        let gameConfig = context.gameConfig;
        let team = await TestTeamUpdateMultiServerAnswers.formTeamWithFakeServers(context);
        await TeamSteps.setFakeServerMode(gameConfig, 'b', 'fail');
        await TeamSteps.setFakeServerMode(gameConfig, 'c', 'hold');
        await TeamSteps.lowerTownLife(gameConfig, team.owner, team.ownerLife - 1);
        await expect.poll(async () => {
            let {servers, team: fakeTeam} = await TeamSteps.fetchFakeServersState(gameConfig, team.teamId);
            return [servers.c.held, fakeTeam.unansweredServersUrls];
        }, {
            message: 'B failed the update and is a team server while the update waits for the held answer of C',
            timeout: TimeConstants.SERVER_RESPONSE
        }).toEqual([1, [team.bUrl]]);
        return team;
    }

    static async holdUpdateOfC(context)
    {
        let team = await TestTeamUpdateMultiServerAnswers.formTeamWithFakeServers(context);
        await TeamSteps.setFakeServerMode(context.gameConfig, 'c', 'hold');
        await TeamSteps.lowerTownLife(context.gameConfig, team.owner, team.ownerLife - 1);
        await TeamSteps.expectHeldAnswers(context.gameConfig, team.teamId, 'c', 1, 'The update waits for the held answer of C');
        return team;
    }

    static async expectActions(gameConfig, teamId, key, actions, message)
    {
        await expect.poll(
            async () => (await TeamSteps.fetchFakeServersState(gameConfig, teamId)).servers[key].requests.map(
                request => request.action
            ),
            {message, timeout: TimeConstants.SERVER_RESPONSE}
        ).toEqual(actions);
    }

    static async expectRemoteMembersAfterLateAnswer(context, team, remotePlayersIds, message)
    {
        await TeamSteps.releaseFakeServer(context.gameConfig, 'c');
        await team.owner.page.waitForTimeout(TeamSteps.SETTLE_MS);
        expect(
            (await TeamSteps.fetchFakeServersState(context.gameConfig, team.teamId)).team.remotePlayersIds,
            message
        ).toEqual(remotePlayersIds);
    }

    static async runDisbandWhileUpdateWaitsTest(context)
    {
        let gameConfig = context.gameConfig;
        let team = await TestTeamUpdateMultiServerAnswers.holdUpdateAfterFailedServer(context);
        let updateAndLeave = [TeamsConst.SYNC.UPDATE, TeamsConst.SYNC.LEAVE];
        await RoomMessagesRecorder.sendMessage(team.owner.page, {act: TeamsConst.ACTIONS.TEAM_LEAVE});
        await TeamSteps.expectTeams(gameConfig, [], 'The owner disband removes the team while the update waits for C');
        await TestTeamUpdateMultiServerAnswers.expectActions(gameConfig, team.teamId, 'b', updateAndLeave, 'The disband leave reaches B, that failed the held update');
        await TeamSteps.releaseFakeServer(gameConfig, 'c');
        await team.owner.page.waitForTimeout(TeamSteps.SETTLE_MS);
        await TestTeamUpdateMultiServerAnswers.expectActions(gameConfig, team.teamId, 'c', updateAndLeave, 'C got the update and the disband leave');
        expect(
            (await TeamSteps.fetchFakeServersState(gameConfig, team.teamId)).team,
            'The late answer of C does not bring the removed team back'
        ).toBe(false);
        await TeamSteps.expectTeams(gameConfig, [], 'No team is left on the server');
    }

    static async runOverlappingUpdatesTest(context)
    {
        let team = await TestTeamUpdateMultiServerAnswers.formTeamWithFakeServers(context);
        await TeamSteps.expectNewerAnswerKept(context.gameConfig, team.owner, team.ownerLife, team.teamId);
    }

    static async runOlderFailureAfterNewerAnswerTest(context)
    {
        let gameConfig = context.gameConfig;
        let team = await TestTeamUpdateMultiServerAnswers.formTeamWithFakeServers(context);
        let newerName = await TeamSteps.holdTwoUpdates(gameConfig, team.owner, team.ownerLife, team.teamId);
        await TeamSteps.releaseFakeServer(gameConfig, 'c', 'newest');
        await TeamSteps.expectRemoteName(gameConfig, team.teamId, newerName, 'The answer of the second update gives the newer member data');
        await TeamSteps.releaseFakeServer(gameConfig, 'c', 'oldest', true);
        await team.owner.page.waitForTimeout(TeamSteps.SETTLE_MS);
        let {team: fakeTeam, remoteNames} = await TeamSteps.fetchFakeServersState(gameConfig, team.teamId);
        expect(
            [fakeTeam, remoteNames[TeamSteps.FAKE_MEMBERS[1].playerId]],
            'The late failure of the first update neither makes C unanswered nor drops the member the second answer gave'
        ).toEqual([
            {unansweredServersUrls: [], remotePlayersIds: TeamSteps.FAKE_MEMBERS.map(fakeMember => fakeMember.playerId)},
            newerName
        ]);
    }

    static async runInOrderAnswersTest(context)
    {
        let gameConfig = context.gameConfig;
        let team = await TestTeamUpdateMultiServerAnswers.formTeamWithFakeServers(context);
        let newerName = await TeamSteps.holdTwoUpdates(gameConfig, team.owner, team.ownerLife, team.teamId);
        await TeamSteps.releaseFakeServer(gameConfig, 'c', 'oldest');
        await expect.poll(
            async () => (await TeamSteps.fetchFakeServersState(gameConfig, team.teamId)).outdatedUpdateIds[team.cUrl] || 0,
            {message: 'The answer of the first update of C is applied first', timeout: TimeConstants.SERVER_RESPONSE}
        ).toBeGreaterThan(0);
        await TeamSteps.releaseFakeServer(gameConfig, 'c', 'newest');
        await TeamSteps.expectRemoteName(gameConfig, team.teamId, newerName, 'The answer of the second update, arriving last, gives the newer data');
    }

    static async runReformedTeamTest(context)
    {
        let gameConfig = context.gameConfig;
        let team = await TestTeamUpdateMultiServerAnswers.holdUpdateOfC(context);
        await RoomMessagesRecorder.sendMessage(team.owner.page, {act: TeamsConst.ACTIONS.TEAM_LEAVE});
        await TeamSteps.expectTeams(gameConfig, [], 'The owner disbands the team while the update waits for C');
        await TeamSteps.formTeam(gameConfig, team.owner, [team.member]);
        await TestTeamUpdateMultiServerAnswers.expectRemoteMembersAfterLateAnswer(
            context,
            team,
            [],
            'The team formed again by the same owner does not get the members of the late answer of the old team update'
        );
        await TeamSteps.expectTeams(
            gameConfig,
            [[team.teamId, TeamSteps.sortedIds([team.owner, team.member])]],
            'The team formed again keeps only its two local players'
        );
    }

    static async runQueuedUpdateOfDisbandedTeamTest(context)
    {
        let gameConfig = context.gameConfig;
        let changed = await GameplayE2eStateApi.changeFeatureProperty(
            gameConfig,
            context.e2eGroup,
            TestTeamUpdateMultiServerAnswers.TEAMS_SYNC_PATH,
            'updateIntervalMs',
            TestTeamUpdateMultiServerAnswers.HELD_UPDATE_INTERVAL_MS
        );
        expect(changed.error, 'The teams sync interval is held for the group').toBeUndefined();
        let team = await TestTeamUpdateMultiServerAnswers.formTeamWithFakeServers(context);
        await TeamSteps.lowerTownLife(gameConfig, team.owner, team.ownerLife - 1);
        await RoomMessagesRecorder.sendMessage(team.owner.page, {act: TeamsConst.ACTIONS.TEAM_LEAVE});
        await TeamSteps.expectTeams(gameConfig, [], 'The owner disbands the team before its queued update is sent');
        await team.owner.page.waitForTimeout(TestTeamUpdateMultiServerAnswers.HELD_UPDATE_INTERVAL_MS + TeamSteps.SETTLE_MS);
        let {servers} = await TeamSteps.fetchFakeServersState(gameConfig, team.teamId);
        expect(
            [servers.b.requests.map(request => request.action), servers.c.requests.map(request => request.action)],
            'The queued update of the disbanded team is never sent, B and C only get the leave'
        ).toEqual([[TeamsConst.SYNC.LEAVE], [TeamsConst.SYNC.LEAVE]]);
    }

    static async runFailedServerAnswersAgainTest(context)
    {
        let gameConfig = context.gameConfig;
        let team = await TestTeamUpdateMultiServerAnswers.formTeamWithFakeServers(context);
        let [bMember, cMember] = TeamSteps.FAKE_MEMBERS;
        await TeamSteps.setFakeServerMode(gameConfig, 'b', 'fail');
        await TeamSteps.lowerTownLife(gameConfig, team.owner, team.ownerLife - 1);
        await expect.poll(async () => (await TeamSteps.fetchFakeServersState(gameConfig, team.teamId)).team, {
            message: 'B that failed the update is an unanswered team server and its member is dropped, C keeps its member',
            timeout: TimeConstants.SERVER_RESPONSE
        }).toEqual({unansweredServersUrls: [team.bUrl], remotePlayersIds: [cMember.playerId]});
        await TeamSteps.setFakeServerMode(gameConfig, 'b', 'answer');
        await TeamSteps.lowerTownLife(gameConfig, team.owner, team.ownerLife - 2);
        await expect.poll(async () => (await TeamSteps.fetchFakeServersState(gameConfig, team.teamId)).team, {
            message: 'The next update answered by B takes it out of the unanswered servers and brings its member back',
            timeout: TimeConstants.SERVER_RESPONSE
        }).toEqual({unansweredServersUrls: [], remotePlayersIds: [bMember.playerId, cMember.playerId]});
    }

    static async runRemoveWhileUpdateWaitsTest(context)
    {
        let gameConfig = context.gameConfig;
        let team = await TestTeamUpdateMultiServerAnswers.holdUpdateAfterFailedServer(context);
        let updateAndLeave = [TeamsConst.SYNC.UPDATE, TeamsConst.SYNC.LEAVE];
        await RoomMessagesRecorder.sendMessage(
            team.owner.page,
            {act: TeamsConst.ACTIONS.TEAM_REMOVE, remove: TeamSteps.FAKE_MEMBERS[1].playerId}
        );
        await TestTeamUpdateMultiServerAnswers.expectActions(gameConfig, team.teamId, 'b', updateAndLeave, 'The removed member leave reaches B, that failed the held update');
        await TestTeamUpdateMultiServerAnswers.expectActions(gameConfig, team.teamId, 'c', updateAndLeave, 'The leave of its removed member reaches C while its update is held');
        await TeamSteps.expectTeams(
            gameConfig,
            [[team.teamId, TeamSteps.sortedIds([team.owner, team.member])]],
            'The team keeps its two local players without the removed member'
        );
        await TestTeamUpdateMultiServerAnswers.expectRemoteMembersAfterLateAnswer(
            context,
            team,
            [],
            'The late update answer of C does not bring back the member the owner removed'
        );
    }

    static async runReceivedLeaveWhileUpdateWaitsTest(context)
    {
        let gameConfig = context.gameConfig;
        let team = await TestTeamUpdateMultiServerAnswers.holdUpdateOfC(context);
        let bMemberIds = [TeamSteps.FAKE_MEMBERS[0].playerId];
        await TeamSteps.sendAsFakeServer(gameConfig, 'c', TeamsConst.SYNC.LEAVE, team.teamId);
        await expect.poll(
            async () => (await TeamSteps.fetchFakeServersState(gameConfig, team.teamId)).team.remotePlayersIds,
            {message: 'The leave C sends removes its member from the team', timeout: TimeConstants.SERVER_RESPONSE}
        ).toEqual(bMemberIds);
        await TestTeamUpdateMultiServerAnswers.expectRemoteMembersAfterLateAnswer(
            context,
            team,
            bMemberIds,
            'The late update answer of C does not bring back the member C reported as gone'
        );
    }

    static async runMemberMovedWhileUpdateWaitsTest(context)
    {
        let gameConfig = context.gameConfig;
        let team = await TestTeamUpdateMultiServerAnswers.holdUpdateOfC(context);
        let remoteIds = [team.member.playerId, ...TeamSteps.FAKE_MEMBERS.map(fakeMember => fakeMember.playerId)].sort(
            (idA, idB) => idA - idB
        );
        await TeamSteps.moveToServer(gameConfig, {key: 'c'}, team.teamId, team.member);
        await expect.poll(
            async () => (await TeamSteps.fetchFakeServersState(gameConfig, team.teamId)).team.remotePlayersIds,
            {message: 'The member that moved to C is a remote member on C', timeout: TimeConstants.SERVER_RESPONSE}
        ).toEqual(remoteIds);
        await TestTeamUpdateMultiServerAnswers.expectRemoteMembersAfterLateAnswer(
            context,
            team,
            remoteIds,
            'The late update answer of C, given before the move, does not drop the member that moved to C'
        );
    }

    static async runReceivedUpdateWhileUpdateWaitsTest(context)
    {
        let gameConfig = context.gameConfig;
        let team = await TestTeamUpdateMultiServerAnswers.holdUpdateOfC(context);
        let newerName = TeamSteps.FAKE_MEMBERS[1].playerName+' Newer';
        await TeamSteps.renameFakeServerMember(gameConfig, 'c', newerName);
        await TeamSteps.sendAsFakeServer(gameConfig, 'c', TeamsConst.SYNC.UPDATE, team.teamId);
        await TeamSteps.expectRemoteName(gameConfig, team.teamId, newerName, 'The update C sends gives the newer member data');
        await TeamSteps.releaseFakeServer(gameConfig, 'c');
        await team.owner.page.waitForTimeout(TeamSteps.SETTLE_MS);
        expect(
            (await TeamSteps.fetchFakeServersState(gameConfig, team.teamId)).remoteNames[TeamSteps.FAKE_MEMBERS[1].playerId],
            'The late update answer of C does not replace the newer member data C sent in its own update'
        ).toBe(newerName);
    }

    static run()
    {
        test.describe('Team Update Multi Server Answers', () => {
            test('a disband while the update waits for one server reaches the server that already failed it', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestTeamUpdateMultiServerAnswers.runDisbandWhileUpdateWaitsTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('the late answer of an older update never replaces the newer member data of a later update', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestTeamUpdateMultiServerAnswers.runOverlappingUpdatesTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('the late failure of an older update never drops the member a later answer gave', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestTeamUpdateMultiServerAnswers.runOlderFailureAfterNewerAnswerTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('two update answers arriving in order end with the newer member data', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestTeamUpdateMultiServerAnswers.runInOrderAnswersTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a team formed again by the same owner never gets the late answer of the old team update', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestTeamUpdateMultiServerAnswers.runReformedTeamTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('the queued update of a team disbanded before its interval ends is never sent', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestTeamUpdateMultiServerAnswers.runQueuedUpdateOfDisbandedTeamTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a server that failed an update leaves the unanswered servers once it answers the next one', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestTeamUpdateMultiServerAnswers.runFailedServerAnswersAgainTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a member removed while the update waits for its server stays out after that server answers', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestTeamUpdateMultiServerAnswers.runRemoveWhileUpdateWaitsTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a member its server reports as gone while the update waits stays out after that server answers', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestTeamUpdateMultiServerAnswers.runReceivedLeaveWhileUpdateWaitsTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a member moved to a server while the update waits for it stays after that server answers', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestTeamUpdateMultiServerAnswers.runMemberMovedWhileUpdateWaitsTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('the newer member data a server sends while the update waits is kept after that server answers', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestTeamUpdateMultiServerAnswers.runReceivedUpdateWhileUpdateWaitsTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
        });
    }

}

TestTeamUpdateMultiServerAnswers.run();
