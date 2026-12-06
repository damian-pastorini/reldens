/**
 *
 * Reldens - Test Team Arrivals Held Create
 *
 * Tests the team copy an arrival creates while an async reldens.beforeTeamCreate listener holds it (ISSUE #579,
 * a hardening for such listeners, core registers none): two arrivals for the same owner waiting in the listener end
 * with one stored team copy holding both pending records and membership IDs; a single arrival creates and stores the
 * copy; a cancelled create with no copy stored meanwhile refuses the arrival and stores nothing; and a cancelled create
 * whose copy another arrival stored meanwhile uses that stored copy. Each team creation emits only its own event (ISSUE
 * #596, both recorded): an accepted invite with no team of its owner emits reldens.beforeInviteAcceptedTeamCreate and
 * an arrival with no team copy here reldens.beforeTeamCreate, once each, with the team props, the same teams plugin and
 * continueBeforeCreate; a join to the created team emits none, and a cancelled create returns false and stores no team.
 *
 */

const { BaseTest } = require('./base-test');
const { ClanFixturesBuilder } = require('./fixtures/clan-fixtures-builder');
const { TeamJoin } = require('../lib/teams/server/message-actions/team-join');
const { EventEmitter, once } = require('events');
const { sc } = require('@reldens/utils');

class TestTeamArrivalsHeldCreate extends BaseTest
{

    constructor(config)
    {
        super(config);
        this.serversUrls = {self: 'http://self:8080', b: 'http://server-b:8080', c: 'http://server-c:8080'};
        this.arrivalPlayers = {
            7: ClanFixturesBuilder.createMemberEntry(this.serversUrls.b, 7, 'm7'),
            6: ClanFixturesBuilder.createMemberEntry(this.serversUrls.self, 6, 'm6'),
            8: ClanFixturesBuilder.createMemberEntry(this.serversUrls.self, 8, 'm8')
        };
        this.createEventKeys = ['teamProps', 'teamsPlugin', 'continueBeforeCreate'];
        this.createEvent = 'reldens.beforeTeamCreate';
        this.inviteCreateEvent = 'reldens.beforeInviteAcceptedTeamCreate';
    }

    recordCreateEvents(teamsPlugin, continueBeforeCreate)
    {
        let createEvents = [];
        teamsPlugin.events = {
            emit: async (eventName, event) => [this.createEvent, this.inviteCreateEvent].includes(eventName)
                && createEvents.push([
                    eventName,
                    Object.keys(event),
                    event.teamsPlugin === teamsPlugin,
                    String(event.teamProps.owner.player_id)
                ])
                && Object.assign(event, {continueBeforeCreate})
        };
        return createEvents;
    }

    async joinOwnerTeamTwice(continueBeforeCreate)
    {
        let teamsPlugin = ClanFixturesBuilder.createTeamJoinPlugin({1: {2: true, 3: true}});
        let createEvents = this.recordCreateEvents(teamsPlugin, continueBeforeCreate);
        let owner = ClanFixturesBuilder.createOwnerSchema('1', 'owner');
        let client = {ref: {readyState: 1}, send: () => true};
        let room = {roomId: 'town', playerByPlayerIdFromState: () => owner, activePlayerByPlayerId: () => ({client})};
        let joinResults = [];
        for(let memberId of ['2', '3']){
            let member = ClanFixturesBuilder.createOwnerSchema(memberId, 'member'+memberId);
            joinResults.push(await TeamJoin.execute(client, {id: '1'}, room, member, teamsPlugin));
        }
        return [joinResults, createEvents, Object.keys(teamsPlugin.teams)];
    }

    async arriveWithCreate(continueBeforeCreate)
    {
        let serversSync = ClanFixturesBuilder.createTeamOnThreeServers(this.serversUrls, []).serversSync;
        serversSync.sendRequest = async () => ({response: {isSuccess: true}, isServerDown: false});
        return [
            this.recordCreateEvents(serversSync.teamsPlugin, continueBeforeCreate),
            await serversSync.arrivals.receiveArrival('7', {
                arrivingPlayerId: '6',
                players: {7: this.arrivalPlayers[7], 6: this.arrivalPlayers[6]}
            }),
            Object.keys(serversSync.teamsPlugin.teams)
        ];
    }

