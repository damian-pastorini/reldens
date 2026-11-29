/**
 *
 * Reldens - Test Team Scene Change
 *
 * Tests the team state a scene change relies on: the owner joining its team again (after a scene change) replaces the
 * owner player and client of the team while a member join keeps them; the changing room record rejoins the team once
 * and is consumed, so a member that left after its scene change is not added again, and the record of a deleted team
 * leaves the player with no team; the owner disband sends the disbanded line to a removed member through its team
 * client, also when that member plays in another scene than the owner; and a team with members on two other servers
 * keeps a server that did not answer its update as a team server from that failed answer on, while the update still
 * waits for the next server (so a leave or disband sent meanwhile reaches it), until that server answers again, and
 * the late answer of an older update that arrives after the answer of a newer update is skipped (ISSUE #506).
 *
 */

const { BaseTest } = require('./base-test');
const { ClanFixturesBuilder } = require('./fixtures/clan-fixtures-builder');
const { ChatMessageActions } = require('../lib/teams/server/message-actions/chat-message-actions');
const { CreatePlayerTeamHandler } = require('../lib/teams/server/event-handlers/create-player-team-handler');
const { TeamsConst } = require('../lib/teams/constants');
const { ChatConst } = require('../lib/chat/constants');
const { Team } = require('../lib/teams/server/team');
const { TeamCrossServerStateSync } = require('../lib/teams/server/team-cross-server-state-sync');
const { ServerMessengerPropsBuilder } = require('./fixtures/server-messenger-props-builder');
const { sc } = require('@reldens/utils');

class TestTeamSceneChange extends BaseTest
{

    createTeamWithMember(memberMessages)
    {
        let teamPlayers = {
            owner: {player_id: 1, playerName: 'player1', currentTeam: 1, state: {room_id: 41}},
            member: {player_id: 2, playerName: 'player2', currentTeam: 1, state: {room_id: 114}}
        };
        teamPlayers.team = ClanFixturesBuilder.createSyncedTeam({owner: teamPlayers.owner, ownerClient: {send: () => true}});
        teamPlayers.team.join(teamPlayers.member, {send: (type, message) => memberMessages.push(message)});
        return teamPlayers;
    }

    async testOwnerRejoinReplacesTheOwnerClient()
    {
        await this.test('the owner joining its team again replaces the owner player and client', async () => {
            let owner = {player_id: 1, playerName: 'player1', currentTeam: 1, state: {room_id: 41}};
            let ownerClient = {send: () => true};
            let team = ClanFixturesBuilder.createSyncedTeam({owner, ownerClient});
            team.join({player_id: 2, playerName: 'player2', currentTeam: 1, state: {room_id: 41}}, {send: () => true});
            this.assert.strictEqual(team.owner, owner);
            this.assert.strictEqual(team.ownerClient, ownerClient);
            team.leave(owner);
            let rejoinedOwner = {player_id: 1, playerName: 'player1', currentTeam: false, state: {room_id: 114}};
            let newOwnerClient = {send: () => true};
            this.assert.strictEqual(team.join(rejoinedOwner, newOwnerClient), true);
            this.assert.strictEqual(team.owner, rejoinedOwner);
            this.assert.strictEqual(team.ownerClient, newOwnerClient);
            this.assert.strictEqual(team.clients[1], newOwnerClient);
            this.assert.deepStrictEqual(Object.keys(team.players).sort(), ['1', '2']);
        });
    }

