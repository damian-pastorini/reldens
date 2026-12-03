/**
 *
 * Reldens - Team Arrival Timer Probe
 *
 * Server side e2e endpoints that drive the TeamsConst.SYNC.ARRIVAL_TIMEOUT_MS timer of a team arrival without waiting
 * for it: the pending arrival record of a player (and its team copy) is captured, like the timer receiveArrival starts
 * keeps them, and firing it later runs the timer callback (teamCrossServerStateSync.arrivals.dropUnclaimedArrival) with that
 * captured record, also after a newer arrival of the same player replaced it; a fired capture is consumed. The expiry
 * of an ended membership kept by the teams or the clans sync is moved to the past the same way, so the next ended
 * membership drops it without waiting for TeamsConst.SYNC.ENDED_MEMBERSHIP_LIFETIME_MS.
 *
 */

const { sc } = require('@reldens/utils');

class TeamArrivalTimerProbe
{

    static capturedArrivals = {};

    static capture(teamsPlugin, playerId)
    {
        let arrival = sc.get(teamsPlugin ? teamsPlugin.teamChangingRoomPlayers : {}, playerId, false);
        let team = arrival ? sc.get(teamsPlugin.teams, arrival.teamId, false) : false;
        if(!team){
            return {error: 'Pending arrival or its team copy not found for player '+playerId+'.'};
        }
        TeamArrivalTimerProbe.capturedArrivals[playerId] = {arrival, team};
        return {captured: true, teamId: String(arrival.teamId)};
    }

    static async fire(teamsPlugin, playerId)
    {
        let captured = sc.get(TeamArrivalTimerProbe.capturedArrivals, playerId, false);
        if(!captured || !teamsPlugin){
            return {error: 'No captured arrival for player '+playerId+'.'};
        }
        delete TeamArrivalTimerProbe.capturedArrivals[playerId];
        return {
            fired: true,
            dropped: await teamsPlugin.teamCrossServerStateSync.arrivals.dropUnclaimedArrival(playerId, captured.team, captured.arrival)
        };
    }

    static expireEndedMembership(teamsPlugin, kind, membershipId)
    {
        let sync = sc.get(teamsPlugin || {}, 'clans' === kind ? 'clanCrossServerStateSync' : 'teamCrossServerStateSync', false);
        if(!sync || !sc.hasOwn(sync.removedMembershipIds, membershipId)){
            return {error: 'Ended membership '+membershipId+' not kept by the '+kind+' sync.'};
        }
        sync.removedMembershipIds[membershipId] = 0;
        return {expired: true};
    }

    static registerEndpoints(serverManager)
    {
        let fetchTeamsPlugin = () => sc.getByPath(serverManager.featuresManager.featuresList, ['teams', 'package'], false);
        serverManager.app.post('/api/e2e/teams/ended-membership/expire', (request, response) => {
            let body = request.body;
            response.json(TeamArrivalTimerProbe.expireEndedMembership(
                fetchTeamsPlugin(),
                String(sc.get(body, 'kind', 'teams')),
                String(sc.get(body, 'membershipId', ''))
            ));
        });
        serverManager.app.post('/api/e2e/teams/arrival-timer/capture', (request, response) => {
            response.json(TeamArrivalTimerProbe.capture(fetchTeamsPlugin(), String(sc.get(request.body, 'playerId', ''))));
        });
        serverManager.app.post('/api/e2e/teams/arrival-timer/fire', async (request, response) => {
            response.json(await TeamArrivalTimerProbe.fire(fetchTeamsPlugin(), String(sc.get(request.body, 'playerId', ''))));
        });
    }

}

module.exports.TeamArrivalTimerProbe = TeamArrivalTimerProbe;
