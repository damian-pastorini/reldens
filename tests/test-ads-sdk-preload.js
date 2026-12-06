/**
 *
 * Reldens - Test Ads SDK Preload
 *
 * Tests the ads providers SDK scripts appended by the ads plugin: the preload appends the script of every enabled
 * provider with an SDK URL, the activation (reldens.beforeCreateEngine) appends only the script of a provider enabled
 * after the preload, a required SDK keeps the login hidden until every script loads (and shows the SDK error when one
 * fails), an SDK not required never hides the login; the GameMonetize SDK options are set before its script is
 * appended, its SDK events reach the provider started by the activation, and a second activation starts no second
 * provider, so the SDK events keep reaching the started one.
 *
 */

const { BaseTest } = require('./base-test');
const { AdsPlugin } = require('../lib/ads/client/plugin');
const { GameMonetize } = require('../lib/ads/client/providers/game-monetize');
const { AdsConst } = require('../lib/ads/constants');
const { GameConst } = require('../lib/game/constants');
const { EventsManager, sc } = require('@reldens/utils');

class TestAdsSdkPreload extends BaseTest
{

    createElement(hiddenClasses)
    {
        return {
            hiddenClasses,
            classList: {toggle: (className, isAdded) => hiddenClasses.push(isAdded ? className : '')}
        };
    }

    createScript()
    {
        let script = {listeners: {}};
        script.addEventListener = (eventType, callback) => {
            script.listeners[eventType] = sc.get(script.listeners, eventType, []);
            script.listeners[eventType].push(callback);
        };
        script.fire = async (eventType) => {
            for(let callback of sc.get(script.listeners, eventType, [])){
                await callback();
            }
        };
        return script;
    }

    createGameManager(adsGeneral)
    {
        let gameManager = {
            appendedScripts: [],
            gameIdsOnAppend: [],
            muteStates: [],
            listeners: {},
            window: {},
            adsGeneral,
            formsContainer: this.createElement([]),
            sdkError: this.createElement([])
        };
        gameManager.events = {on: (eventName, callback) => gameManager.listeners[eventName] = callback};
        let elements = {
            body: {append: (script) => gameManager.appendedScripts.push(script)
                && gameManager.gameIdsOnAppend.push(sc.get(gameManager.window.SDK_OPTIONS, 'gameId', false))},
            [GameConst.SELECTORS.FORMS_CONTAINER]: gameManager.formsContainer,
            [AdsConst.SELECTORS.SDK_ERROR]: gameManager.sdkError
        };
        gameManager.gameDom = {
            getElement: (selector) => elements[selector],
            createElement: () => this.createScript(),
            getWindow: () => gameManager.window
        };
        gameManager.config = {
            client: {},
            get: (path, defaultValue) => defaultValue,
            getWithoutLogs: (path, defaultValue) => this.fetchConfigValue(gameManager.adsGeneral, path, defaultValue)
        };
        gameManager.audioManager = {changeMuteState: async (...muteState) => gameManager.muteStates.push(muteState)};
        return gameManager;
    }

    fetchConfigValue(adsGeneral, path, defaultValue)
    {
        return sc.get(
            {'client/ads/general': adsGeneral, [AdsConst.CONFIG_PATHS.SDK_REQUIRED]: adsGeneral.sdkRequired},
            path,
            defaultValue
        );
    }

    preloadPlugin(gameManager)
    {
        let adsPlugin = new AdsPlugin();
        this.assert.strictEqual(adsPlugin.preload({gameManager, events: gameManager.events}), true);
        return adsPlugin;
    }

    async testPreloadAppendsTheEnabledProvidersSdk()
    {
        await this.test('the preload appends the SDK script of every enabled provider with an SDK URL', async () => {
            let gameManager = this.createGameManager({providers: {
                providerOne: {enabled: 1, sdkUrl: 'https://sdk.test/one.js'},
                providerTwo: {enabled: 0, sdkUrl: 'https://sdk.test/two.js'},
                providerThree: {enabled: 1}
            }});
            this.preloadPlugin(gameManager);
            this.assert.deepStrictEqual(
                gameManager.appendedScripts.map(script => script.src),
                ['https://sdk.test/one.js']
            );
            this.assert.deepStrictEqual(gameManager.formsContainer.hiddenClasses, []);
        });
    }