    async testChangingRoomRecordIsConsumed()
    {
        await this.test('the changing room record rejoins the team once and is consumed', async () => {
            let owner = {player_id: 1, playerName: 'player1', currentTeam: 1, state: {room_id: 41}};
            let team = ClanFixturesBuilder.createSyncedTeam({owner, ownerClient: {send: () => true}});
            let teamsPlugin = {teams: {1: team}, teamChangingRoomPlayers: {2: {teamId: 1, leavingPlayerSessionId: 's2'}}};
            let member = {player_id: 2, playerName: 'player2', currentTeam: false, state: {room_id: 114}};
            await CreatePlayerTeamHandler.joinExistentTeam({send: () => true}, member, teamsPlugin);
            this.assert.strictEqual(member.currentTeam, 1);
            this.assert.deepStrictEqual(teamsPlugin.teamChangingRoomPlayers, {});
            team.leave(member);
            let memberNextScene = {player_id: 2, playerName: 'player2', currentTeam: false, state: {room_id: 41}};
            this.assert.strictEqual(
                await CreatePlayerTeamHandler.joinExistentTeam({send: () => true}, memberNextScene, teamsPlugin),
                false
            );
            this.assert.strictEqual(memberNextScene.currentTeam, false);
            this.assert.deepStrictEqual(Object.keys(team.players), ['1']);
        });
    }

    async testRecordOfADeletedTeamIsConsumed()
    {
        await this.test('the changing room record of a deleted team leaves the player with no team box', async () => {
            let sentMessages = [];
            let teamsPlugin = {teams: {}, teamChangingRoomPlayers: {2: {teamId: 1, leavingPlayerSessionId: 's2'}}};
            let member = {player_id: 2, playerName: 'player2', currentTeam: 1, state: {room_id: 114}};
            let client = {send: (type, message) => sentMessages.push(message)};
            this.assert.strictEqual(await CreatePlayerTeamHandler.joinExistentTeam(client, member, teamsPlugin), false);
            this.assert.strictEqual(member.currentTeam, false);
            this.assert.deepStrictEqual(teamsPlugin.teamChangingRoomPlayers, {});
            this.assert.deepStrictEqual(
                sentMessages,
                [{act: TeamsConst.ACTIONS.TEAM_LEFT, id: 1, listener: TeamsConst.KEY}]
            );
        });
    }

    async testDisbandLineReachesTheMemberInAnotherScene()
    {
        await this.test('the owner disband line reaches a member in another scene through its team client', async () => {
            let savedMessages = [];
            let memberMessages = [];
            let teamPlayers = this.createTeamWithMember(memberMessages);
            let chatMessageActions = new ChatMessageActions({
                events: {},
                chatPlugin: {chatManager: {saveMessage: async (...saved) => savedMessages.push(saved)}}
            });
            this.assert.strictEqual(await chatMessageActions.ownerDisbandTeam(teamPlayers.member, teamPlayers.team), true);
            let disbandedLine = TeamsConst.CHAT.MESSAGE.DISBANDED.replace('%playerName', teamPlayers.owner.playerName)
                .replace('%groupName', 'team');
            this.assert.deepStrictEqual(
                memberMessages.map(message => [message[ChatConst.MESSAGE.KEY], message[ChatConst.TYPES.KEY]]),
                [[disbandedLine, ChatConst.TYPES.TEAMS]]
            );
            this.assert.deepStrictEqual(savedMessages, [[disbandedLine, 2, 114, false, ChatConst.TYPES.TEAMS]]);
        });
    }

    async testALeaveOfAPlayerOutOfTheTeamSendsNothing()
    {
        await this.test('a team leave of a player that is not in the team sends no line and a member leave sends it', async () => {
            let listeners = {};
            let memberMessages = [];
            let teamPlayers = this.createTeamWithMember(memberMessages);
            let chatMessageActions = new ChatMessageActions({
                events: {on: (eventName, callback) => listeners[eventName] = callback},
                chatPlugin: {chatManager: {saveMessage: async () => true}}
            });
            chatMessageActions.teamMemberLeaveEventListener();
            let leaveListener = listeners['reldens.teamLeaveBeforeSendUpdate'];
            let leaveProps = {currentTeam: teamPlayers.team, room: {}, isOwnerDisbanding: true};
            let outOfTeamResult = await leaveListener(Object.assign({playerId: 99}, leaveProps));
            let outOfTeamMessages = memberMessages.length;
            this.assert.deepStrictEqual(
                [outOfTeamResult, outOfTeamMessages, await leaveListener(Object.assign({playerId: 2}, leaveProps)), memberMessages.length],
                [false, 0, true, 1]
            );
        });
    }

