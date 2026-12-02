/**
 *
 * Reldens - Teams Probe
 *
 * Server side e2e endpoints for the teams specs: the live teams of the teams plugin (each team by its owner id with its
 * owner and members player ids and the login count this server knows for each member), the session id of the owner client a team sends its owner messages to, the team
 * record a scene change leaves for a player seeded for a logged out group player (the state a disconnection during a
 * scene change leaves, so its next login joins that team again; the players reset deletes it), the pending invites (by the inviting player id, the invited players ids) and the
 * loaded clans (each clan by its id with its owner, members, connected players and pending invites players ids). Its
 * fake servers play other game servers on the teams or the clans sync route, so a live team or clan has remote members
 * on several other servers at once: every fake server is a path of this server (its address joins the other servers of
 * that sync for the spec group, restored by the group reset) with one remote member put in the group; it records every signed
 * request it gets (the action, the team id and the membership id its payload names) and answers the way its mode says: "answer" (success with its member,
 * every member entry it sends carrying the membership id the fake server got at its setup, like a real server does),
 * "fail" (an error status, like a server that does not answer) or "hold" (an update answer waits until the release, the
 * leaves are answered at once, so a spec acts while the update waits for it) or "hold-all" (every request waits until
 * the release, so a spec acts while a leave waits for it too); the servers request timeout is raised for
 * the spec group, so only the release ends a held answer); every answer carries the member data of
 * the moment it was asked, the member name of a fake server can change, the held answers are released all at once, only
 * the oldest or only the newest one, as answers or as failures; a fake server also sends its own signed update, member
 * leave (its member with its membership by default, or the given player id, login count and membership of the removed
 * player or of the owner on a disband) or clan members change to this server, also as an unknown sender (an address that is not one of the other
 * servers, with another member id) or with a raw payload, answering the sync answer it got, and a local team player is moved to a fake server or to the given server
 * address (the team move a room change to that server starts, its arrival sent there while the player client stays
 * here, so that server holds the pending arrival until the player walks there); a method of the teams or clans sync of this server (or of one of its parts, like the team arrivals) answers false or is delayed for the next calls
 * (a refused arrival, restored by the group reset); a new setup releases the answers still held, and their state is read
 * with the unanswered servers, remote members, remote members names, outdated update ids, the membership id of every
 * member (local and remote) and the membership ids ended on this server (kept by the sync of the group kind) of the
 * group (a team or a clan by the given kind, else by the kind of the last fake servers setup).
 *
 */

const { LiveObjectsOverrides } = require('./live-objects-overrides');
const { TeamArrivalTimerProbe } = require('./team-arrival-timer-probe');
const { TeamMemberSession } = require('../../../lib/teams/server/team-member-session');
const { TeamsConst } = require('../../../lib/teams/constants');
const { GameConst } = require('../../../lib/game/constants');
const { Logger, sc } = require('@reldens/utils');

class TeamsProbe
{

    static FAKE_SERVER_PATH = '/api/e2e/teams/fake-server/';
    static FAKE_SERVER_MODES = ['answer', 'fail', 'hold', 'hold-all'];
    static HELD_ANSWER_TIMEOUT_MS = 60000;
    static UNKNOWN_SENDER_SUFFIX = '-unknown';
    static UNKNOWN_SENDER_PLAYER_ID = 900099;
    static MEMBERSHIP_ID_LENGTH = 24;
    static FAKE_GROUP_KINDS = {
        teams: {groupsKey: 'teams', syncKey: 'teamCrossServerStateSync', routePath: TeamsConst.SYNC.TEAMS_ROUTE},
        clans: {groupsKey: 'clans', syncKey: 'clanCrossServerStateSync', routePath: TeamsConst.SYNC.CLANS_ROUTE}
    };
    static fakeServers = {};
    static fakeGroupKind = TeamsProbe.FAKE_GROUP_KINDS.teams;

