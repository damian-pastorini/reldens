/**
 *
 * Reldens - Test Cross Server Team Received Leaves
 *
 * Tests the team leaves received from another server by their login count (exclusive group, the owner and the member
 * playing the town on server-1, the TeamsProbe fake servers B and C with one remote member each in their team, the
 * stored login counts of both users seeded so server-1 knows a raised count over 1): a received leave of a member
 * playing on server-1 is ignored with an older login count of that member and applied with the login count known on
 * server-1, a newer one, none or one that is not a number, and a received disband is ignored with an older login count
 * of the owner playing on server-1 and removes the team with its known or a newer login count (ISSUES #515, #517 and
 * #539, a leave is ignored only when its login count is lower than the one known here).
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { TeamSteps } = require('./helpers/team-steps');
const { E2eSeedAndRestoreApi } = require('./helpers/e2e-seed-and-restore-api');
const { TeamsConst } = require('../../lib/teams/constants');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestCrossServerTeamReceivedLeaves
{

    static SEEDED_LOGIN_COUNT = 5;
    static RECEIVED_LEAVES = [
        {
            title: 'a received leave of a member playing here with an older login of that member is ignored',
            fetchLeave: (owner, member, counts) => ({playerId: String(member.playerId), loginCount: counts[member.playerId] - 1}),
            fetchKeptIds: (owner, member, fakeIds) => [owner.playerId, member.playerId, ...fakeIds]
        },
        {
            title: 'a received leave of a member playing here with the login count known here removes it',
            fetchLeave: (owner, member, counts) => ({playerId: String(member.playerId), loginCount: counts[member.playerId]}),
            fetchKeptIds: (owner, member, fakeIds) => [owner.playerId, ...fakeIds]
        },
        {
            title: 'a received leave of a member playing here with a newer login of that member removes it',
            fetchLeave: (owner, member, counts) => ({playerId: String(member.playerId), loginCount: counts[member.playerId] + 1}),
            fetchKeptIds: (owner, member, fakeIds) => [owner.playerId, ...fakeIds]
        },
        {
            title: 'a received leave of a member playing here with no login count removes it',
            fetchLeave: (owner, member) => ({playerId: String(member.playerId)}),
            fetchKeptIds: (owner, member, fakeIds) => [owner.playerId, ...fakeIds]
        },
        {
            title: 'a received leave of a member playing here with a login count that is not a number removes it',
            fetchLeave: (owner, member) => ({playerId: String(member.playerId), loginCount: 'e2e-not-a-count'}),
            fetchKeptIds: (owner, member, fakeIds) => [owner.playerId, ...fakeIds]
        },
        {
            title: 'a received disband with an older login of the owner playing here is ignored',
            fetchLeave: (owner, member, counts) => ({playerId: '', loginCount: counts[owner.playerId] - 1}),
            fetchKeptIds: (owner, member, fakeIds) => [owner.playerId, member.playerId, ...fakeIds]
        },
        {
            title: 'a received disband with the owner login count known here removes the team',
            fetchLeave: (owner, member, counts) => ({playerId: '', loginCount: counts[owner.playerId]}),
            fetchKeptIds: () => false
        },
        {
            title: 'a received disband with a newer login of the owner playing here removes the team',
            fetchLeave: (owner, member, counts) => ({playerId: '', loginCount: counts[owner.playerId] + 1}),
            fetchKeptIds: () => false
        }
    ];

    static async runReceivedLeaveTest(context, receivedLeave)
    {
        for(let userSuffix of TeamSteps.USER_SUFFIXES.slice(0, 2)){
            await E2eSeedAndRestoreApi.updateWithPreserve(
                context.gameConfig,
                context.e2eGroup,
                'users',
                {username: context.gameConfig['e2eUsername'+userSuffix]},
                {login_count: TestCrossServerTeamReceivedLeaves.SEEDED_LOGIN_COUNT}
            );
        }
        let [owner, member] = await TeamSteps.enterPlayers(context, 2);
        await TeamSteps.formTeam(context.gameConfig, owner, [member]);
        await TeamSteps.setupFakeServers(context, 'teams', owner.playerId);
        let loginCounts = (await TeamSteps.fetchState(context.gameConfig)).teams[owner.playerId].loginCounts;
        expect(
            [loginCounts[owner.playerId], loginCounts[member.playerId]],
            'Server-1 knows the raised login count of each member, over the seeded one'
        ).toEqual([TestCrossServerTeamReceivedLeaves.SEEDED_LOGIN_COUNT + 1, TestCrossServerTeamReceivedLeaves.SEEDED_LOGIN_COUNT + 1]);
        await TeamSteps.sendAsFakeServer(
            context.gameConfig,
            'c',
            TeamsConst.SYNC.LEAVE,
            owner.playerId,
            receivedLeave.fetchLeave(owner, member, loginCounts)
        );
        let keptIds = receivedLeave.fetchKeptIds(owner, member, TeamSteps.FAKE_MEMBERS.map(fakeMember => fakeMember.playerId));
        let expectedTeams = keptIds ? [[owner.playerId, keptIds.sort((idA, idB) => idA - idB)]] : [];
        await TeamSteps.expectTeams(context.gameConfig, expectedTeams, receivedLeave.title);
    }

    static run()
    {
        test.describe('Cross Server Team Received Leaves', () => {
            for(let receivedLeave of TestCrossServerTeamReceivedLeaves.RECEIVED_LEAVES){
                test(receivedLeave.title, async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                    await TestCrossServerTeamReceivedLeaves.runReceivedLeaveTest({page, secondPage, gameConfig, e2eGroup, longRun}, receivedLeave);
                });
            }
        });
    }

}

TestCrossServerTeamReceivedLeaves.run();
