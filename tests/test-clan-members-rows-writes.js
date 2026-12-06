/**
 *
 * Reldens - Test Clan Members Rows Writes
 *
 * Tests the clan member rows writes of one server (ClanLeave and ClanJoin run one after the other in the
 * ClanCrossServerStateSync membersRowsWritesLock) and their members change, sent to the other servers once the lock is
 * released (ISSUE #650): a removal whose members change another server holds never holds the next join of the clan; a
 * leave of a player the writes before it already removed, and a removal that throws (logged), change nothing, send
 * nothing and let the next writes run; an empty clan sends its disband, or a members change and answers false when a
 * listener cancels the disband; a removal with members left sends the change before "reldens.clanLeaveAfterSendUpdate"
 * and answers its result; an invited join (ClanJoin.execute, the members change sent by the join once its member row is
 * stored and the lock released, the clan update sends not recorded) sends the change, a join refused before the lock, a
 * row not created, a store that throws (logged) and a clan disbanded while the join waited send nothing.
 *
 */

const { EventEmitter, once } = require('events');
const timersPromises = require('timers/promises');
const { BaseTest } = require('./base-test');
const { ClanServersBuilder } = require('./fixtures/clan-servers-builder');
const { ClanFixturesBuilder } = require('./fixtures/clan-fixtures-builder');
const { LoggerOutputCapture } = require('./fixtures/logger-output-capture');
const { ClanJoin } = require('../lib/teams/server/message-actions/clan-join');
const { ClanLeave } = require('../lib/teams/server/message-actions/clan-leave');
const { TeamsConst } = require('../lib/teams/constants');
const { Logger, sc } = require('@reldens/utils');

class TestClanMembersRowsWrites extends BaseTest
{

    constructor(config)
    {
        super(config);
        this.clanServers = new ClanServersBuilder();
        this.joinWaitMs = 1000;
        this.owner = {playerId: '1', playerName: 'ImRoot', atk: 100};
        this.member = {playerId: '2', playerName: 'Member', atk: 90};
        this.joinerMember = {id: 503, player_id: 3, related_players: {name: 'Joiner'}};
        this.changeSent = [TeamsConst.SYNC.MEMBERS, '10', false];
        this.disbandSent = [TeamsConst.SYNC.MEMBERS, '10', true];
    }

    createSetup(playersData, heldSendsCount = 0)
    {
        let setup = {
            timeline: [],
            sentChanges: [],
            rows: [],
            heldSendsCount,
            sends: new EventEmitter(),
            cancelledEvents: {},
            failingEvents: [],
            listenerError: new Error('Listener error.'),
            createResult: true,
            createError: false
        };
        setup.teamsPlugin = this.clanServers.createServer(this.clanServers.firstServerUrl);
        let clanSync = setup.teamsPlugin.clanCrossServerStateSync;
        clanSync.otherServersUrls = [this.clanServers.secondServerUrl];
        clanSync.sendToServers = async (serversUrls, action, clanId, payload) => TeamsConst.SYNC.MEMBERS === action
            && await this.recordSend(setup, [action, String(clanId), payload.isDisbanded]);
        setup.teamsPlugin.events = {emit: async (eventName, eventData) => this.runEvent(setup, eventName, eventData)};
        setup.teamsPlugin.dataServer = {getEntity: (entityKey) => ({
            create: async (row) => await this.createMemberRow(setup, entityKey, row),
            loadOneWithRelations: async () => this.joinerMember,
            delete: async (filters) => setup.rows.push(['delete', entityKey, filters.player_id]),
            deleteById: async (id) => setup.rows.push(['deleteById', entityKey, id])
        })};
        Object.assign(setup, this.clanServers.loadClanWithPlayers(setup.teamsPlugin, playersData));
        return setup;
    }

    async createMemberRow(setup, entityKey, row)
    {
        if(setup.createError){
            throw setup.createError;
        }
        setup.rows.push(['create', entityKey, row.player_id]);
        return setup.createResult;
    }

    async recordSend(setup, sentChange)
    {
        setup.timeline.push(sentChange);
        setup.sentChanges.push(sentChange);
        if(0 >= setup.heldSendsCount){
            return false;
        }
        setup.heldSendsCount--;
        let released = once(setup.sends, 'release');
        setup.sends.emit('held');
        await released;
        return true;
    }

    runEvent(setup, eventName, eventData)
    {
        setup.timeline.push(eventName);
        let failingIndex = setup.failingEvents.indexOf(eventName);
        if(-1 !== failingIndex){
            setup.failingEvents.splice(failingIndex, 1);
            throw setup.listenerError;
        }
        if(sc.hasOwn(setup.cancelledEvents, eventName)){
            eventData[setup.cancelledEvents[eventName]] = false;
        }
        return true;
    }

