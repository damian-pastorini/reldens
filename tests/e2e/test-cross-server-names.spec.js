/**
 *
 * Reldens - Test Cross Server Names
 *
 * Tests the usernames, emails and player names kept unique between servers with their own database: the signed check
 * routes rejecting a request without a valid token, and with a run where server-2 has its own database and every
 * server lists the others (crossServerNamesCheck in the run config, see the e2e testing guide) a username, an email and
 * a player name taken on server-1 are rejected on server-2 (each taken username or email emits one server-2
 * "reldens.registrationTakenOnAnotherServer" and no other rejected registration event, ISSUE #587), a guest on server-2
 * can not take a registered
 * player name of server-1, and the same username or player name sent to both servers at the same time is stored only
 * once (the server-1 users or players create held, so the server-2 request always comes while server-1 holds the
 * name), also the name "__proto__" the names holds must keep like any other name (ISSUE #546, PR #385 review comment
 * 4744113050).
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { CharacterCreation } = require('./helpers/character-creation');
const { DirectFormSubmit } = require('./helpers/direct-form-submit');
const { E2eSeedAndRestoreApi } = require('./helpers/e2e-seed-and-restore-api');
const { E2eServerInstances } = require('./helpers/e2e-server-instances');
const { Login } = require('./helpers/login');
const { SecurityApi } = require('./helpers/security-api');
const { ServerEventsApi } = require('./helpers/server-events-api');
const { Selectors } = require('./selectors');
const { GameConst } = require('../../lib/game/constants');
const { sc } = require('@reldens/utils');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestCrossServerNames
{

    static SKIP_REASON = 'Needs a run with crossServerNamesCheck and server-2 on its own database (e2e testing guide)';
    static uniqueValuesCount = 0;
    static PROTOTYPE_NAME = '__proto__';
    static HELD_CREATE_MS = 2000;

    static isOwnDatabasesRun(gameConfig)
    {
        let secondServerDbName = sc.get(sc.get(sc.get(gameConfig, 'servers', {}), 'server-2', {}), 'dbName', '');
        if('' === secondServerDbName){
            return false;
        }
        return true === sc.get(gameConfig, 'crossServerNamesCheck', false) && gameConfig.dbName !== secondServerDbName;
    }

    static createUniqueValue(prefix)
    {
        TestCrossServerNames.uniqueValuesCount++;
        return prefix+Date.now().toString(36)+TestCrossServerNames.uniqueValuesCount;
    }

    static async openSecondServerPage(page, gameConfig)
    {
        let secondServerPage = (await Login.openClientPage(
            page,
            E2eServerInstances.forServer(gameConfig, 'server-2')
        )).clientPage;
        await DirectFormSubmit.openPage(secondServerPage);
        return secondServerPage;
    }

    static async countRowsOnBothServers(gameConfig, entityKey, filters)
    {
        return (await E2eSeedAndRestoreApi.loadRows(gameConfig, entityKey, filters)).length
            + (await E2eSeedAndRestoreApi.loadRows(
                E2eServerInstances.forServer(gameConfig, 'server-2'),
                entityKey,
                filters
            )).length;
    }

    static async registerOnPage(page, username, email, longRun)
    {
        await DirectFormSubmit.submit(page, DirectFormSubmit.createRegistration(username, email, DirectFormSubmit.VALID_PASSWORD), true);
        await DirectFormSubmit.expectPlayerSelection(page, longRun, 'Registered '+username);
    }

    static async runCheckRoutesTokenTest(gameConfig)
    {
        for(let checkRoute of [GameConst.ROUTE_PATHS.CHECK_PLAYER_NAME, GameConst.ROUTE_PATHS.CHECK_USER_NAME]){
            await TestCrossServerNames.expectRouteRejectsUnsignedChecks(gameConfig, checkRoute);
        }
    }

    static async expectRouteRejectsUnsignedChecks(gameConfig, checkRoute)
    {
        let forgedCheck = {
            action: GameConst.NAMES_CHECK.CHECK_ACTION,
            targetId: 'h'.repeat(GameConst.NAMES_CHECK.HOLD_ID_LENGTH),
            payload: sc.toJsonString({values: ['e2e-name']}),
            nonce: 'e2e-nonce'
        };
        for(let checkBody of [{}, Object.assign({token: '1.bad'}, forgedCheck), forgedCheck]){
            expect(
                await SecurityApi.request(gameConfig, 'POST', checkRoute, checkBody),
                checkRoute+' '+sc.toJsonString(checkBody)
            ).toEqual({isSuccess: false});
        }
    }

    static async runTakenUserValuesTest(page, gameConfig, longRun, e2eGroup)
    {
        let username = TestCrossServerNames.createUniqueValue('e2eu');
        let email = username+'@yourgame.com';
        await TestCrossServerNames.registerOnPage(page, username, email, longRun);
        let secondServerContext = {gameConfig: E2eServerInstances.forServer(gameConfig, 'server-2'), e2eGroup};
        await ServerEventsApi.record(secondServerContext, DirectFormSubmit.REJECTED_REGISTRATION_EVENTS);
        let secondServerPage = await TestCrossServerNames.openSecondServerPage(page, gameConfig);
        let takenCases = [
            {label: 'Username taken on server-1', username, email: TestCrossServerNames.createUniqueValue('e2ee')+'@yourgame.com'},
            {label: 'Email taken on server-1', username: TestCrossServerNames.createUniqueValue('e2eu'), email}
        ];
        for(let takenCase of takenCases){
            await DirectFormSubmit.submit(
                secondServerPage,
                DirectFormSubmit.createRegistration(takenCase.username, takenCase.email, DirectFormSubmit.VALID_PASSWORD),
                true
            );
            await DirectFormSubmit.expectFormError(
                secondServerPage,
                Selectors.registerResponse.error,
                longRun,
                takenCase.label
            );
            expect(
                await TestCrossServerNames.countRowsOnBothServers(gameConfig, 'users', {username: takenCase.username}),
                takenCase.label
            ).toBe(takenCase.username === username ? 1 : 0);
            await DirectFormSubmit.expectRejectedRegistrationEvents(
                secondServerContext,
                takenCase.username,
                DirectFormSubmit.TAKEN_ON_ANOTHER_SERVER_EVENT,
                1,
                false
            );
        }
    }

    static async runTakenPlayerNameTest(page, gameConfig, longRun)
    {
        let playerName = CharacterCreation.createPlayerName();
        await CharacterCreation.loginToCreation(page, gameConfig, longRun);
        await CharacterCreation.submitCreateForm(page, playerName);
        await CharacterCreation.waitForGameStart(page, longRun);
        let secondServerPage = await TestCrossServerNames.openSecondServerPage(page, gameConfig);
        let username = TestCrossServerNames.createUniqueValue('e2eu');
        await TestCrossServerNames.registerOnPage(secondServerPage, username, username+'@yourgame.com', longRun);
        await CharacterCreation.submitCreateForm(secondServerPage, playerName);
        await CharacterCreation.expectCreateError(secondServerPage, CharacterCreation.NAME_UNAVAILABLE_MESSAGE, longRun);
        let guestPage = await TestCrossServerNames.openSecondServerPage(page, gameConfig);
        await DirectFormSubmit.enterGuestToCreation(guestPage, longRun);
        await CharacterCreation.submitCreateForm(guestPage, playerName);
        await CharacterCreation.expectCreateError(guestPage, CharacterCreation.NAME_UNAVAILABLE_MESSAGE, longRun);
        expect(await TestCrossServerNames.countRowsOnBothServers(gameConfig, 'players', {name: playerName})).toBe(1);
    }

    static async submitWhileFirstCreateHeld(gameConfig, e2eGroup, entityKey, submits)
    {
        let held = await SecurityApi.request(gameConfig, 'POST', '/api/e2e/live-objects/entity-method-override', {
            group: e2eGroup,
            entityKey,
            methodKey: 'create',
            delayMs: TestCrossServerNames.HELD_CREATE_MS
        });
        expect(held.methodKey, 'The server-1 '+entityKey+' create is held: '+held.error).toBe('create');
        await submits[0]();
        await expect.poll(
            async () => (await SecurityApi.request(
                gameConfig,
                'GET',
                '/api/e2e/live-objects/room-method-failures?callsKey=entity.'+entityKey+'&methodKey=create'
            )).called,
            {message: 'Server-1 holds the name while its '+entityKey+' create waits', timeout: TestCrossServerNames.HELD_CREATE_MS}
        ).toBe(1);
        await submits[1]();
    }

    static async runSameUsernameAtTheSameTimeTest(page, gameConfig, e2eGroup, username = TestCrossServerNames.createUniqueValue('e2eu'))
    {
        let secondServerPage = await TestCrossServerNames.openSecondServerPage(page, gameConfig);
        let registrationPages = [page, secondServerPage];
        for(let registrationPage of registrationPages){
            await DirectFormSubmit.openPage(registrationPage);
        }
        await TestCrossServerNames.submitWhileFirstCreateHeld(gameConfig, e2eGroup, 'users', registrationPages.map(
            (registrationPage, pageIndex) => () => DirectFormSubmit.startGame(
                registrationPage,
                DirectFormSubmit.createRegistration(username, username+pageIndex+'@yourgame.com', DirectFormSubmit.VALID_PASSWORD),
                true
            )
        ));
        await TestCrossServerNames.expectStoredOnce(page, gameConfig, 'users', {username});
    }

    static async runSamePlayerNameAtTheSameTimeTest(page, gameConfig, e2eGroup, longRun, playerName = CharacterCreation.createPlayerName())
    {
        let secondServerPage = await TestCrossServerNames.openSecondServerPage(page, gameConfig);
        let username = TestCrossServerNames.createUniqueValue('e2eu');
        await TestCrossServerNames.registerOnPage(secondServerPage, username, username+'@yourgame.com', longRun);
        await CharacterCreation.loginToCreation(page, gameConfig, longRun);
        let creationPages = [page, secondServerPage];
        for(let creationPage of creationPages){
            await creationPage.locator(Selectors.characterSelect.newPlayerName).fill(playerName);
        }
        await TestCrossServerNames.submitWhileFirstCreateHeld(gameConfig, e2eGroup, 'players', creationPages.map(
            (creationPage) => () => creationPage.click(Selectors.characterSelect.createSubmit)
        ));
        await TestCrossServerNames.expectStoredOnce(page, gameConfig, 'players', {name: playerName});
    }

    static async countRowsByServer(gameConfig, entityKey, filters)
    {
        return [
            (await E2eSeedAndRestoreApi.loadRows(gameConfig, entityKey, filters)).length,
            (await E2eSeedAndRestoreApi.loadRows(E2eServerInstances.forServer(gameConfig, 'server-2'), entityKey, filters)).length
        ];
    }

    static async expectStoredOnce(page, gameConfig, entityKey, filters)
    {
        await expect.poll(
            async () => await TestCrossServerNames.countRowsByServer(gameConfig, entityKey, filters),
            {message: 'Stored by server-1 that holds it first', timeout: 10000}
        ).toEqual([1, 0]);
        await page.waitForTimeout(CharacterCreation.NOTHING_SENT_WAIT_MS);
        expect(
            await TestCrossServerNames.countRowsByServer(gameConfig, entityKey, filters),
            'Server-2 that sent the same value while server-1 held it stores nothing'
        ).toEqual([1, 0]);
    }

    static run()
    {
        test.describe('Cross Server Names', () => {
            test('the names check routes reject the requests without a valid signed token', async ({ gameConfig }) => {
                await TestCrossServerNames.runCheckRoutesTokenTest(gameConfig);
            });
            test('username and email taken on server-1 are rejected on server-2', async ({ page, gameConfig, longRun, e2eGroup }) => {
                test.skip(!TestCrossServerNames.isOwnDatabasesRun(gameConfig), TestCrossServerNames.SKIP_REASON);
                await TestCrossServerNames.runTakenUserValuesTest(page, gameConfig, longRun, e2eGroup);
            });
            test('player name taken on server-1 is rejected for a user and a guest on server-2', async ({ page, gameConfig, longRun }) => {
                test.skip(!TestCrossServerNames.isOwnDatabasesRun(gameConfig), TestCrossServerNames.SKIP_REASON);
                await TestCrossServerNames.runTakenPlayerNameTest(page, gameConfig, longRun);
            });
            test('same username registered on both servers at the same time is stored once', async ({ page, gameConfig, e2eGroup }) => {
                test.skip(!TestCrossServerNames.isOwnDatabasesRun(gameConfig), TestCrossServerNames.SKIP_REASON);
                await TestCrossServerNames.runSameUsernameAtTheSameTimeTest(page, gameConfig, e2eGroup);
            });
            test('same player name created on both servers at the same time is stored once', async ({ page, gameConfig, e2eGroup, longRun }) => {
                test.skip(!TestCrossServerNames.isOwnDatabasesRun(gameConfig), TestCrossServerNames.SKIP_REASON);
                await TestCrossServerNames.runSamePlayerNameAtTheSameTimeTest(page, gameConfig, e2eGroup, longRun);
            });
            test('the username __proto__ registered on both servers at the same time is stored once', async ({ page, gameConfig, e2eGroup }) => {
                test.skip(!TestCrossServerNames.isOwnDatabasesRun(gameConfig), TestCrossServerNames.SKIP_REASON);
                await TestCrossServerNames.runSameUsernameAtTheSameTimeTest(page, gameConfig, e2eGroup, TestCrossServerNames.PROTOTYPE_NAME);
            });
            test('the player name __proto__ created on both servers at the same time is stored once', async ({ page, gameConfig, e2eGroup, longRun }) => {
                test.skip(!TestCrossServerNames.isOwnDatabasesRun(gameConfig), TestCrossServerNames.SKIP_REASON);
                await TestCrossServerNames.runSamePlayerNameAtTheSameTimeTest(
                    page,
                    gameConfig,
                    e2eGroup,
                    longRun,
                    TestCrossServerNames.PROTOTYPE_NAME
                );
            });
        });
    }

}

TestCrossServerNames.run();