    createTeamOnThreeServers(serversUrls, ownerMessages)
    {
        let teams = {};
        let serversSync = new TeamCrossServerStateSync(Object.assign(
            ServerMessengerPropsBuilder.create(
                serversUrls.self,
                {town: serversUrls.self, house: serversUrls.b, forest: serversUrls.c},
                'test-secret',
                TeamsConst.SYNC.TEAMS_ROUTE
            ),
            {teamsPlugin: {teams}, sharedProperties: {}}
        ));
        teams[1] = new Team({
            owner: {player_id: 1, playerName: 'player1', sessionId: 's1'},
            ownerClient: {send: (type, message) => ownerMessages.push(Object.keys(message.players))},
            remotePlayers: {
                2: {serverUrl: serversUrls.b, data: {name: 'player2', player_id: 2}},
                3: {serverUrl: serversUrls.c, data: {name: 'player3', player_id: 3}}
            },
            sharedProperties: {},
            serversSync
        });
        return teams[1];
    }

    async testAServerThatFailedTheUpdateIsATeamServerWhileTheUpdateWaits()
    {
        await this.test('a server that did not answer is a team server while the update waits for the next servers and leaves the unanswered servers once it answers', async () => {
            let serversUrls = {self: 'http://self:8080', b: 'http://server-b:8080', c: 'http://server-c:8080'};
            let ownerMessages = [];
            let team = this.createTeamOnThreeServers(serversUrls, ownerMessages);
            let teamServersOnEachRequest = [];
            let answers = {[serversUrls.b]: false, [serversUrls.c]: {isSuccess: true, players: {3: team.remotePlayers[3]}}};
            team.serversSync.sendRequest = async (serverUrl) => {
                teamServersOnEachRequest.push(team.serversSync.fetchGroupServersUrls(team));
                return {response: answers[serverUrl], isServerDown: false === answers[serverUrl]};
            };
            let updatesResults = [await team.serversSync.sendUpdate(team, 1)];
            let afterFailedUpdate = [team.serversSync.fetchGroupServersUrls(team), [...team.unansweredServersUrls]];
            answers[serversUrls.b] = {isSuccess: true, players: {}};
            updatesResults.push(await team.serversSync.sendUpdate(team, 1));
            let bothServers = [serversUrls.b, serversUrls.c];
            this.assert.deepStrictEqual(
                [updatesResults, teamServersOnEachRequest, afterFailedUpdate, team.unansweredServersUrls, ownerMessages],
                [
                    [false, true],
                    [bothServers, bothServers, bothServers, [serversUrls.c]],
                    [bothServers, [serversUrls.b]],
                    [],
                    [['3']]
                ]
            );
        });
    }

    async testTheLateAnswerOfAnOlderUpdateNeverReplacesNewerMemberData()
    {
        await this.test('the late answer of an older team update never replaces the newer member data of a later update (ISSUE #506)', async () => {
            let serversUrls = {self: 'http://self:8080', b: 'http://server-b:8080', c: 'http://server-c:8080'};
            let team = this.createTeamOnThreeServers(serversUrls, []);
            let memberBAnswer = {isSuccess: true, players: {2: team.remotePlayers[2]}};
            let memberCAnswers = ['player3', 'player3 newer'].map(name => ({
                isSuccess: true,
                players: {3: {serverUrl: serversUrls.c, data: {name, player_id: 3}}}
            }));
            let updatesResults = [];
            team.serversSync.sendRequest = async (serverUrl) => {
                if(serversUrls.b === serverUrl){
                    return {response: memberBAnswer, isServerDown: false};
                }
                if(1 === memberCAnswers.length){
                    return {response: memberCAnswers.pop(), isServerDown: false};
                }
                let olderAnswer = memberCAnswers.shift();
                updatesResults.push(await team.serversSync.sendUpdate(team, 1));
                return {response: olderAnswer, isServerDown: false};
            };
            updatesResults.push(await team.serversSync.sendUpdate(team, 1));
            this.assert.deepStrictEqual(
                [updatesResults, team.remotePlayers[3].data.name, team.outdatedUpdateIds],
                [[true, true], 'player3 newer', {[serversUrls.b]: 2, [serversUrls.c]: 2}]
            );
        });
    }