    async joinTheClan(setup)
    {
        let joinerSchema = ClanFixturesBuilder.createOwnerSchema('3', 'Joiner');
        joinerSchema.privateData.clan = false;
        setup.clan.pendingInvites[3] = true;
        return await ClanJoin.execute(
            {ref: {readyState: 1}, send: () => true},
            {id: 10},
            {},
            joinerSchema,
            setup.teamsPlugin
        );
    }

    async testARemovalHeldByAnotherServerNeverHoldsTheNextJoin()
    {
        await this.test('a removal whose members change another server holds never holds the next join of the clan (ISSUE #650)', async () => {
            let setup = this.createSetup([this.owner], 1);
            let held = once(setup.sends, 'held');
            let removing = ClanLeave.execute(setup.players[1].playerSchema, setup.teamsPlugin, '2');
            await held;
            let joinResult = await Promise.race([
                this.joinTheClan(setup),
                timersPromises.setTimeout(this.joinWaitMs, 'the join waited for the held send')
            ]);
            let whileHeld = [joinResult, Object.keys(setup.clan.members), [...setup.sentChanges]];
            setup.sends.emit('release');
            this.assert.deepStrictEqual(
                [whileHeld, await removing, setup.rows],
                [
                    [true, ['1', '3'], [this.changeSent, this.changeSent]],
                    true,
                    [['delete', 'clanMembers', 2], ['create', 'clanMembers', '3']]
                ]
            );
        });
    }

    async testALeaveOfAPlayerRemovedByThePreviousWritesChangesNothing()
    {
        await this.test('a leave queued behind the disband that removed its player changes nothing and sends nothing', async () => {
            let setup = this.createSetup([this.owner, this.member]);
            let disbandResult = false;
            let leaveResult = true;
            let warningLog = await LoggerOutputCapture.capture(Logger.logLevels.warning, async () => {
                let disbanding = ClanLeave.execute(setup.players[1].playerSchema, setup.teamsPlugin, '1');
                let leaving = ClanLeave.execute(setup.players[2].playerSchema, setup.teamsPlugin, '2');
                disbandResult = await disbanding;
                leaveResult = await leaving;
            });
            this.assert.deepStrictEqual(
                [
                    disbandResult,
                    leaveResult,
                    warningLog.includes('Clan ID not found in current player for \\"leave\\" after the previous clan'),
                    setup.sentChanges,
                    setup.rows
                ],
                [
                    true,
                    false,
                    true,
                    [this.disbandSent],
                    [['delete', 'clanMembers', 1], ['delete', 'clanMembers', 2], ['deleteById', 'clan', 10]]
                ]
            );
        });
    }

    async testARemovalThatThrowsSendsNothingAndTheNextWritesRun()
    {
        await this.test('a removal that throws in the rows lock is logged, answers false, sends nothing and the next removal still runs', async () => {
            let setup = this.createSetup([this.owner]);
            setup.failingEvents.push('reldens.clanRemoveMemberBeforeSendUpdate');
            let results = [];
            let errorLog = await LoggerOutputCapture.capture(Logger.logLevels.error, async () => {
                let failingRemoval = ClanLeave.execute(setup.players[1].playerSchema, setup.teamsPlugin, '2');
                let nextRemoval = ClanLeave.execute(setup.players[1].playerSchema, setup.teamsPlugin, '2');
                results.push(await failingRemoval, await nextRemoval);
            });
            this.assert.deepStrictEqual(
                [
                    results,
                    errorLog.includes('Clan leave error.') && errorLog.includes('Listener error.'),
                    setup.sentChanges,
                    Object.keys(setup.clan.members)
                ],
                [[false, true], true, [this.changeSent], ['1']]
            );
        });
    }

    async executeWithAndWithoutCancel(cancelledEvent, flagKey, singleRemoveId)
    {
        let executions = [];
        for(let isCancelled of [false, true]){
            let setup = this.createSetup([this.owner]);
            if(isCancelled){
                setup.cancelledEvents[cancelledEvent] = flagKey;
            }
            executions.push([
                await ClanLeave.execute(setup.players[1].playerSchema, setup.teamsPlugin, singleRemoveId),
                setup.timeline,
                Boolean(setup.teamsPlugin.clans[10]),
                setup.rows.map(row => row[0]+'.'+row[1]),
                Object.keys(setup.clan.members)
            ]);
        }
        return executions;
    }