    async receiveArrivalsWithHeldCreates(arrivingPlayersIds, createDecisions)
    {
        let serversSync = ClanFixturesBuilder.createTeamOnThreeServers(this.serversUrls, []).serversSync;
        serversSync.sendRequest = async () => ({response: {isSuccess: true}, isServerDown: false});
        let createsReleaser = new EventEmitter();
        let heldEventsNames = [];
        serversSync.teamsPlugin.events = {
            emit: async (eventName, event) => {
                heldEventsNames.push(eventName);
                event.continueBeforeCreate = createDecisions.shift();
                await once(createsReleaser, 'release');
            }
        };
        let receivingArrivals = arrivingPlayersIds.map(arrivingPlayerId => serversSync.arrivals.receiveArrival(
            '7',
            {arrivingPlayerId, players: this.arrivalPlayers}
        ));
        createsReleaser.emit('release');
        let arrivalsResults = [];
        for(let receivingArrival of receivingArrivals){
            arrivalsResults.push(await receivingArrival);
        }
        let teams = serversSync.teamsPlugin.teams;
        return [
            arrivalsResults,
            heldEventsNames,
            Object.keys(teams),
            sc.get(teams, 7, {membershipIds: {}}).membershipIds,
            Object.keys(serversSync.teamsPlugin.teamChangingRoomPlayers)
        ];
    }

    async assertBothArrivalsShareOneTeamCopy(createDecisions)
    {
        this.assert.deepStrictEqual(
            await this.receiveArrivalsWithHeldCreates(['6', '8'], createDecisions),
            [
                [true, true],
                [this.createEvent, this.createEvent],
                ['1', '7'],
                {6: 'm6', 8: 'm8'},
                ['6', '8']
            ]
        );
    }

    async testTwoArrivalsWaitingInTheCreateListenerShareOneTeamCopy()
    {
        await this.test('two arrivals for the same owner waiting in an async beforeTeamCreate listener end with one stored team copy holding both pending records and membership IDs (ISSUE #579)', async () => {
            await this.assertBothArrivalsShareOneTeamCopy([true, true]);
        });
    }

    async testASingleArrivalCreatesAndStoresTheTeamCopy()
    {
        await this.test('a single arrival with no stored team copy creates and stores it after the async beforeTeamCreate listener (ISSUE #579)', async () => {
            this.assert.deepStrictEqual(
                await this.receiveArrivalsWithHeldCreates(['6'], [true]),
                [[true], [this.createEvent], ['1', '7'], {6: 'm6'}, ['6']]
            );
        });
    }

    async testACancelledCreateStoresNothing()
    {
        await this.test('a create cancelled by the beforeTeamCreate listener with no team copy stored meanwhile refuses the arrival and stores nothing (ISSUE #579)', async () => {
            this.assert.deepStrictEqual(
                await this.receiveArrivalsWithHeldCreates(['6'], [false]),
                [[false], [this.createEvent], ['1'], {}, []]
            );
        });
    }

    async testACancelledCreateUsesTheTeamCopyStoredMeanwhile()
    {
        await this.test('a create cancelled by the beforeTeamCreate listener whose team copy another arrival stored meanwhile uses that stored copy (ISSUE #579)', async () => {
            await this.assertBothArrivalsShareOneTeamCopy([true, false]);
        });
    }

    async testAnInviteCreatesTheTeamThroughOneCreateEvent()
    {
        await this.test('an accepted invite with no owner team emits only beforeInviteAcceptedTeamCreate once, a join to that team emits none, a cancelled create stores no team (ISSUE #596)', async () => {
            let ownerCreate = [this.inviteCreateEvent, this.createEventKeys, true, '1'];
            this.assert.deepStrictEqual(
                [await this.joinOwnerTeamTwice(true), await this.joinOwnerTeamTwice(false)],
                [
                    [[true, true], [ownerCreate], ['1']],
                    [[false, false], [ownerCreate, ownerCreate], []]
                ]
            );
        });
    }

    async testAnArrivalCreatesTheTeamCopyThroughItsCreateEvent()
    {
        await this.test('an arrival with no team copy emits only beforeTeamCreate once, then creates the copy, a cancelled create refuses it (ISSUE #596)', async () => {
            let copyCreate = [this.createEvent, this.createEventKeys, true, '7'];
            this.assert.deepStrictEqual(
                [await this.arriveWithCreate(true), await this.arriveWithCreate(false)],
                [[[copyCreate], true, ['1', '7']], [[copyCreate], false, ['1']]]
            );
        });
    }

}

module.exports.TestTeamArrivalsHeldCreate = TestTeamArrivalsHeldCreate;
