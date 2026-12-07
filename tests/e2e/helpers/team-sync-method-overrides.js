/**
 *
 * Reldens - Team Sync Method Overrides
 *
 * Server side e2e endpoint that changes a method of the teams or clans sync of this server (or of one of its parts,
 * like the team arrivals) for its next calls (LiveObjectsOverrides.overrideMethod, restored by the spec group reset):
 * the calls after the given passed ones answer false or reject for the given failures count, every call can be delayed,
 * and the first calls can be held until the held calls release (before they run, so a spec acts while a received
 * arrival waits, or after they ran with only their result held, so a spec acts while a sent request waits on its answer).
 *
 */

const { LiveObjectsOverrides } = require('./live-objects-overrides');
const { sc } = require('@reldens/utils');

class TeamSyncMethodOverrides
{

    static SYNC_KEYS = {teams: 'teamCrossServerStateSync', clans: 'clanCrossServerStateSync'};

    static registerEndpoints(serverManager)
    {
        serverManager.app.post('/api/e2e/teams/sync-method-failure', (request, response) => {
            let body = request.body;
            let syncKey = sc.get(TeamSyncMethodOverrides.SYNC_KEYS, String(sc.get(body, 'kind', 'teams')), TeamSyncMethodOverrides.SYNC_KEYS.teams);
            response.json(LiveObjectsOverrides.overrideMethod(
                sc.get(body, 'group', ''),
                sc.getByPath(serverManager.featuresManager.featuresList, ['teams', 'package', syncKey, ...sc.get(body, 'targetKeys', [])]),
                String(sc.get(body, 'methodKey', '')),
                {
                    callsKey: syncKey,
                    failuresCount: Number(sc.get(body, 'failuresCount', 1)),
                    delayMs: Number(sc.get(body, 'delayMs', 0)),
                    passesCount: Number(sc.get(body, 'passesCount', 0)),
                    rejects: true === sc.get(body, 'rejects', false),
                    holdsCount: Number(sc.get(body, 'holdsCount', 0)),
                    holdsAfterCall: true === sc.get(body, 'holdsAfterCall', false)
                }
            ));
        });
    }

}

module.exports.TeamSyncMethodOverrides = TeamSyncMethodOverrides;
