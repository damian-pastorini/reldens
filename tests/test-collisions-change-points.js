/**
 *
 * Reldens - Test Collisions Change Points
 *
 */

const { BaseTest } = require('./base-test');
const { CollisionsManager } = require('../lib/world/server/collisions-manager');
const { LoggerOutputCapture } = require('./fixtures/logger-output-capture');
const { Logger } = require('@reldens/utils');

class TestCollisionsChangePoints extends BaseTest
{

    createContactSetup(contactOptions)
    {
        let setup = Object.assign({
            emittedEvents: [],
            validatedRooms: [],
            positions: [],
            sceneChanges: [],
            resetAutoCalls: 0,
            isGuest: false,
            roomAllowed: true,
            playerSchema: {state: {scene: 'reldens-town'}},
            client: {sessionId: 'session-a', auth: {username: 'player'}},
            changePoint: {changeScenePoint: 'reldens-house-1'}
        }, contactOptions);
        setup.playerBody = {
            playerId: 'session-a',
            isChangingScene: false,
            position: [320, 480],
            resetAuto: () => setup.resetAutoCalls++
        };
        setup.collisionsManager = new CollisionsManager(null);
        setup.collisionsManager.room = {
            events: {emit: (eventName) => setup.emittedEvents.push(eventName)},
            playerBySessionIdFromState: () => setup.playerSchema,
            getClientById: () => setup.client,
            loginManager: {isGuestUser: () => setup.isGuest},
            validateRoom: (roomName, isGuest, isChangePointHit) => {
                setup.validatedRooms.push([roomName, isGuest, isChangePointHit]);
                return setup.roomAllowed;
            },
            state: {positionPlayer: (playerId, position) => setup.positions.push({playerId, position})},
            nextSceneInitialPosition: async (client, changeData, playerBody, changePointEvent) => {
                setup.sceneChanges.push({
                    sessionId: client.sessionId,
                    changeData,
                    isChangingScene: playerBody.isChangingScene,
                    changePointEvent: [
                        changePointEvent.changeData,
                        changePointEvent.changePoint,
                        changePointEvent.playerSchema
                    ]
                });
                if(setup.sceneChangeError){
                    throw setup.sceneChangeError;
                }
            }
        };
        return setup;
    }

    async startSceneChange(setup)
    {
        return await LoggerOutputCapture.capture(Logger.logLevels.error, async () => {
            await setup.collisionsManager.playerHitChangePointBegin(setup.playerBody, setup.changePoint);
        });
    }

    async testAResolvedSceneChangeLogsNothing()
    {
        await this.test('a resolved next scene initial position logs no error', async () => {
            let setup = this.createContactSetup({});
            this.assert.strictEqual(await this.startSceneChange(setup), '');
            this.assert.strictEqual(setup.sceneChanges.length, 1);
        });
    }

    async testARejectedSceneChangeIsLogged()
    {
        await this.test('a rejected next scene initial position is logged with its error and the player keeps changing scene', async () => {
            let setup = this.createContactSetup({sceneChangeError: {message: 'The next room could not be loaded.'}});
            let loggedText = await this.startSceneChange(setup);
            this.assert.ok(
                loggedText.includes('There was an error while setting the next scene initial position.'),
                loggedText
            );
            this.assert.ok(loggedText.includes('The next room could not be loaded.'), loggedText);
            this.assert.strictEqual(setup.sceneChanges.length, 1);
            this.assert.strictEqual(setup.playerBody.isChangingScene, true);
        });
    }

    async testTheFirstContactStartsTheSceneChange()
    {
        await this.test('a change point contact saves the position and starts the scene change once', async () => {
            let setup = this.createContactSetup({});
            await setup.collisionsManager.playerHitChangePointBegin(setup.playerBody, setup.changePoint);
            this.assert.strictEqual(setup.playerBody.isChangingScene, true);
            this.assert.deepStrictEqual(setup.validatedRooms, [['reldens-house-1', false, true]]);
            this.assert.deepStrictEqual(setup.positions, [{playerId: 'session-a', position: {x: 320, y: 480}}]);
            let changeData = {prev: 'reldens-town', next: 'reldens-house-1'};
            this.assert.deepStrictEqual(setup.sceneChanges, [{
                sessionId: 'session-a',
                changeData,
                isChangingScene: true,
                changePointEvent: [changeData, setup.changePoint, setup.playerSchema]
            }]);
            this.assert.deepStrictEqual(setup.emittedEvents, ['reldens.startPlayerHitChangePoint']);
            this.assert.strictEqual(setup.resetAutoCalls, 1);
        });
    }

    async testTheSecondContactWhileChangingSceneIsIgnored()
    {
        await this.test('a second change point contact while changing scene starts no second scene change', async () => {
            let setup = this.createContactSetup({});
            await setup.collisionsManager.playerHitChangePointBegin(setup.playerBody, setup.changePoint);
            this.assert.strictEqual(
                await setup.collisionsManager.playerHitChangePointBegin(setup.playerBody, {changeScenePoint: 'reldens-house-2'}),
                false
            );
            this.assert.strictEqual(setup.playerBody.isChangingScene, true);
            this.assert.strictEqual(setup.sceneChanges.length, 1);
            this.assert.strictEqual(setup.positions.length, 1);
            this.assert.strictEqual(setup.validatedRooms.length, 1);
            this.assert.deepStrictEqual(setup.emittedEvents, [
                'reldens.startPlayerHitChangePoint',
                'reldens.startPlayerHitChangePoint'
            ]);
            this.assert.strictEqual(setup.resetAutoCalls, 2);
        });
    }

    async testTheGuestContactToANotAllowedRoomIsRejected()
    {
        await this.test('a guest change point contact to a room not allowed to guests keeps the player', async () => {
            let setup = this.createContactSetup({isGuest: true, roomAllowed: false});
            this.assert.strictEqual(
                await setup.collisionsManager.playerHitChangePointBegin(setup.playerBody, setup.changePoint),
                false
            );
            this.assert.strictEqual(setup.playerBody.isChangingScene, false);
            this.assert.deepStrictEqual(setup.validatedRooms, [['reldens-house-1', true, true]]);
            this.assert.deepStrictEqual(setup.positions, []);
            this.assert.deepStrictEqual(setup.sceneChanges, []);
            this.assert.deepStrictEqual(
                setup.emittedEvents,
                ['reldens.startPlayerHitChangePoint', 'reldens.guestInvalidChangePoint']
            );
        });
    }

}

module.exports.TestCollisionsChangePoints = TestCollisionsChangePoints;
