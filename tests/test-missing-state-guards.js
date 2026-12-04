/**
 *
 * Reldens - Test Missing State Guards
 *
 * Tests the defensive branches of the sessions and the teams and clans sync, each reached by an internal state that no
 * real flow builds end to end: the sessions check with no session here loads nothing, a session whose active entry or
 * user is missing ends nothing, a disconnect of an active player without user is refused, a room without
 * disconnectBySessionId is skipped; a team move, leave or received leave of a team this server does not hold answers
 * false (the player current team cleared), a team update whose sends throw answers false; a clan join whose new member
 * row does not load still joins, a clan member row delete that fails keeps that member (so a disband with a member left
 * stays a clan), an unknown clan sync action is refused; and the local team player of a newer schema is never removed
 * by the older one.
 *
 */

const { BaseTest } = require('./base-test');
const { UserDisconnectionBuilder } = require('./fixtures/user-disconnection-builder');
const { ClanFixturesBuilder } = require('./fixtures/clan-fixtures-builder');
const { ClanServersBuilder } = require('./fixtures/clan-servers-builder');
const { ActivePlayers } = require('../lib/game/server/memory/active-players');
const { TeamLeave } = require('../lib/teams/server/message-actions/team-leave');
const { ClanJoin } = require('../lib/teams/server/message-actions/clan-join');
const { ClanLeave } = require('../lib/teams/server/message-actions/clan-leave');
const { TeamsConst } = require('../lib/teams/constants');
const { GameConst } = require('../lib/game/constants');

class TestMissingStateGuards extends BaseTest
{

    constructor(config)
    {
        super(config);
        this.serversUrls = {self: 'http://self:8080', b: 'http://server-b:8080', c: 'http://server-c:8080'};
    }

    createSessionsCheck(activePlayers, loadedFilters)
    {
        let userDisconnection = UserDisconnectionBuilder.createForServer({username: 'victim'}, [], {town: 'http://server-a:8080'});
        userDisconnection.disconnectUsersOnServerChange = true;
        userDisconnection.activePlayers = activePlayers;
        userDisconnection.usersManager = {usersRepository: {load: async (filters) => {
            loadedFilters.push(filters);
            return [{id: 7, login_count: 4}];
        }}};
        return userDisconnection;
    }

    async testTheSessionsCheckWithMissingSessionStateEndsNothing()
    {
        await this.test('the sessions check with no session loads nothing and a session with no active entry or user ends nothing', async () => {
            let emptyLoads = [];
            let emptyCheck = this.createSessionsCheck(new ActivePlayers(), emptyLoads);
            let missingLoads = [];
            let missingCheck = this.createSessionsCheck({
                playersSessionsByUserId: {7: {s1: 'room-1', s2: 'room-2'}},
                fetchByRoomAndSessionId: (sessionId) => 's2' === sessionId ? {sessionId} : null
            }, missingLoads);
            let disconnectedUsers = [];
            missingCheck.disconnectUserFromEveryRoom = async (userModel) => disconnectedUsers.push(userModel.username);
            this.assert.deepStrictEqual(
                [await emptyCheck.closeStaleSessions(), emptyLoads, await missingCheck.closeStaleSessions(), missingLoads.length, disconnectedUsers],
                [[], [], [], 1, []]
            );
        });
    }

    async testADisconnectWithMissingRoomOrUserStateIsHandled()
    {
        await this.test('a disconnect of an active player without user is refused and a room without disconnectBySessionId is skipped', async () => {
            let userDisconnection = UserDisconnectionBuilder.createForServer({username: 'victim'}, []);
            userDisconnection.activePlayers = {fetchByUserNameInAnyRoom: () => ({sessionId: 's1'})};
            let refusedAnswer = await userDisconnection.receiveAction(GameConst.DISCONNECTION.DISCONNECT, 'victim');
            delete userDisconnection.disconnectUserFromEveryRoom;
            userDisconnection.roomsManager = {createdInstances: {
                'room-1': {roomName: 'town', roomId: 'room-1', activePlayerByUserName: () => ({sessionId: 's1', client: {}})}
            }};
            this.assert.deepStrictEqual(
                [refusedAnswer, await userDisconnection.disconnectUserFromEveryRoom({username: 'victim'})],
                [{isSuccess: false, wasLogged: false}, true]
            );
        });
    }

    async testATeamThisServerDoesNotHoldAnswersFalse()
    {
        await this.test('a team move, leave or received leave of a team this server does not hold answers false and a throwing update answers false', async () => {
            let team = ClanFixturesBuilder.createTeamOnThreeServers(this.serversUrls, []);
            let serversSync = team.serversSync;
            let leavingSchema = {player_id: '3', currentTeam: 99};
            let results = [
                await serversSync.moveMemberToServer({player_id: '3', currentTeam: 99}, this.serversUrls.b),
                await serversSync.receiveAction(TeamsConst.SYNC.LEAVE, '99', {playerId: '3'}),
                await TeamLeave.execute({}, leavingSchema, {teams: {}}, false),
                leavingSchema.currentTeam
            ];
            serversSync.sendToServers = async () => Promise.reject(new Error('Fetch.'));
            results.push(await serversSync.sendUpdate(team, 1));
            this.assert.deepStrictEqual(results, [false, {isSuccess: false}, false, false, false]);
        });
    }