    async testAnEmptyClanSendsItsDisbandOrTheCancelledDisband()
    {
        await this.test('an empty clan sends its disband and answers true, a cancelled disband sends a members change and answers false', async () => {
            let removedEvents = ['reldens.clanRemoveMemberBeforeSendUpdate', 'reldens.clanRemoveMemberBeforeSendUpdate'];
            let membersDeletes = ['delete.clanMembers', 'delete.clanMembers'];
            this.assert.deepStrictEqual(
                await this.executeWithAndWithoutCancel('reldens.beforeClanDisband', 'continueDisband', '1'),
                [
                    [
                        true,
                        [...removedEvents, 'reldens.beforeClanDisband', this.disbandSent],
                        false,
                        [...membersDeletes, 'deleteById.clan'],
                        []
                    ],
                    [false, [...removedEvents, 'reldens.beforeClanDisband', this.changeSent], true, membersDeletes, []]
                ]
            );
        });
    }

    async testARemovalWithMembersLeftAnswersTheAfterSendUpdate()
    {
        await this.test('a removal with members left sends the members change before the after send update event and answers its result', async () => {
            let removalTimeline = [
                'reldens.clanRemoveMemberBeforeSendUpdate',
                this.changeSent,
                'reldens.clanLeaveAfterSendUpdate'
            ];
            this.assert.deepStrictEqual(
                await this.executeWithAndWithoutCancel('reldens.clanLeaveAfterSendUpdate', 'continueLeave', '2'),
                [
                    [true, removalTimeline, true, ['delete.clanMembers'], ['1']],
                    [false, removalTimeline, true, ['delete.clanMembers'], ['1']]
                ]
            );
        });
    }

    async joinWithLog(setup, logLevel)
    {
        return {
            log: await LoggerOutputCapture.capture(logLevel, async () => {
                setup.joinResult = await this.joinTheClan(setup);
            }),
            joinResult: setup.joinResult,
            sentChanges: setup.sentChanges,
            members: Object.keys(setup.clan.members)
        };
    }

    async testAJoinSendsItsMembersChangeOnlyWhenStored()
    {
        await this.test('a stored join sends its members change, a refused join, a row not created and a store error send nothing', async () => {
            let stored = await this.joinWithLog(this.createSetup([this.owner]), Logger.logLevels.error);
            let refusedSetup = this.createSetup([this.owner]);
            refusedSetup.cancelledEvents['reldens.beforeClanJoin'] = 'continueBeforeJoin';
            let refused = await this.joinWithLog(refusedSetup, Logger.logLevels.error);
            let notCreatedSetup = this.createSetup([this.owner]);
            notCreatedSetup.createResult = false;
            let notCreated = await this.joinWithLog(notCreatedSetup, Logger.logLevels.critical);
            let storeErrorSetup = this.createSetup([this.owner]);
            storeErrorSetup.createError = new Error('Storage.');
            let storeError = await this.joinWithLog(storeErrorSetup, Logger.logLevels.error);
            this.assert.deepStrictEqual(
                [
                    [stored.joinResult, stored.sentChanges, stored.members, stored.log],
                    [refused.joinResult, refused.sentChanges, refused.members, refused.log],
                    [notCreated.joinResult, notCreated.sentChanges, notCreated.log.includes('Clan member could not be created.')],
                    [storeError.joinResult, storeError.sentChanges, storeError.log.includes('Clan member store error.')]
                ],
                [
                    [true, [this.changeSent], ['1', '2', '3'], ''],
                    [false, [], ['1', '2'], ''],
                    [false, [], true],
                    [false, [], true]
                ]
            );
        });
    }

    async testAJoinWaitingOnADisbandIsRefusedAndSendsNothing()
    {
        await this.test('a join queued behind the disband of its clan is refused and only the disband is sent', async () => {
            let setup = this.createSetup([this.owner]);
            let disbandResult = false;
            let joinResult = true;
            let infoLog = await LoggerOutputCapture.capture(Logger.logLevels.info, async () => {
                let disbanding = ClanLeave.execute(setup.players[1].playerSchema, setup.teamsPlugin, '1');
                let joining = this.joinTheClan(setup);
                disbandResult = await disbanding;
                joinResult = await joining;
            });
            this.assert.deepStrictEqual(
                [
                    disbandResult,
                    joinResult,
                    infoLog.includes('Clan join refused, the clan \\"10\\" was disbanded.'),
                    setup.sentChanges,
                    setup.rows.filter(row => 'create' === row[0])
                ],
                [true, false, true, [this.disbandSent], []]
            );
        });
    }

}

module.exports.TestClanMembersRowsWrites = TestClanMembersRowsWrites;
