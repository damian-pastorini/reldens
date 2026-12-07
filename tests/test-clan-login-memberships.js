/**
 *
 * Reldens - Test Clan Login Memberships
 *
 * Tests the clan member row a login reads before its clan load (CreatePlayerClanHandler.enrichPlayerWithClan), joined
 * only when it is still the stored membership, checked one after the received members changes of the clan
 * (ClanCrossServerStateSync membersChangesLock): the row the clan lists, or a row the clan does not list that is still
 * the stored row of the player, joins the clan and sends the clan update; a membership kept as removed, a row the clan
 * does not list whose stored row is gone or another one (logged as ended) and a check that throws (logged) join no clan
 * and send the clan initialize message; and a login queued behind a held members change that unloads the clan joins
 * no clan once that change is done.
 *
 */

const { BaseTest } = require('./base-test');
const { ClanFixturesBuilder } = require('./fixtures/clan-fixtures-builder');
const { LoggerOutputCapture } = require('./fixtures/logger-output-capture');
const { CreatePlayerClanHandler } = require('../lib/teams/server/event-handlers/create-player-clan-handler');
const { TeamsConst } = require('../lib/teams/constants');
const { EventEmitter, once } = require('events');
const timersPromises = require('timers/promises');
const { Logger } = require('@reldens/utils');

class TestClanLoginMemberships extends BaseTest
{

    constructor(config)
    {
        super(config);
        this.loginRow = {id: 502, player_id: '2', clan_id: 10, related_players: {name: 'Member'}};
        this.endedLog = 'Clan membership \\"502\\" ended while the player logged in.';
        this.joined = [true, ['2'], 10, [TeamsConst.ACTIONS.CLAN_UPDATE]];
        this.notJoined = [true, [], false, [TeamsConst.ACTIONS.CLAN_INITIALIZE]];
    }

    createLoginSetup(listedMembers, storedRow)
    {
        let clan = ClanFixturesBuilder.createClan();
        clan.members = Object.assign({1: {id: 501, player_id: 1}}, listedMembers);
        let setup = {clan, clientMessages: [], result: false, loadStoredRow: async () => storedRow};
        setup.client = {ref: {readyState: 1}, send: (type, message) => setup.clientMessages.push(message.act)};
        setup.teamsPlugin = ClanFixturesBuilder.createTeamsPlugin({
            events: {emit: () => true},
            clans: {10: clan},
            dataServer: {getEntity: () => ({
                loadOneByWithRelations: async () => this.loginRow,
                loadOneBy: async () => await setup.loadStoredRow()
            })}
        });
        return setup;
    }

    async login(setup, logLevel)
    {
        let playerSchema = ClanFixturesBuilder.createOwnerSchema('2', 'Member');
        playerSchema.privateData.clan = false;
        return {
            loggedText: await LoggerOutputCapture.capture(logLevel, async () => {
                setup.result = await new CreatePlayerClanHandler({get: () => ({})}, setup.teamsPlugin)
                    .enrichPlayerWithClan(setup.client, playerSchema, {}, setup.teamsPlugin);
            }),
            login: [setup.result, Object.keys(setup.clan.players), playerSchema.privateData.clan, setup.clientMessages]
        };
    }

    async testTheStoredMembershipJoinsTheClan()
    {
        await this.test('the member row the clan lists, or a row it does not list that is still the stored row of the player, joins the clan and sends the clan update', async () => {
            let listed = await this.login(this.createLoginSetup({2: {id: 502, player_id: 2}}, false), Logger.logLevels.info);
            let stored = await this.login(this.createLoginSetup({}, {id: 502, player_id: 2}), Logger.logLevels.info);
            this.assert.deepStrictEqual(
                [listed.login, stored.login, listed.loggedText.includes('ended'), stored.loggedText.includes('ended')],
                [this.joined, this.joined, false, false]
            );
        });
    }

    async testAnEndedMembershipJoinsNoClan()
    {
        await this.test('a membership kept as removed, or a row the clan does not list whose stored row is gone or another one, is logged as ended, joins no clan and sends the clan initialize message', async () => {
            let removedSetup = this.createLoginSetup({2: {id: 502, player_id: 2}}, {id: 502, player_id: 2});
            removedSetup.clan.serversSync.removedMembershipIds[502] = true;
            let endedLogins = [
                await this.login(removedSetup, Logger.logLevels.info),
                await this.login(this.createLoginSetup({}, false), Logger.logLevels.info),
                await this.login(this.createLoginSetup({}, {id: 503, player_id: 2}), Logger.logLevels.info)
            ];
            this.assert.deepStrictEqual(
                endedLogins.map(ended => [ended.login, ended.loggedText.includes(this.endedLog)]),
                new Array(3).fill([this.notJoined, true])
            );
        });
    }

    async testAFailedMembershipCheckJoinsNoClan()
    {
        await this.test('a membership check that throws is logged, joins no clan and sends the clan initialize message', async () => {
            let setup = this.createLoginSetup({}, false);
            setup.loadStoredRow = async () => {
                throw {message: 'Storage unavailable.'};
            };
            let failed = await this.login(setup, Logger.logLevels.error);
            this.assert.deepStrictEqual(
                [
                    failed.login,
                    failed.loggedText.includes('Clan membership check error, no clan joined.'),
                    failed.loggedText.includes('Storage unavailable.')
                ],
                [this.notJoined, true, true],
                failed.loggedText
            );
        });
    }

    async testALoginQueuedBehindAMembersChangeThatUnloadsTheClanJoinsNoClan()
    {
        await this.test('a login queued behind a held members change that unloads the clan joins no clan once that change is done', async () => {
            let setup = this.createLoginSetup({2: {id: 502, player_id: 2}}, {id: 502, player_id: 2});
            let releaser = new EventEmitter();
            let heldChange = setup.clan.serversSync.membersChangesLock.queue('10', async () => {
                await once(releaser, 'release');
                delete setup.teamsPlugin.clans[10];
                return true;
            });
            let loggingIn = this.login(setup, Logger.logLevels.info);
            await timersPromises.setImmediate();
            let clanBeforeRelease = Object.keys(setup.clan.players);
            releaser.emit('release');
            let heldResult = await heldChange;
            let queued = await loggingIn;
            this.assert.deepStrictEqual(
                [clanBeforeRelease, heldResult, queued.login, queued.loggedText.includes(this.endedLog)],
                [[], true, this.notJoined, true]
            );
        });
    }

}

module.exports.TestClanLoginMemberships = TestClanLoginMemberships;
