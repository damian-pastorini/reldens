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
 * #539, a leave is ignored only when its login count is lower than the one known here); and by the membership they end
 * (ISSUE #549): a leave or a disband with a membership that is not the current one of that member or of the owner is
 * ignored, one with the current membership is applied, and a leave or a disband ignored for its older login keeps the
 * current membership it carries live (never ended), every kept member membership checked not ended; and a leave of the
 * owner ID is a disband (ISSUE #564): with the current membership of the owner it removes the team, with an older
 * login or another membership of the owner it is ignored like a disband.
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
    static ENDED_MEMBERSHIP_ID = 'e2eEndedMembershipOfAnotherJoin';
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
        },
        {
            title: 'a received leave of a member playing here with an older login and its current membership is ignored and keeps that membership',
            fetchLeave: (owner, member, counts, memberships) => ({
                playerId: String(member.playerId),
                loginCount: counts[member.playerId] - 1,
                membershipId: memberships[member.playerId]
            }),
            fetchKeptIds: (owner, member, fakeIds) => [owner.playerId, member.playerId, ...fakeIds]
        },
        {
            title: 'a received leave of a member playing here with a membership that is not its current one is ignored',
            fetchLeave: (owner, member, counts) => ({
                playerId: String(member.playerId),
                loginCount: counts[member.playerId],
                membershipId: TestCrossServerTeamReceivedLeaves.ENDED_MEMBERSHIP_ID
            }),
            fetchKeptIds: (owner, member, fakeIds) => [owner.playerId, member.playerId, ...fakeIds]
        },
        {
            title: 'a received leave with the current membership of the member playing here removes it',
            fetchLeave: (owner, member, counts, memberships) => ({
                playerId: String(member.playerId),
                loginCount: counts[member.playerId],
                membershipId: memberships[member.playerId]
            }),
            fetchKeptIds: (owner, member, fakeIds) => [owner.playerId, ...fakeIds]
        },
        {
            title: 'a received disband with an older login and the current membership of the owner is ignored and keeps that membership',
            fetchLeave: (owner, member, counts, memberships) => ({
                playerId: '',
                loginCount: counts[owner.playerId] - 1,
                membershipId: memberships[owner.playerId]
            }),
            fetchKeptIds: (owner, member, fakeIds) => [owner.playerId, member.playerId, ...fakeIds]
        },
        {
            title: 'a received disband with a membership that is not the current one of the owner playing here is ignored',
            fetchLeave: (owner, member, counts) => ({
                playerId: '',
                loginCount: counts[owner.playerId],
                membershipId: TestCrossServerTeamReceivedLeaves.ENDED_MEMBERSHIP_ID
            }),
            fetchKeptIds: (owner, member, fakeIds) => [owner.playerId, member.playerId, ...fakeIds]
        },
        {
            title: 'a received disband with the current membership of the owner playing here removes the team',
            fetchLeave: (owner, member, counts, memberships) => ({
                playerId: '',
                loginCount: counts[owner.playerId],
                membershipId: memberships[owner.playerId]
            }),
            fetchKeptIds: () => false
        },
        {
            title: 'a received leave of the owner ID with an older login and the current membership of the owner is ignored and keeps that membership',
            fetchLeave: (owner, member, counts, memberships) => ({
                playerId: String(owner.playerId),
                loginCount: counts[owner.playerId] - 1,
                membershipId: memberships[owner.playerId]
            }),
            fetchKeptIds: (owner, member, fakeIds) => [owner.playerId, member.playerId, ...fakeIds]
        },
        {
            title: 'a received leave of the owner ID with a membership that is not the current one of the owner is ignored',
            fetchLeave: (owner, member, counts) => ({
                playerId: String(owner.playerId),
                loginCount: counts[owner.playerId],
                membershipId: TestCrossServerTeamReceivedLeaves.ENDED_MEMBERSHIP_ID
            }),
            fetchKeptIds: (owner, member, fakeIds) => [owner.playerId, member.playerId, ...fakeIds]
        },
        {
            title: 'a received leave of the owner ID with the current membership of the owner playing here disbands the team',
            fetchLeave: (owner, member, counts, memberships) => ({
                playerId: String(owner.playerId),
                loginCount: counts[owner.playerId],
                membershipId: memberships[owner.playerId]
            }),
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
        let memberships = (await TeamSteps.fetchFakeServersState(context.gameConfig, owner.playerId, 'teams')).membershipIds;
        let leave = receivedLeave.fetchLeave(owner, member, loginCounts, memberships);
        await TeamSteps.sendAsFakeServer(context.gameConfig, 'c', TeamsConst.SYNC.LEAVE, owner.playerId, leave);
        let keptIds = receivedLeave.fetchKeptIds(owner, member, TeamSteps.FAKE_MEMBERS.map(fakeMember => fakeMember.playerId));
        let expectedTeams = keptIds ? [[owner.playerId, [...keptIds].sort((idA, idB) => idA - idB)]] : [];
        await TeamSteps.expectTeams(context.gameConfig, expectedTeams, receivedLeave.title);
        await TestCrossServerTeamReceivedLeaves.expectLiveMemberships(context.gameConfig, [owner, member], keptIds, memberships, leave);
    }

    static async expectLiveMemberships(gameConfig, players, keptIds, memberships, leave)
    {
        if(!keptIds){
            return;
        }
        let owner = players[0];
        let endedIds = (await TeamSteps.fetchFakeServersState(gameConfig, owner.playerId, 'teams')).endedMembershipIds;
        for(let player of players.filter(player => keptIds.includes(player.playerId))){
            expect(endedIds, 'The membership of the kept '+player.playerName+' is not ended').not.toContain(memberships[player.playerId]);
        }
        if(TestCrossServerTeamReceivedLeaves.ENDED_MEMBERSHIP_ID === leave.membershipId){
            expect(endedIds, 'The membership the ignored leave names, not the current one, is kept as ended').toContain(leave.membershipId);
        }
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
