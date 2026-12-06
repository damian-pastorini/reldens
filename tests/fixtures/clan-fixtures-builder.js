/**
 *
 * Reldens - ClanFixturesBuilder
 *
 * Builds the teams and clans of the teams tests. A synced team or clan gets the real cross server state sync of this
 * server with no other servers, whose sends are recorded as [action, target id, payload] instead of sent; a team on
 * three servers has its owner here and a member on each of the two other servers, with the real sync of this server. A
 * team join plugin has no teams, the given pending invites and a synced team sync for the TeamJoin tests.
 *
 */

const { Clan } = require('../../lib/teams/server/clan');
const { Team } = require('../../lib/teams/server/team');
const { ClanFactory } = require('../../lib/teams/server/clan-factory');
const { ClanCrossServerStateSync } = require('../../lib/teams/server/clan-cross-server-state-sync');
const { TeamCrossServerStateSync } = require('../../lib/teams/server/team-cross-server-state-sync');
const { TeamsPlugin } = require('../../lib/teams/server/plugin');
const { TeamsConst } = require('../../lib/teams/constants');
const { ChatConst } = require('../../lib/chat/constants');
const { ServerMessengerPropsBuilder } = require('./server-messenger-props-builder');
const { sc } = require('@reldens/utils');

class ClanFixturesBuilder
{

    static createLevelModel()
    {
        return {
            id: 1,
            key: 1,
            label: '1',
            related_clan_levels_modifiers: [
                {id: 1, level_id: 1, key: 'clan_atk', property_key: 'stats/atk', operation: 1, value: '10'}
            ]
        };
    }

    static createClanModel()
    {
        return {
            id: 10,
            owner_id: 1,
            name: 'Test Clan',
            points: 0,
            related_players: {id: 1, name: 'ImRoot'},
            related_clan_members: [{player_id: 1}, {player_id: 2}],
            related_clan_levels: this.createLevelModel()
        };
    }

    static createClan()
    {
        return this.createSyncedClan({
            id: 10,
            owner: {player_id: '1', playerName: 'ImRoot'},
            members: {1: {player_id: 1}, 2: {player_id: 2}},
            modifiers: ClanFactory.mapModifiersFromLevelModel(this.createLevelModel())
        });
    }

    static createPlayerSchema(playerId = '1', atk = 100)
    {
        return {player_id: playerId, stats: {atk}, statsBase: {atk: 100}, privateData: {clan: 10}};
    }

    static createOwnerSchema(playerId = '1', playerName = 'ImRoot')
    {
        let ownerSchema = this.createPlayerSchema(playerId);
        ownerSchema.playerName = playerName;
        ownerSchema.state = {room_id: 1};
        ownerSchema.persistData = async () => true;
        ownerSchema.getPrivate = (key) => ownerSchema.privateData[key];
        ownerSchema.setPrivate = (key, value) => {
            ownerSchema.privateData[key] = value;
        };
        return ownerSchema;
    }

    static createChatRecordingClient(chatLines)
    {
        let client = {send: false};
        client.send = (type, message) => {
            if(sc.hasOwn(message, ChatConst.MESSAGE.KEY)){
                chatLines.push(message[ChatConst.MESSAGE.KEY]);
            }
        };
        return client;
    }

    static createDeletionsRecorder(entityKey, deletedRows)
    {
        return {
            delete: async (filters) => deletedRows.push({entityKey, filters}),
            deleteById: async (id) => deletedRows.push({entityKey, id})
        };
    }

    /**
     * @param {Object} SyncClass
     * @param {string} routePath
     * @param {Array<Array<string>>} sentSyncs
     * @returns {Object}
     */
    static createServersSync(SyncClass, routePath, sentSyncs)
    {
        let serversSync = new SyncClass(Object.assign(
            ServerMessengerPropsBuilder.create('http://self:8080', {}, 'test-secret', routePath),
            {teamsPlugin: {teams: {}, clans: {}, teamChangingRoomPlayers: {}}, sharedProperties: {}}
        ));
        serversSync.sendToServers = async (serversUrls, action, targetId, payload) => {
            sentSyncs.push([action, String(targetId), payload]);
        };
        return serversSync;
    }

