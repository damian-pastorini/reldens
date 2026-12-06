/**
 *
 * Reldens - Test Player Selection Engine Start
 *
 * Tests the game engine start of the selected player in the UsersPlugin: the single player submit and the players
 * selector submit fire their submit event and start the engine once, a rejected engine start is logged with its error
 * (the submit does not wait for the start, its rejection is caught where it starts, without an unhandled rejection),
 * and a selector option of no listed player starts nothing. The listed players are added after the selector is
 * prepared, so no option element is built.
 *
 */

const { BaseTest } = require('./base-test');
const { LoggerOutputCapture } = require('./fixtures/logger-output-capture');
const { UsersPlugin } = require('../lib/users/client/plugin');
const { GameConst } = require('../lib/game/constants');
const { Logger } = require('@reldens/utils');
const timersPromises = require('timers/promises');

class TestPlayerSelectionEngineStart extends BaseTest
{

    constructor(config)
    {
        super(config);
        this.engineError = {message: 'The game engine failed to boot.'};
        this.listedPlayers = [{id: 1, name: 'FirstHero'}, {id: 2, name: 'SecondHero'}];
    }

    createGameManager(isEngineFailing)
    {
        let gameManager = {engineStarts: 0, emittedEvents: [], initialGameData: {}};
        gameManager.events = {emitSync: (eventName) => gameManager.emittedEvents.push(eventName)};
        gameManager.initEngine = async () => {
            gameManager.engineStarts++;
            if(isEngineFailing){
                throw this.engineError;
            }
        };
        return gameManager;
    }

    async captureErrors(runCallback)
    {
        return await LoggerOutputCapture.capture(Logger.logLevels.error, async () => {
            await runCallback();
            await timersPromises.setImmediate();
        });
    }

    async submitSinglePlayer(isEngineFailing)
    {
        let submitted = {gameManager: this.createGameManager(isEngineFailing)};
        submitted.loggedText = await this.captureErrors(async () => new UsersPlugin().submitSelectedPlayer(
            submitted.gameManager,
            {},
            {},
            this.listedPlayers[0]
        ));
        return submitted;
    }

    async submitSelector(isEngineFailing, selectedValue)
    {
        let gameManager = this.createGameManager(isEngineFailing);
        let submitted = {gameManager, shownLoadings: [], formListeners: {}};
        let loadingContainer = {classList: {remove: (className) => submitted.shownLoadings.push(className)}};
        let form = {
            classList: {remove: () => true},
            querySelector: () => loadingContainer,
            addEventListener: (eventName, listener) => {
                submitted.formListeners[eventName] = listener;
            }
        };
        let elements = {
            [GameConst.SELECTORS.PLAYER_SELECTION_FORM]: form,
            [GameConst.SELECTORS.PLAYER_SELECT_ELEMENT]: {options: [{value: selectedValue}], selectedIndex: 0}
        };
        gameManager.gameDom = {getElement: (elementSelector) => elements[elementSelector] || null};
        let initialGameData = {players: []};
        new UsersPlugin().preparePlayerSelector({}, initialGameData, gameManager);
        initialGameData.players.push(...this.listedPlayers);
        submitted.loggedText = await this.captureErrors(
            async () => submitted.formListeners.submit({preventDefault: () => true})
        );
        return submitted;
    }

    async testTheSinglePlayerSubmitStartsTheEngineOnce()
    {
        await this.test('the single player submit fires its submit event and starts the game engine once', async () => {
            let submitted = await this.submitSinglePlayer(false);
            this.assert.deepStrictEqual(
                submitted.gameManager.emittedEvents,
                ['reldens.onPrepareSinglePlayerSelectorFormSubmit']
            );
            this.assert.strictEqual(submitted.gameManager.engineStarts, 1);
            this.assert.strictEqual(submitted.loggedText, '');
        });
    }

    async testARejectedSinglePlayerEngineStartIsLogged()
    {
        await this.test('a rejected engine start of the single player submit is logged with its error', async () => {
            let submitted = await this.submitSinglePlayer(true);
            this.assert.strictEqual(submitted.gameManager.engineStarts, 1);
            this.assert.ok(submitted.loggedText.includes(this.engineError.message), submitted.loggedText);
        });
    }

    async testTheSelectorSubmitStartsTheEngineOfTheSelectedPlayer()
    {
        await this.test('the selector submit sets the selected player, shows the loading and starts the engine once', async () => {
            let submitted = await this.submitSelector(false, '2');
            this.assert.strictEqual(submitted.gameManager.initialGameData.player, this.listedPlayers[1]);
            this.assert.deepStrictEqual(submitted.shownLoadings, [GameConst.CLASSES.HIDDEN]);
            this.assert.deepStrictEqual(
                submitted.gameManager.emittedEvents,
                ['reldens.onPreparePlayerSelectorFormSubmit']
            );
            this.assert.strictEqual(submitted.gameManager.engineStarts, 1);
            this.assert.strictEqual(submitted.loggedText, '');
        });
    }

    async testARejectedSelectorEngineStartIsLogged()
    {
        await this.test('a rejected engine start of the selector submit is logged with its error', async () => {
            let submitted = await this.submitSelector(true, '1');
            this.assert.strictEqual(submitted.gameManager.initialGameData.player, this.listedPlayers[0]);
            this.assert.strictEqual(submitted.gameManager.engineStarts, 1);
            this.assert.ok(submitted.loggedText.includes(this.engineError.message), submitted.loggedText);
        });
    }

    async testASelectorOptionOfNoListedPlayerStartsNothing()
    {
        await this.test('a selector option of no listed player starts nothing', async () => {
            let submitted = await this.submitSelector(false, '3');
            this.assert.deepStrictEqual(submitted.gameManager.initialGameData, {});
            this.assert.deepStrictEqual(submitted.shownLoadings, []);
            this.assert.deepStrictEqual(submitted.gameManager.emittedEvents, []);
            this.assert.strictEqual(submitted.gameManager.engineStarts, 0);
        });
    }

}

module.exports.TestPlayerSelectionEngineStart = TestPlayerSelectionEngineStart;