    async testPreloadWithoutProvidersAppendsNothing()
    {
        await this.test('the preload without the ads providers config appends no script', async () => {
            let gameManager = this.createGameManager({});
            this.preloadPlugin(gameManager);
            this.assert.deepStrictEqual(gameManager.appendedScripts, []);
        });
    }

    async testActivationAppendsOnlyTheMissingSdk()
    {
        await this.test('the providers activation appends only the SDK of a provider enabled after the preload', async () => {
            let gameManager = this.createGameManager({providers: {
                providerOne: {enabled: 1, sdkUrl: 'https://sdk.test/one.js'},
                providerTwo: {enabled: 0, sdkUrl: 'https://sdk.test/two.js'}
            }});
            let adsPlugin = this.preloadPlugin(gameManager);
            let preloadSdkHandler = adsPlugin.sdkHandler;
            gameManager.adsGeneral = {providers: {
                providerOne: {enabled: 1, sdkUrl: 'https://sdk.test/one.js'},
                providerTwo: {enabled: 1, sdkUrl: 'https://sdk.test/two.js'}
            }};
            adsPlugin.setup({gameManager, events: gameManager.events});
            this.assert.strictEqual(adsPlugin.sdkHandler, preloadSdkHandler);
            this.assert.deepStrictEqual(Object.keys(adsPlugin.activeProviders), ['providerOne', 'providerTwo']);
            await gameManager.listeners['reldens.beforeCreateEngine']();
            this.assert.deepStrictEqual(
                gameManager.appendedScripts.map(script => script.src),
                ['https://sdk.test/one.js', 'https://sdk.test/two.js']
            );
        });
    }

    async testRequiredSdkShowsTheLoginOnceEveryScriptLoads()
    {
        await this.test('a required SDK hides the login until every SDK script loads', async () => {
            let gameManager = this.createGameManager({sdkRequired: true, providers: {
                providerOne: {enabled: 1, sdkUrl: 'https://sdk.test/one.js'},
                providerTwo: {enabled: 1, sdkUrl: 'https://sdk.test/two.js'}
            }});
            this.preloadPlugin(gameManager);
            let hiddenClass = AdsConst.CLASSES.HIDDEN_FORCED;
            this.assert.deepStrictEqual(gameManager.formsContainer.hiddenClasses, [hiddenClass]);
            await gameManager.appendedScripts[0].fire('load');
            this.assert.deepStrictEqual(gameManager.formsContainer.hiddenClasses, [hiddenClass]);
            await gameManager.appendedScripts[1].fire('load');
            this.assert.deepStrictEqual(gameManager.formsContainer.hiddenClasses, [hiddenClass, '']);
            this.assert.deepStrictEqual(gameManager.sdkError.hiddenClasses, []);
        });
    }

    async testRequiredSdkFailureKeepsTheLoginHidden()
    {
        await this.test('a required SDK that fails to load keeps the login hidden and shows the SDK error', async () => {
            let gameManager = this.createGameManager({sdkRequired: true, providers: {
                providerOne: {enabled: 1, sdkUrl: 'https://sdk.test/one.js'},
                providerTwo: {enabled: 1, sdkUrl: 'https://sdk.test/two.js'}
            }});
            this.preloadPlugin(gameManager);
            await gameManager.appendedScripts[0].fire('error');
            await gameManager.appendedScripts[1].fire('load');
            this.assert.deepStrictEqual(gameManager.formsContainer.hiddenClasses, [AdsConst.CLASSES.HIDDEN_FORCED]);
            this.assert.deepStrictEqual(gameManager.sdkError.hiddenClasses, ['']);
        });
    }

    async testRequiredSdkWithoutScriptsKeepsTheLogin()
    {
        await this.test('a required SDK without enabled providers SDK scripts keeps the login visible', async () => {
            let gameManager = this.createGameManager({sdkRequired: true, providers: {
                providerOne: {enabled: 0, sdkUrl: 'https://sdk.test/one.js'}
            }});
            this.preloadPlugin(gameManager);
            this.assert.deepStrictEqual(gameManager.appendedScripts, []);
            this.assert.deepStrictEqual(gameManager.formsContainer.hiddenClasses, []);
        });
    }

    createGameMonetizeGameManager(gameId)
    {
        let gameManager = this.createGameManager({providers: {
            gameMonetize: {id: 2, key: 'gameMonetize', enabled: 1, sdkUrl: 'https://sdk.test/game-monetize.js', gameId}
        }});
        gameManager.events = new EventsManager();
        return gameManager;
    }