    async testAClanJoinWhoseMemberRowDoesNotLoadStillJoins()
    {
        await this.test('a clan join whose new member row does not load still joins the player and lists no member for it', async () => {
            let joiningSchema = ClanFixturesBuilder.createOwnerSchema('5', 'Joining');
            joiningSchema.privateData = {};
            let clan = ClanFixturesBuilder.createSyncedClan({
                id: 20,
                owner: {player_id: '1', playerName: 'ImRoot'},
                pendingInvites: {5: true}
            });
            let dataServer = ClanFixturesBuilder.createClanJoinDataServer([]);
            let getEntity = dataServer.getEntity;
            dataServer.getEntity = (entityKey) => Object.assign(getEntity(entityKey), {loadOneWithRelations: async () => null});
            let teamsPlugin = ClanFixturesBuilder.createTeamsPlugin({clans: {20: clan}, events: {emit: async () => true}, dataServer});
            await ClanJoin.execute({send: () => true}, {id: 20}, {}, joiningSchema, teamsPlugin);
            this.assert.deepStrictEqual(
                [joiningSchema.privateData.clan, Object.keys(clan.players), clan.members['5'], clan.mapForClient().members],
                [20, ['5'], null, {}]
            );
        });
    }

    createFailingDeletesRecorder(entityKey, deletedRows)
    {
        let deletionsRecorder = ClanFixturesBuilder.createDeletionsRecorder(entityKey, deletedRows);
        let recordDelete = deletionsRecorder.delete;
        deletionsRecorder.delete = async (filters) => 2 === filters.player_id ? Promise.reject(new Error('Storage.')) : recordDelete(filters);
        return deletionsRecorder;
    }

    async testAFailedClanMemberRowDeleteKeepsThatMember()
    {
        await this.test('a clan member row delete that fails in a disband keeps that member, its membership and the clan, the others leave with their memberships ended', async () => {
            let deletedRows = [];
            let sentSyncs = [];
            let teamsPlugin = ClanFixturesBuilder.createTeamsPlugin({
                events: {emit: async () => true},
                dataServer: {getEntity: (entityKey) => this.createFailingDeletesRecorder(entityKey, deletedRows)}
            });
            let clan = ClanFixturesBuilder.createSyncedClan({
                id: 10,
                owner: {player_id: '1', playerName: 'ImRoot'},
                members: {1: {id: 601, player_id: 1}, 2: {id: 602, player_id: 2}, 3: {id: 603, player_id: 3}}
            }, sentSyncs);
            teamsPlugin.clans[10] = clan;
            let disbandResult = await ClanLeave.execute(ClanFixturesBuilder.createOwnerSchema(), teamsPlugin, '1');
            this.assert.deepStrictEqual(
                [
                    disbandResult,
                    Object.keys(clan.members),
                    Object.keys(teamsPlugin.clans),
                    deletedRows,
                    sentSyncs,
                    Object.keys(clan.serversSync.removedMembershipIds)
                ],
                [
                    false,
                    ['2'],
                    ['10'],
                    [{entityKey: 'clanMembers', filters: {player_id: 1, clan_id: 10}}, {entityKey: 'clanMembers', filters: {player_id: 3, clan_id: 10}}],
                    [[TeamsConst.SYNC.MEMBERS, '10', {isDisbanded: false}]],
                    ['601', '603']
                ]
            );
        });
    }

    async testAnUnknownClanActionAndAnOlderTeamSchemaChangeNothing()
    {
        await this.test('an unknown clan sync action is refused and an older schema never removes the newer local team player', async () => {
            let clanSync = new ClanServersBuilder().createServer('http://server-1:8080').clanCrossServerStateSync;
            let serversSync = ClanFixturesBuilder.createTeamOnThreeServers(this.serversUrls, []).serversSync;
            let newerSchema = {player_id: '5'};
            serversSync.localPlayers['5'] = {playerSchema: newerSchema, client: {}};
            let results = [
                await clanSync.receiveAction('unknown', '10', {}),
                serversSync.removeLocalPlayer({player_id: '5'}),
                serversSync.localPlayers['5'].playerSchema === newerSchema,
                serversSync.removeLocalPlayer(newerSchema),
                serversSync.localPlayers
            ];
            this.assert.deepStrictEqual(results, [{isSuccess: false}, false, true, true, {}]);
        });
    }

}

module.exports.TestMissingStateGuards = TestMissingStateGuards;