    static fetchGroup(serverManager, groupId, groupKind = TeamsProbe.fakeGroupKind)
    {
        return sc.getByPath(
            serverManager.featuresManager.featuresList,
            ['teams', 'package', groupKind.groupsKey, groupId],
            false
        );
    }

    static pickHeldAnswers(fakeServer, pick)
    {
        return 'newest' === pick
            ? fakeServer.heldResponses.splice(-1, 1)
            : fakeServer.heldResponses.splice(0, 'oldest' === pick ? 1 : fakeServer.heldResponses.length);
    }

    static releaseHeldAnswers(heldAnswers, isFailure)
    {
        for(let heldAnswer of heldAnswers){
            if(isFailure){
                heldAnswer.response.status(500).json({isSuccess: false});
                continue;
            }
            heldAnswer.response.json(heldAnswer.answer);
        }
        return heldAnswers.length;
    }

    static mapUnknownSender(fakeServer)
    {
        return {
            serverUrl: fakeServer.serverUrl+TeamsProbe.UNKNOWN_SENDER_SUFFIX,
            member: Object.assign({}, fakeServer.member, {player_id: TeamsProbe.UNKNOWN_SENDER_PLAYER_ID})
        };
    }

    static fetchFakeServerPayload(fakeServer, action, leave)
    {
        let memberId = fakeServer.member.player_id;
        let players = {[memberId]: {serverUrl: fakeServer.serverUrl, membershipId: fakeServer.membershipId}};
        players[memberId].data = {...fakeServer.member};
        return sc.get({
            [TeamsConst.SYNC.UPDATE]: {serverUrl: fakeServer.serverUrl, players},
            [TeamsConst.SYNC.ARRIVE]: {arrivingPlayerId: String(memberId), players},
            [TeamsConst.SYNC.LEAVE]: Object.assign(
                {playerId: String(memberId), membershipId: sc.hasOwn(leave, 'playerId') ? '' : fakeServer.membershipId},
                leave
            ),
            [TeamsConst.SYNC.MEMBERS]: {isDisbanded: false}
        }, action, {});
    }

    static async sendAsFakeServer(serverManager, fakeServer, action, groupId, leave, rawPayload)
    {
        return {
            sent: true,
            answer: sc.get(
                await sc.getByPath(serverManager.featuresManager.featuresList, ['teams', 'package', TeamsProbe.fakeGroupKind.syncKey])
                    .sendRequest(
                        serverManager.serverToServerMessengerProps.serverSelfAddress,
                        action,
                        groupId,
                        false !== rawPayload ? rawPayload : TeamsProbe.fetchFakeServerPayload(fakeServer, action, leave)
                    ),
                'response',
                false
            )
        };
    }

    static setupFakeServers(serverManager, groupKey, kind, groupId, fakeServers)
    {
        for(let key of Object.keys(TeamsProbe.fakeServers)){
            TeamsProbe.releaseHeldAnswers(TeamsProbe.fakeServers[key].heldResponses.splice(0), false);
        }
        TeamsProbe.fakeServers = {};
        TeamsProbe.fakeGroupKind = sc.get(TeamsProbe.FAKE_GROUP_KINDS, kind, TeamsProbe.FAKE_GROUP_KINDS.teams);
        let group = TeamsProbe.fetchGroup(serverManager, groupId);
        if(!group){
            return {error: 'Group '+kind+' '+groupId+' not found.'};
        }
        let sync = sc.getByPath(serverManager.featuresManager.featuresList, ['teams', 'package', TeamsProbe.fakeGroupKind.syncKey]);
        let serversUrls = [];
        for(let fakeServer of fakeServers){
            let serverUrl = serverManager.serverToServerMessengerProps.serverSelfAddress+TeamsProbe.FAKE_SERVER_PATH+fakeServer.key;
            let member = {name: String(fakeServer.playerName), player_id: Number(fakeServer.playerId), sessionId: '', sharedProperties: {}};
            let membershipId = sc.randomChars(TeamsProbe.MEMBERSHIP_ID_LENGTH);
            TeamsProbe.fakeServers[fakeServer.key] = {serverUrl, member, membershipId, mode: 'answer', requests: [], heldResponses: []};
            group.remotePlayers[member.player_id] = {serverUrl, membershipId, data: {...member}};
            serversUrls.push(serverUrl);
        }
        LiveObjectsOverrides.changeProperty(groupKey, sync, 'otherServersUrls', [...sync.otherServersUrls, ...serversUrls], false);
        LiveObjectsOverrides.changeProperty(
            groupKey,
            GameConst.SERVERS_SYNC,
            'REQUEST_TIMEOUT_MS',
            TeamsProbe.HELD_ANSWER_TIMEOUT_MS,
            false
        );
        return {serversUrls};
    }

