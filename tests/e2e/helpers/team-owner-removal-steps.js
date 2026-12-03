/**
 *
 * Reldens - Team Owner Removal Steps
 *
 * The steps of the team owner removal specs (ISSUE #564 and ISSUE #565): a team formed by the first player with the
 * next ones, every member box checked open; the TeamsProbe fake servers B and C put in the team and their state; the
 * only request the fake server C gets after its setup being the disband of the owner (no player, the owner membership)
 * or the leave of a member (its player id and membership), also once the servers are quiet; a disbanded team (no team left on each given server and the team box of every given
 * player closed); the owner moved to server-2 by the TeamsProbe move-member (its client stays on server-1) with its
 * pending arrival record captured there; and the teams sync requests a server sends, recorded from a given moment
 * (TeamSyncRequestsRecorder) and checked against the expected ones.
 *
 */

const { expect } = require('@playwright/test');
const { CrossServerHouseAssignment } = require('./cross-server-house-assignment');
const { E2eServerInstances } = require('./e2e-server-instances');
const { TeamSteps } = require('./team-steps');
const { TeamSceneJoinGate } = require('./team-scene-join-gate');
const { SecurityApi } = require('./security-api');
const { TimeConstants } = require('./time-constants');
const { TeamsConst } = require('../../../lib/teams/constants');

class TeamOwnerRemovalSteps
{

    static async enterTeam(context, membersCount = 2)
    {
        let [owner, ...others] = await TeamSteps.enterPlayers(context, 3);
        let members = others.slice(0, membersCount);
        await TeamSteps.formTeam(context.gameConfig, owner, members);
        for(let member of members){
            await TeamSteps.expectMemberBox(member, owner);
        }
        return {owner, members, others};
    }

    static async setupFakeServers(context, owner)
    {
        await TeamSteps.setupFakeServers(context, 'teams', owner.playerId);
        return await TeamSteps.fetchFakeServersState(context.gameConfig, owner.playerId, 'teams');
    }

    static async expectOnlyDisbandSent(gameConfig, owner, fakeState, message, leaver = owner)
    {
        let requestsCount = fakeState.servers.c.requests.length;
        let fetchNewRequests = async () => (await TeamSteps.fetchFakeServersState(gameConfig, owner.playerId, 'teams'))
            .servers.c.requests.slice(requestsCount);
        let leavePlayerId = owner === leaver ? '' : String(leaver.playerId);
        let disband = [{
            action: TeamsConst.SYNC.LEAVE,
            targetId: String(owner.playerId),
            membershipId: fakeState.membershipIds[leaver.playerId],
            playerId: leavePlayerId
        }];
        await expect.poll(fetchNewRequests, {message, timeout: TimeConstants.SERVER_RESPONSE}).toEqual(disband);
        await owner.page.waitForTimeout(CrossServerHouseAssignment.QUIET_MS);
        expect(await fetchNewRequests(), message+', and nothing else after it').toEqual(disband);
    }

    static async expectDisbanded(serversConfigs, owner, players, message)
    {
        for(let serverConfig of serversConfigs){
            await TeamSteps.expectTeams(serverConfig, [], message+', no team is left on '+SecurityApi.baseUrl(serverConfig));
        }
        for(let player of players){
            await expect(player.page.locator('#box-'+TeamsConst.KEY+owner.playerId), message+', '+player.playerName+' gets its team box closed')
                .toHaveCount(0, {timeout: TimeConstants.SERVER_RESPONSE});
        }
    }

    static async moveOwnerToSecondServer(gameConfig, secondServerConfig, owner)
    {
        let secondServerUrl = E2eServerInstances.forServer(gameConfig, CrossServerHouseAssignment.SECOND_SERVER).serverBaseUrl;
        await TeamSteps.moveToServer(gameConfig, {serverUrl: secondServerUrl}, owner.playerId, owner);
        await TeamSceneJoinGate.captureRecord(secondServerConfig, owner, 'Server-2 holds the pending arrival of the owner');
    }

    static async recordSentRequests(serverConfig, e2eGroup)
    {
        let recording = await SecurityApi.request(serverConfig, 'POST', '/api/e2e/teams/sent-requests/record', {group: e2eGroup});
        expect(recording.serverSelfAddress, 'The teams sync requests the server sends are recorded: '+recording.error).toBeTruthy();
        return recording.serverSelfAddress;
    }

    static async expectSentRequests(serverConfig, page, expectedRequests, message)
    {
        let fetchSentRequests = async () => (await SecurityApi.request(serverConfig, 'GET', '/api/e2e/teams/sent-requests')).sentRequests;
        await expect.poll(fetchSentRequests, {message, timeout: TimeConstants.SERVER_RESPONSE}).toEqual(expectedRequests);
        await page.waitForTimeout(CrossServerHouseAssignment.QUIET_MS);
        expect(await fetchSentRequests(), message+', and nothing else after it').toEqual(expectedRequests);
    }

}

module.exports.TeamOwnerRemovalSteps = TeamOwnerRemovalSteps;