    async receiveLeaveOnALocalMemberTeam(serversUrls, leavePayload)
    {
        let team = this.createTeamOnThreeServers(serversUrls, []);
        team.join({player_id: 4, playerName: 'player4', sessionId: 's4'}, {send: () => true});
        return [
            await team.serversSync.receiveLeave(1, leavePayload),
            Object.keys(team.players),
            Object.keys(team.remotePlayers),
            sc.hasOwn(team.serversSync.teamsPlugin.teams, 1)
        ];
    }

    async testALeaveOfAnotherSessionOfAPlayerPlayingHereIsIgnored()
    {
        await this.test('a team leave of another session of a player playing here or a disband of a team owned here with no member on the sender is ignored (ISSUE #515)', async () => {
            let serversUrls = {self: 'http://self:8080', b: 'http://server-b:8080', c: 'http://server-c:8080'};
            let results = [];
            for(let leavePayload of [
                {playerId: '4', playerServerUrl: serversUrls.b, serverUrl: serversUrls.b},
                {playerId: '4', playerServerUrl: serversUrls.self, serverUrl: serversUrls.b},
                {playerId: '2', playerServerUrl: serversUrls.b, serverUrl: serversUrls.b},
                {playerId: '', playerServerUrl: '', serverUrl: 'http://server-d:8080'},
                {playerId: '', playerServerUrl: '', serverUrl: serversUrls.b}
            ]){
                results.push(await this.receiveLeaveOnALocalMemberTeam(serversUrls, leavePayload));
            }
            this.assert.deepStrictEqual(results, [
                [true, ['1', '4'], ['2', '3'], true],
                [true, ['1'], ['2', '3'], true],
                [true, ['1', '4'], ['3'], true],
                [true, ['1', '4'], ['2', '3'], true],
                [true, [], ['2', '3'], false]
            ]);
        });
    }

    async updateWithAChangeWhileCIsPending(serversUrls, applyChange)
    {
        let team = this.createTeamOnThreeServers(serversUrls, []);
        let lateAnswer = {isSuccess: true, players: {3: {serverUrl: serversUrls.c, data: {name: 'player3', player_id: 3}}}};
        team.serversSync.sendRequest = async (serverUrl) => {
            if(serversUrls.c !== serverUrl){
                return {response: {isSuccess: true, players: {2: team.remotePlayers[2]}}, isServerDown: false};
            }
            applyChange(team);
            return {response: lateAnswer, isServerDown: false};
        };
        await team.serversSync.sendUpdate(team, 1);
        return Object.keys(team.remotePlayers).map(playerId => team.remotePlayers[playerId].data.name);
    }

    async testANewerMembersChangeOutdatesTheUpdateAnswersStillPending()
    {
        await this.test('a received update or a removed member of a server outdates the update answers that server still owes (ISSUES #507 to #510)', async () => {
            let serversUrls = {self: 'http://self:8080', b: 'http://server-b:8080', c: 'http://server-c:8080'};
            let changesWhilePending = {
                receivedUpdate: (team) => team.serversSync.receiveUpdate(1, {
                    serverUrl: serversUrls.c,
                    players: {3: {serverUrl: serversUrls.c, data: {name: 'player3 newer', player_id: 3}}}
                }),
                removedMember: (team) => team.serversSync.dropRemotePlayer(team, '3')
            };
            let membersAfterLateAnswer = {};
            for(let changeKey of Object.keys(changesWhilePending)){
                membersAfterLateAnswer[changeKey] = await this.updateWithAChangeWhileCIsPending(
                    serversUrls,
                    changesWhilePending[changeKey]
                );
            }
            this.assert.deepStrictEqual(membersAfterLateAnswer, {
                receivedUpdate: ['player2', 'player3 newer'],
                removedMember: ['player2']
            });
        });
    }

}

module.exports.TestTeamSceneChange = TestTeamSceneChange;