    static answerAsFakeServer(request, response)
    {
        let fakeServer = sc.get(TeamsProbe.fakeServers, String(request.params.key), false);
        if(!fakeServer){
            return response.status(404).json({isSuccess: false});
        }
        let action = String(sc.get(request.body, 'action', ''));
        let payload = sc.toJson(String(sc.get(request.body, 'payload', '')), {});
        let targetId = String(sc.get(request.body, 'targetId', ''));
        fakeServer.requests.push({action, targetId, membershipId: String(sc.get(payload, 'membershipId', '')), playerId: String(sc.get(payload, 'playerId', ''))});
        if('fail' === fakeServer.mode){
            return response.status(500).json({isSuccess: false});
        }
        let answer = {isSuccess: true, players: TeamsProbe.fetchFakeServerPayload(fakeServer, TeamsConst.SYNC.UPDATE, {}).players};
        if(('hold' === fakeServer.mode && TeamsConst.SYNC.UPDATE === action) || 'hold-all' === fakeServer.mode){
            fakeServer.heldResponses.push({response, answer});
            return false;
        }
        return response.json(answer);
    }

    static fetchFakeServersState(serverManager, groupId, kind)
    {
        let team = TeamsProbe.fetchGroup(serverManager, groupId, sc.get(TeamsProbe.FAKE_GROUP_KINDS, kind, TeamsProbe.fakeGroupKind));
        let state = {servers: {}, team: false, remoteNames: {}, outdatedUpdateIds: {}, membershipIds: {}, endedMembershipIds: []};
        for(let key of Object.keys(TeamsProbe.fakeServers)){
            let fakeServer = TeamsProbe.fakeServers[key];
            state.servers[key] = {serverUrl: fakeServer.serverUrl, requests: [...fakeServer.requests], held: fakeServer.heldResponses.length};
        }
        if(!team){
            return state;
        }
        state.outdatedUpdateIds = {...team.outdatedUpdateIds};
        state.endedMembershipIds = Object.keys(sc.get(team.serversSync, 'removedMembershipIds', {}));
        state.team = {unansweredServersUrls: [...team.unansweredServersUrls], remotePlayersIds: []};
        Object.assign(state.membershipIds, sc.get(team, 'membershipIds', {}));
        for(let playerId of Object.keys(team.remotePlayers)){
            state.team.remotePlayersIds.push(Number(playerId));
            state.remoteNames[playerId] = team.remotePlayers[playerId].data.name;
            state.membershipIds[playerId] = String(sc.get(team.remotePlayers[playerId], 'membershipId', ''));
        }
        return state;
    }

