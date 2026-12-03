/**
 *
 * Reldens - Team Sync Requests Recorder
 *
 * Server side e2e endpoints that record every request the teams sync of this server sends from the record call on (the
 * destination server address, the action and the team id, the request still sent), restored by the spec group reset,
 * so a spec proves which servers get the team arrivals, updates and leaves of this server (never this server itself,
 * ISSUE #565); the record call answers the address this server knows as its own.
 *
 */

const { LiveObjectsOverrides } = require('./live-objects-overrides');
const { sc } = require('@reldens/utils');

class TeamSyncRequestsRecorder
{

    static sentRequests = [];

    static record(teamsSync, groupKey)
    {
        if(!teamsSync){
            return {error: 'Teams sync not found.'};
        }
        TeamSyncRequestsRecorder.sentRequests = [];
        let sendRequest = teamsSync.sendRequest;
        LiveObjectsOverrides.changeProperty(groupKey, teamsSync, 'sendRequest', async (serverUrl, action, targetId, payload) => {
            TeamSyncRequestsRecorder.sentRequests.push({serverUrl, action, targetId: String(targetId)});
            return await sendRequest.call(teamsSync, serverUrl, action, targetId, payload);
        }, false);
        return {serverSelfAddress: teamsSync.serverSelfAddress};
    }

    static registerEndpoints(serverManager)
    {
        let fetchTeamsSync = () => sc.getByPath(serverManager.featuresManager.featuresList, ['teams', 'package', 'teamCrossServerStateSync'], false);
        serverManager.app.post('/api/e2e/teams/sent-requests/record', (request, response) => {
            response.json(TeamSyncRequestsRecorder.record(fetchTeamsSync(), sc.get(request.body, 'group', '')));
        });
        serverManager.app.get('/api/e2e/teams/sent-requests', (request, response) => {
            response.json({sentRequests: [...TeamSyncRequestsRecorder.sentRequests]});
        });
    }

}

module.exports.TeamSyncRequestsRecorder = TeamSyncRequestsRecorder;
