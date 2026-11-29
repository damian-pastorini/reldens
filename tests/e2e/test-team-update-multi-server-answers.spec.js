/**
 *
 * Reldens - Test Team Update Multi Server Answers
 *
 * Tests a team update sent to several other servers whose answers are applied one by one (exclusive group, the teams
 * sync servers change for the group; TeamsProbe fake servers B and C on the teams sync route, each with one remote
 * member put in the team of two players logged in the town): with B failing and the update answer of C held, B is a
 * team server while the update waits for C, so the owner disband sent in that window reaches B and C (ISSUE #504
 * follow up) and the answer C gives once released after the disband changes nothing (the team stays removed), and the
 * owner removing the member of C in that window sends that leave to B and C too; two updates in flight at once (both
 * answers of C held, its member renamed between them) keep the newer member data of the second answer when the first
 * answer arrives after it; and a B that failed an update leaves
 * the unanswered servers with its member back in the team once it answers the next update, while C kept its member.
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

    static SETTLE_MS = 1500;

    static async formTeamWithFakeServers(context)
    {
        let gameConfig = context.gameConfig;
        let [owner, member] = await TeamSteps.enterPlayers(context, 2);
        await TeamSteps.formTeam(gameConfig, owner, [member]);
        let [bUrl] = await TeamSteps.setupFakeServers(context, 'teams', owner.playerId);
        return {
            owner,
            member,
            ownerLife: (await GameplayE2eStateApi.fetchPlayer(gameConfig, Login.TOWN_ROOM_NAME, owner.playerName)).life,
            bUrl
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
            let {servers, team: fakeTeam} = await TeamSteps.fetchFakeServersState(gameConfig, team.owner.playerId);
            return [servers.c.held, fakeTeam.unansweredServersUrls];
        }, {
            message: 'B failed the update and is a team server while the update waits for the held answer of C',
            timeout: TimeConstants.SERVER_RESPONSE
        }).toEqual([1, [team.bUrl]]);
        return team;
    }

    static async expectUpdateAndLeave(gameConfig, teamId, key, message)
    {
        await expect.poll(
            async () => (await TeamSteps.fetchFakeServersState(gameConfig, teamId)).servers[key].requests.map(
                request => request.action
            ),
            {message, timeout: TimeConstants.SERVER_RESPONSE}
        ).toEqual([TeamsConst.SYNC.UPDATE, TeamsConst.SYNC.LEAVE]);
    }

    static async runDisbandWhileUpdateWaitsTest(context)
    {
        let gameConfig = context.gameConfig;
        let team = await TestTeamUpdateMultiServerAnswers.holdUpdateAfterFailedServer(context);
        let teamId = team.owner.playerId;
        await RoomMessagesRecorder.sendMessage(team.owner.page, {act: TeamsConst.ACTIONS.TEAM_LEAVE});
        await TeamSteps.expectTeams(gameConfig, [], 'The owner disband removes the team while the update waits for C');
        await TestTeamUpdateMultiServerAnswers.expectUpdateAndLeave(gameConfig, teamId, 'b', 'The disband leave reaches B, that failed the held update');
        await TeamSteps.releaseFakeServer(gameConfig, 'c');
        await team.owner.page.waitForTimeout(TestTeamUpdateMultiServerAnswers.SETTLE_MS);
        await TestTeamUpdateMultiServerAnswers.expectUpdateAndLeave(gameConfig, teamId, 'c', 'C got the update and the disband leave');
        expect(
            (await TeamSteps.fetchFakeServersState(gameConfig, teamId)).team,
            'The late answer of C does not bring the removed team back'
        ).toBe(false);
        await TeamSteps.expectTeams(gameConfig, [], 'No team is left on the server');
    }

    static async runRemoveWhileUpdateWaitsTest(context)
    {
        let gameConfig = context.gameConfig;
        let team = await TestTeamUpdateMultiServerAnswers.holdUpdateAfterFailedServer(context);
        let teamId = team.owner.playerId;
        let cMember = TeamSteps.FAKE_MEMBERS[1];
        await RoomMessagesRecorder.sendMessage(team.owner.page, {act: TeamsConst.ACTIONS.TEAM_REMOVE, remove: cMember.playerId});
        await TestTeamUpdateMultiServerAnswers.expectUpdateAndLeave(gameConfig, teamId, 'b', 'The removed member leave reaches B, that failed the held update');
        await TestTeamUpdateMultiServerAnswers.expectUpdateAndLeave(gameConfig, teamId, 'c', 'The leave of its removed member reaches C while its update is held');
        await TeamSteps.expectTeams(
            gameConfig,
            [[teamId, TeamSteps.sortedIds([team.owner, team.member])]],
            'The team keeps its two local players without the removed member'
        );
        await TeamSteps.releaseFakeServer(gameConfig, 'c');
    }

    static async runOverlappingUpdatesTest(context)
    {
        let gameConfig = context.gameConfig;
        let team = await TestTeamUpdateMultiServerAnswers.formTeamWithFakeServers(context);
        let teamId = team.owner.playerId;
        let cMember = TeamSteps.FAKE_MEMBERS[1];
        let newerName = cMember.playerName+' Newer';
        await TeamSteps.setFakeServerMode(gameConfig, 'c', 'hold');
        await TeamSteps.lowerTownLife(gameConfig, team.owner, team.ownerLife - 1);
        await TeamSteps.expectHeldAnswers(gameConfig, teamId, 'c', 1, 'The first update waits for the held answer of C');
        await TeamSteps.renameFakeServerMember(gameConfig, 'c', newerName);
        await TeamSteps.lowerTownLife(gameConfig, team.owner, team.ownerLife - 2);
        await TeamSteps.expectHeldAnswers(gameConfig, teamId, 'c', 2, 'The second update is sent while the first one waits for C');
        await TeamSteps.releaseFakeServer(gameConfig, 'c', true);
        await expect.poll(
            async () => (await TeamSteps.fetchFakeServersState(gameConfig, teamId)).remoteNames[cMember.playerId],
            {message: 'The answer of the second update gives the newer member data of C', timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(newerName);
        await TeamSteps.releaseFakeServer(gameConfig, 'c');
        await team.owner.page.waitForTimeout(TestTeamUpdateMultiServerAnswers.SETTLE_MS);
        expect(
            (await TeamSteps.fetchFakeServersState(gameConfig, teamId)).remoteNames[cMember.playerId],
            'The late answer of the first update does not replace the newer member data the second update got from C'
        ).toBe(newerName);
    }

    static async runFailedServerAnswersAgainTest(context)
    {
        let gameConfig = context.gameConfig;
        let team = await TestTeamUpdateMultiServerAnswers.formTeamWithFakeServers(context);
        let [bMember, cMember] = TeamSteps.FAKE_MEMBERS;
        await TeamSteps.setFakeServerMode(gameConfig, 'b', 'fail');
        await TeamSteps.lowerTownLife(gameConfig, team.owner, team.ownerLife - 1);
        await expect.poll(async () => (await TeamSteps.fetchFakeServersState(gameConfig, team.owner.playerId)).team, {
            message: 'B that failed the update is an unanswered team server and its member is dropped, C keeps its member',
            timeout: TimeConstants.SERVER_RESPONSE
        }).toEqual({unansweredServersUrls: [team.bUrl], remotePlayersIds: [cMember.playerId]});
        await TeamSteps.setFakeServerMode(gameConfig, 'b', 'answer');
        await TeamSteps.lowerTownLife(gameConfig, team.owner, team.ownerLife - 2);
        await expect.poll(async () => {
            let {unansweredServersUrls, remotePlayersIds} = (await TeamSteps.fetchFakeServersState(
                gameConfig,
                team.owner.playerId
            )).team;
            return [unansweredServersUrls, [...remotePlayersIds].sort((idA, idB) => idA - idB)];
        }, {
            message: 'The next update answered by B takes it out of the unanswered servers and brings its member back',
            timeout: TimeConstants.SERVER_RESPONSE
        }).toEqual([[], [bMember.playerId, cMember.playerId]]);
    }

    static run()
    {
        test.describe('Team Update Multi Server Answers', () => {
            test('a disband while the update waits for one server reaches the server that already failed it', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestTeamUpdateMultiServerAnswers.runDisbandWhileUpdateWaitsTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a member removed while the update waits for its server reaches the server that already failed it', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestTeamUpdateMultiServerAnswers.runRemoveWhileUpdateWaitsTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('the late answer of an older update never replaces the newer member data of a later update', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestTeamUpdateMultiServerAnswers.runOverlappingUpdatesTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('a server that failed an update leaves the unanswered servers once it answers the next one', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestTeamUpdateMultiServerAnswers.runFailedServerAnswersAgainTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
        });
    }

}

TestTeamUpdateMultiServerAnswers.run();