    static registerFakeServersEndpoints(serverManager)
    {
        let app = serverManager.app;
        for(let kind of Object.keys(TeamsProbe.FAKE_GROUP_KINDS)){
            app.post(TeamsProbe.FAKE_SERVER_PATH+':key'+TeamsProbe.FAKE_GROUP_KINDS[kind].routePath, (request, response) => {
                TeamsProbe.answerAsFakeServer(request, response);
            });
        }
        app.post('/api/e2e/teams/fake-servers', (request, response) => {
            response.json(TeamsProbe.setupFakeServers(
                serverManager,
                sc.get(request.body, 'group', ''),
                String(sc.get(request.body, 'kind', 'teams')),
                String(sc.get(request.body, 'groupId', sc.get(request.body, 'teamId', ''))),
                sc.get(request.body, 'servers', [])
            ));
        });
        app.post('/api/e2e/teams/fake-servers/mode', (request, response) => {
            let fakeServer = sc.get(TeamsProbe.fakeServers, String(sc.get(request.body, 'key', '')), false);
            let mode = String(sc.get(request.body, 'mode', ''));
            if(!fakeServer || -1 === TeamsProbe.FAKE_SERVER_MODES.indexOf(mode)){
                return response.json({error: 'Fake server or mode not found.'});
            }
            fakeServer.mode = mode;
            return response.json({mode});
        });
        app.post('/api/e2e/teams/fake-servers/release', (request, response) => {
            let fakeServer = sc.get(TeamsProbe.fakeServers, String(sc.get(request.body, 'key', '')), false);
            if(!fakeServer){
                return response.json({error: 'Fake server not found.'});
            }
            return response.json({
                released: TeamsProbe.releaseHeldAnswers(
                    TeamsProbe.pickHeldAnswers(fakeServer, String(sc.get(request.body, 'pick', 'all'))),
                    true === sc.get(request.body, 'isFailure', false)
                )
            });
        });
        app.post('/api/e2e/teams/fake-servers/send', async (request, response) => {
            let fakeServer = sc.get(TeamsProbe.fakeServers, String(sc.get(request.body, 'key', '')), false);
            if(!fakeServer){
                return response.json({error: 'Fake server not found.'});
            }
            return response.json(await TeamsProbe.sendAsFakeServer(
                serverManager,
                true === sc.get(request.body, 'isUnknownSender', false) ? TeamsProbe.mapUnknownSender(fakeServer) : fakeServer,
                String(sc.get(request.body, 'action', '')),
                String(sc.get(request.body, 'groupId', '')),
                sc.get(request.body, 'leave', {}),
                sc.get(request.body, 'rawPayload', false)
            ));
        });
        app.post('/api/e2e/teams/move-member', async (request, response) => {
            let fakeServer = sc.get(TeamsProbe.fakeServers, String(sc.get(request.body, 'key', '')), {});
            let serverUrl = String(sc.get(request.body, 'serverUrl', sc.get(fakeServer, 'serverUrl', '')));
            let team = TeamsProbe.fetchGroup(serverManager, String(sc.get(request.body, 'groupId', '')), TeamsProbe.FAKE_GROUP_KINDS.teams);
            let playerSchema = sc.get(team ? team.players : {}, String(sc.get(request.body, 'playerId', '')), false);
            if('' === serverUrl || !playerSchema){
                return response.json({error: 'Server or team player not found.'});
            }
            return response.json({moved: await team.serversSync.moveMemberToServer(playerSchema, serverUrl)});
        });
        app.post('/api/e2e/teams/sync-method-failure', (request, response) => {
            let syncKey = sc.get(TeamsProbe.FAKE_GROUP_KINDS, String(sc.get(request.body, 'kind', 'teams')), TeamsProbe.FAKE_GROUP_KINDS.teams).syncKey;
            response.json(LiveObjectsOverrides.overrideMethod(
                sc.get(request.body, 'group', ''),
                sc.getByPath(serverManager.featuresManager.featuresList, ['teams', 'package', syncKey, ...sc.get(request.body, 'targetKeys', [])]),
                String(sc.get(request.body, 'methodKey', '')),
                {callsKey: syncKey, failuresCount: Number(sc.get(request.body, 'failuresCount', 1)), delayMs: Number(sc.get(request.body, 'delayMs', 0)),
                    passesCount: Number(sc.get(request.body, 'passesCount', 0)), rejects: true === sc.get(request.body, 'rejects', false)}
            ));
        });
        app.post('/api/e2e/teams/fake-servers/member-name', (request, response) => {
            let fakeServer = sc.get(TeamsProbe.fakeServers, String(sc.get(request.body, 'key', '')), false);
            if(!fakeServer){
                return response.json({error: 'Fake server not found.'});
            }
            fakeServer.member.name = String(sc.get(request.body, 'name', fakeServer.member.name));
            return response.json({name: fakeServer.member.name});
        });
        app.get('/api/e2e/teams/fake-servers/state', (request, response) => {
            let query = request.query;
            response.json(TeamsProbe.fetchFakeServersState(serverManager, String(sc.get(query, 'teamId', '')), String(sc.get(query, 'kind', ''))));
        });
    }