    /**
     * @param {Object} teamPendingInvites
     * @returns {Object}
     */
    static createTeamJoinPlugin(teamPendingInvites)
    {
        return {
            teams: {},
            teamPendingInvites,
            events: {emit: async () => true},
            teamsSharedProperties: {},
            teamCrossServerStateSync: this.createServersSync(TeamCrossServerStateSync, TeamsConst.SYNC.TEAMS_ROUTE, [])
        };
    }

    /**
     * @param {Object<string, string>} serversUrls
     * @param {Array<Array<string>>} ownerMessages
     * @returns {Team}
     */
    static createTeamOnThreeServers(serversUrls, ownerMessages)
    {
        let teams = {};
        let serversSync = new TeamCrossServerStateSync(Object.assign(
            ServerMessengerPropsBuilder.create(
                serversUrls.self,
                {town: serversUrls.self, house: serversUrls.b, forest: serversUrls.c},
                'test-secret',
                TeamsConst.SYNC.TEAMS_ROUTE
            ),
            {teamsPlugin: {teams, teamChangingRoomPlayers: {}, events: {emit: async () => true}}, sharedProperties: {}}
        ));
        teams[1] = new Team({
            owner: {player_id: 1, playerName: 'player1', sessionId: 's1', loginCount: 5},
            ownerClient: {send: (type, message) => ownerMessages.push(Object.keys(message.players))},
            remotePlayers: {
                2: {serverUrl: serversUrls.b, loginCount: 5, data: {name: 'player2', player_id: 2, sessionId: 's2'}},
                3: {serverUrl: serversUrls.c, loginCount: 5, data: {name: 'player3', player_id: 3, sessionId: 's3'}}
            },
            sharedProperties: {},
            serversSync
        });
        return teams[1];
    }

    /**
     * @param {Object<string, string>} serversUrls
     * @param {Array<Array<*>>} sentRequests
     * @returns {Team}
     */
    static createTeamWithMemberships(serversUrls, sentRequests)
    {
        let team = this.createTeamOnThreeServers(serversUrls, []);
        team.owner.currentTeam = 1;
        team.membershipIds[1] = 'm1';
        team.remotePlayers[2].membershipId = 'm2';
        team.remotePlayers[3].membershipId = 'm3';
        team.serversSync.sendRequest = async (serverUrl, action, targetId, payload) => {
            sentRequests.push([serverUrl, action, targetId, payload]);
            return {response: {isSuccess: true, players: {}}, isServerDown: false};
        };
        return team;
    }

    /**
     * @param {string} serverUrl
     * @param {number} playerId
     * @param {string} membershipId
     * @returns {Object}
     */
    static createMemberEntry(serverUrl, playerId, membershipId)
    {
        return {
            serverUrl,
            loginCount: 5,
            membershipId,
            data: {name: 'player'+playerId, player_id: playerId, sessionId: 's'+playerId}
        };
    }

    /**
     * @param {Object} clanProps
     * @param {Array<Array<string>>} [sentSyncs]
     * @returns {Clan}
     */
    static createSyncedClan(clanProps, sentSyncs = [])
    {
        return new Clan(Object.assign(
            {serversSync: this.createServersSync(ClanCrossServerStateSync, TeamsConst.SYNC.CLANS_ROUTE, sentSyncs)},
            clanProps
        ));
    }

    /**
     * @param {Object} teamProps
     * @param {Array<Array<string>>} [sentSyncs]
     * @returns {Team}
     */
    static createSyncedTeam(teamProps, sentSyncs = [])
    {
        return new Team(Object.assign(
            {serversSync: this.createServersSync(TeamCrossServerStateSync, TeamsConst.SYNC.TEAMS_ROUTE, sentSyncs)},
            teamProps
        ));
    }

    static createTeamsPlugin(teamsPluginData)
    {
        let teamsPlugin = Object.create(TeamsPlugin.prototype);
        Object.assign(teamsPlugin, {teams: {}, clans: {}}, teamsPluginData);
        return teamsPlugin;
    }

    static createClanJoinDataServer(recordedCalls)
    {
        return {
            getEntity: (entityKey) => Object.assign(this.createDeletionsRecorder(entityKey, recordedCalls), {
                create: async (row) => recordedCalls.push({entityKey, created: row}),
                loadOneWithRelations: async (filters) => Object.assign({related_players: {name: 'ImRoot'}}, filters),
                loadOneByWithRelations: async () => false
            })
        };
    }

}

module.exports.ClanFixturesBuilder = ClanFixturesBuilder;