    async activateGameMonetize(adsPlugin, gameManager)
    {
        gameManager.window.sdk = {showBanner: async () => true};
        adsPlugin.setup({gameManager, events: gameManager.events});
        await gameManager.events.emit('reldens.beforeCreateEngine');
        let gameMonetize = adsPlugin.activeProviders.gameMonetize.service;
        gameMonetize.eventVideoAdsPlayer.requestedAd = {id: 7};
        return gameMonetize;
    }

    async testGameMonetizeOptionsAreSetBeforeItsScriptIsAppended()
    {
        await this.test('the GameMonetize SDK options are set before its preloaded script is appended', async () => {
            let gameManager = this.createGameMonetizeGameManager('game-1');
            this.preloadPlugin(gameManager);
            this.assert.deepStrictEqual(gameManager.appendedScripts.map(script => script.src), [
                'https://sdk.test/game-monetize.js'
            ]);
            this.assert.deepStrictEqual(gameManager.gameIdsOnAppend, ['game-1']);
        });
    }

    async testGameMonetizeEventsReachTheStartedProvider()
    {
        await this.test('the SDK events of the preloaded GameMonetize script reach the provider of the activation', async () => {
            let gameManager = this.createGameMonetizeGameManager('game-1');
            let adsPlugin = this.preloadPlugin(gameManager);
            let gameMonetize = await this.activateGameMonetize(adsPlugin, gameManager);
            this.assert.ok(gameMonetize instanceof GameMonetize);
            this.assert.strictEqual(gameMonetize.sdk, gameManager.window.sdk);
            this.assert.strictEqual(gameManager.appendedScripts.length, 1);
            await gameManager.window.SDK_OPTIONS.onEvent({name: 'CONTENT_PAUSE_REQUESTED'});
            this.assert.strictEqual(gameMonetize.eventVideoAdsPlayer.isPlayingAd, true);
            await gameManager.window.SDK_OPTIONS.onEvent({name: 'SDK_GAME_START'});
            this.assert.strictEqual(gameMonetize.eventVideoAdsPlayer.isPlayingAd, false);
            this.assert.deepStrictEqual(gameManager.muteStates, [[true, true], [false, false]]);
        });
    }

    async testASecondActivationStartsNoSecondGameMonetize()
    {
        await this.test('a second activation starts no second GameMonetize provider and its SDK events keep reaching the started one', async () => {
            let gameManager = this.createGameMonetizeGameManager('game-1');
            let adsPlugin = this.preloadPlugin(gameManager);
            let startedProvider = await this.activateGameMonetize(adsPlugin, gameManager);
            adsPlugin.setup({gameManager, events: gameManager.events});
            await gameManager.events.emit('reldens.beforeCreateEngine');
            await gameManager.window.SDK_OPTIONS.onEvent({name: 'CONTENT_PAUSE_REQUESTED'});
            this.assert.deepStrictEqual(
                [
                    gameManager.appendedScripts.length,
                    adsPlugin.activeProviders.gameMonetize.service === startedProvider,
                    startedProvider.eventVideoAdsPlayer.isPlayingAd,
                    gameManager.muteStates
                ],
                [1, true, true, [[true, true]]]
            );
        });
    }

    async testGameMonetizeWithoutGameIdSetsNoOptions()
    {
        await this.test('a GameMonetize provider without game ID gets its script appended without SDK options', async () => {
            let gameManager = this.createGameMonetizeGameManager('');
            this.preloadPlugin(gameManager);
            this.assert.deepStrictEqual(gameManager.gameIdsOnAppend, [false]);
            this.assert.strictEqual(sc.hasOwn(gameManager.window, 'SDK_OPTIONS'), false);
        });
    }

    async testSdkNotRequiredNeverHidesTheLogin()
    {
        await this.test('an SDK not required that fails to load never hides the login', async () => {
            let gameManager = this.createGameManager({sdkRequired: false, providers: {
                providerOne: {enabled: 1, sdkUrl: 'https://sdk.test/one.js'}
            }});
            this.preloadPlugin(gameManager);
            this.assert.deepStrictEqual(gameManager.appendedScripts[0].listeners, {});
            this.assert.deepStrictEqual(gameManager.formsContainer.hiddenClasses, []);
        });
    }

}

module.exports.TestAdsSdkPreload = TestAdsSdkPreload;