    static fetchTeamsState(serverManager)
    {
        let teamsPlugin = sc.get(sc.get(serverManager.featuresManager.featuresList, 'teams', {}), 'package', false);
        if(!teamsPlugin){
            return {error: 'Teams plugin not found.'};
        }
        let teams = {};
        for(let ownerId of Object.keys(teamsPlugin.teams)){
            let team = teamsPlugin.teams[ownerId];
            let playersIds = Object.keys(Object.assign({}, team.players, team.remotePlayers));
            let loginCounts = {};
            for(let playerId of playersIds){
                loginCounts[playerId] = TeamMemberSession.fetchSession(team, playerId).loginCount;
            }
            teams[ownerId] = {
                ownerId: Number(team.owner.player_id),
                playersIds: playersIds.map(Number).sort((idA, idB) => idA - idB),
                loginCounts
            };
        }
        let pendingInvites = {};
        for(let inviterId of Object.keys(teamsPlugin.teamPendingInvites)){
            pendingInvites[inviterId] = Object.keys(teamsPlugin.teamPendingInvites[inviterId]).filter(
                invitedId => true === teamsPlugin.teamPendingInvites[inviterId][invitedId]
            ).map(Number);
        }
        let clans = {};
        for(let clanId of Object.keys(teamsPlugin.clans || {})){
            let clan = teamsPlugin.clans[clanId];
            clans[clanId] = {
                ownerId: Number(clan.owner?.player_id || 0),
                membersIds: Object.keys(clan.members || {}).map(Number).sort((idA, idB) => idA - idB),
                connectedIds: Object.keys(clan.players || {}).map(Number).sort((idA, idB) => idA - idB),
                pendingInvites: Object.keys(clan.pendingInvites || {}).filter(
                    invitedId => true === clan.pendingInvites[invitedId]
                ).map(Number)
            };
        }
        return {teams, pendingInvites, clans};
    }

    static registerEndpoints(serverManager)
    {
        serverManager.app.get('/api/e2e/teams/state', (request, response) => {
            response.json(TeamsProbe.fetchTeamsState(serverManager));
        });
        serverManager.app.post('/api/e2e/teams/changing-room-record', (request, response) => {
            let teamsPlugin = sc.get(sc.get(serverManager.featuresManager.featuresList, 'teams', {}), 'package', {});
            let playerId = Number(sc.get(request.body, 'playerId', 0));
            teamsPlugin.teamChangingRoomPlayers[playerId] = {
                teamId: Number(sc.get(request.body, 'teamId', 0)),
                leavingPlayerSessionId: ''
            };
            response.json({record: teamsPlugin.teamChangingRoomPlayers[playerId]});
        });
        serverManager.app.get('/api/e2e/teams/owner-session', (request, response) => {
            let teams = sc.get(sc.get(serverManager.featuresManager.featuresList, 'teams', {}), 'package', {}).teams;
            let team = sc.get(teams || {}, sc.get(request.query, 'ownerId', ''), false);
            response.json({ownerSessionId: team ? String(sc.get(team.ownerClient, 'sessionId', '')) : ''});
        });
        TeamsProbe.registerFakeServersEndpoints(serverManager);
        TeamArrivalTimerProbe.registerEndpoints(serverManager);
        Logger.info('[teams-probe] Teams endpoints registered.');
    }

}

module.exports.TeamsProbe = TeamsProbe;
