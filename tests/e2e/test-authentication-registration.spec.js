/**
 *
 * Reldens - Test Authentication Registration
 *
 * Tests the values the server accepts on the registration and the login, sent directly through the game manager as a
 * modified client would do it: the invalid usernames, emails (malformed, with the markup characters or a quote of
 * tests/fixtures/markup-injection-payloads.json, too long or not a string) and passwords are rejected and create
 * nothing, the email already in use is rejected and counted, an existing username goes through the login path, the
 * exact limits are accepted, and the login handles metacharacters, oversized values, another letter case and an empty
 * password. The limits come from the stored config. Each invalid username or email emits
 * "reldens.registrationInvalidUsernameOrEmail" once and each email in use "reldens.registrationEmailInUse" once (with the
 * user of that email), the invalid password and the number username (refused by the login request before the
 * registration runs) none of the rejected registration events (ISSUE #587).
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { DirectFormSubmit } = require('./helpers/direct-form-submit');
const { Login } = require('./helpers/login');
const { E2eSeedAndRestoreApi } = require('./helpers/e2e-seed-and-restore-api');
const { SecurityApi } = require('./helpers/security-api');
const { ServerEventsApi } = require('./helpers/server-events-api');
const { Selectors } = require('./selectors');
const MarkupInjectionPayloads = require('../fixtures/markup-injection-payloads.json');
const { sc } = require('@reldens/utils');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestAuthenticationRegistration
{

    static async fetchLimits(gameConfig)
    {
        let limits = {};
        limits.usernameMinimum = Number(await E2eSeedAndRestoreApi.fetchConfigValue(gameConfig, 'server/security/registration/usernameMinimumLength'));
        limits.usernameMaximum = Number(await E2eSeedAndRestoreApi.fetchConfigValue(gameConfig, 'server/security/registration/usernameMaximumLength'));
        limits.emailMaximum = Number(await E2eSeedAndRestoreApi.fetchConfigValue(gameConfig, 'server/security/registration/emailMaximumLength'));
        limits.passwordMaximum = Number(await E2eSeedAndRestoreApi.fetchConfigValue(gameConfig, 'server/security/passwordMaximumLength'));
        limits.passwordMinimum = Number(await E2eSeedAndRestoreApi.fetchConfigValue(gameConfig, 'client/players/password/minimumLength'));
        return limits;
    }

    static createInvalidCases(limits)
    {
        let uniqueName = DirectFormSubmit.createUniqueName();
        let validValues = {
            username: uniqueName,
            email: uniqueName+'@yourgame.com',
            password: DirectFormSubmit.VALID_PASSWORD,
            invalidParamsEmits: 1
        };
        let invalidCases = [
            {...validValues, label: 'short username', username: 'x'.repeat(limits.usernameMinimum - 1)},
            {...validValues, label: 'long username', username: 'x'.repeat(limits.usernameMaximum + 1)},
            {...validValues, label: 'invalid characters', username: uniqueName+' !'},
            {...validValues, label: 'malformed email', email: 'not-an-email'},
            {...validValues, label: 'long email', email: 'x'.repeat(limits.emailMaximum)+'@yourgame.com'},
            {
                ...validValues,
                label: 'long password',
                password: 'x'.repeat(limits.passwordMaximum + 1),
                invalidParamsEmits: 0
            },
            {...validValues, label: 'number username', username: 12345, invalidParamsEmits: 0},
            {...validValues, label: 'number email', email: 12345}
        ];
        for(let email of [MarkupInjectionPayloads.emailWithMarkup, MarkupInjectionPayloads.emailWithQuote]){
            invalidCases.push({...validValues, label: 'email '+email, email});
        }
        return invalidCases;
    }

    static async runInvalidValuesTest(context)
    {
        let gameConfig = context.gameConfig;
        await ServerEventsApi.record(context, DirectFormSubmit.REJECTED_REGISTRATION_EVENTS);
        let invalidCases = TestAuthenticationRegistration.createInvalidCases(
            await TestAuthenticationRegistration.fetchLimits(gameConfig)
        );
        let emitsByUsername = {};
        for(let invalidCase of invalidCases){
            let username = invalidCase.username;
            await DirectFormSubmit.submitRejectedRegistration(
                context,
                DirectFormSubmit.createRegistration(username, invalidCase.email, invalidCase.password),
                invalidCase.label
            );
            expect(
                await E2eSeedAndRestoreApi.loadRows(gameConfig, 'users', {email: String(invalidCase.email)}),
                invalidCase.label+' must create nothing'
            ).toEqual([]);
            emitsByUsername[username] = sc.get(emitsByUsername, username, 0) + invalidCase.invalidParamsEmits;
            await DirectFormSubmit.expectRejectedRegistrationEvents(
                context,
                username,
                DirectFormSubmit.INVALID_USERNAME_OR_EMAIL_EVENT,
                emitsByUsername[username],
                false
            );
        }
        await context.screenshots.capture(context.page, 'invalid-registration-values');
    }

    static async runEmailInUseTest(context)
    {
        let gameConfig = context.gameConfig;
        await ServerEventsApi.record(context, DirectFormSubmit.REJECTED_REGISTRATION_EVENTS);
        let storedUser = (await E2eSeedAndRestoreApi.loadRows(
            gameConfig,
            'users',
            {email: gameConfig.adminUser}
        )).shift();
        for(let email of [gameConfig.adminUser, gameConfig.adminUser.toUpperCase()]){
            let username = DirectFormSubmit.createUniqueName();
            await DirectFormSubmit.submitRejectedRegistration(
                context,
                DirectFormSubmit.createRegistration(username, email, DirectFormSubmit.VALID_PASSWORD),
                email
            );
            expect(await E2eSeedAndRestoreApi.loadRows(gameConfig, 'users', {username}), email).toEqual([]);
            expect(
                (await SecurityApi.fetchIdentityState(gameConfig, username)).hits,
                'The attempt must count as a failed login'
            ).toBe(1);
            await DirectFormSubmit.expectRejectedRegistrationEvents(
                context,
                username,
                DirectFormSubmit.EMAIL_IN_USE_EVENT,
                1,
                'username:'+storedUser.username
            );
        }
        await context.screenshots.capture(context.page, 'registration-email-in-use');
    }

    static async runExistingUsernameTest(page, screenshots, gameConfig, longRun)
    {
        let usernameFilter = {username: gameConfig.e2eUsername};
        let storedUser = (await E2eSeedAndRestoreApi.loadRows(gameConfig, 'users', usernameFilter)).shift();
        let newEmail = DirectFormSubmit.createUniqueName()+'@yourgame.com';
        await DirectFormSubmit.submit(
            page,
            DirectFormSubmit.createRegistration(gameConfig.e2eUsername, newEmail, 'e2e-wrong-password'),
            true
        );
        await DirectFormSubmit.expectFormError(page, Selectors.registerResponse.error, longRun, 'Wrong password');
        await DirectFormSubmit.submit(
            page,
            DirectFormSubmit.createRegistration(gameConfig.e2eUsername, newEmail, gameConfig.e2ePassword),
            true
        );
        await DirectFormSubmit.expectPlayerSelection(page, longRun, 'The correct password logs into the account');
        let loggedUser = (await E2eSeedAndRestoreApi.loadRows(gameConfig, 'users', usernameFilter)).shift();
        expect(loggedUser, 'Only the login counters must change').toEqual({
            ...storedUser,
            updated_at: loggedUser.updated_at,
            login_count: Number(storedUser.login_count) + 1
        });
        expect(await E2eSeedAndRestoreApi.loadRows(gameConfig, 'users', {email: newEmail}), 'No account must be created').toEqual([]);
        await screenshots.capture(page, 'registration-existing-username');
    }

    static async runExactLimitsTest(page, screenshots, gameConfig, longRun)
    {
        let limits = await TestAuthenticationRegistration.fetchLimits(gameConfig);
        let uniqueName = DirectFormSubmit.createUniqueName();
        let exactCases = [
            {username: uniqueName.slice(-limits.usernameMinimum), password: DirectFormSubmit.VALID_PASSWORD},
            {username: uniqueName.padEnd(limits.usernameMaximum, 'x'), password: 'p'.repeat(limits.passwordMinimum)},
            {username: uniqueName+'max', password: 'p'.repeat(limits.passwordMaximum)}
        ];
        for(let exactCase of exactCases){
            let email = exactCase.username+'@yourgame.com';
            await DirectFormSubmit.submit(
                page,
                DirectFormSubmit.createRegistration(exactCase.username, email, exactCase.password),
                true
            );
            await DirectFormSubmit.expectPlayerSelection(page, longRun, exactCase.username);
            expect((await E2eSeedAndRestoreApi.loadRows(gameConfig, 'users', {email})).length, exactCase.username).toBe(1);
        }
        await screenshots.capture(page, 'registration-exact-limits');
    }

    static async runLoginValuesTest(page, screenshots, gameConfig, longRun)
    {
        let rejectedLogins = [
            {label: 'SQL metacharacters', username: "' OR '1'='1' -- ", password: 'e2e'},
            {label: 'oversized username', username: 'x'.repeat(5000), password: 'e2e'},
            {label: 'empty password', username: gameConfig.e2eUsername, password: ''}
        ];
        for(let rejectedLogin of rejectedLogins){
            await DirectFormSubmit.submit(page, {
                formId: DirectFormSubmit.LOGIN_FORM_ID,
                username: rejectedLogin.username,
                password: rejectedLogin.password
            }, false);
            await DirectFormSubmit.expectFormError(page, Selectors.login.error, longRun, rejectedLogin.label);
        }
        await DirectFormSubmit.submit(page, {
            formId: DirectFormSubmit.LOGIN_FORM_ID,
            username: gameConfig.e2eUsername.toUpperCase(),
            password: gameConfig.e2ePassword
        }, false);
        await DirectFormSubmit.expectPlayerSelection(page, longRun, 'Another letter case');
        await screenshots.capture(page, 'login-direct-values');
    }

    static async runNewAccountLoginTest(page, screenshots, gameConfig, longRun)
    {
        let username = DirectFormSubmit.createUniqueName();
        await DirectFormSubmit.submit(
            page,
            DirectFormSubmit.createRegistration(
                username,
                username+'@yourgame.com',
                DirectFormSubmit.VALID_PASSWORD
            ),
            true
        );
        await DirectFormSubmit.expectPlayerSelection(page, longRun, 'The new account');
        await Login.loginToSelection(page, username, DirectFormSubmit.VALID_PASSWORD, longRun);
        await screenshots.capture(page, 'new-account-logged-in-again');
    }

    static run()
    {
        test.describe('Authentication Registration', () => {
            test('invalid registration values are rejected by the server', async ({ page, screenshots, gameConfig, longRun, e2eGroup }) => {
                await TestAuthenticationRegistration.runInvalidValuesTest(
                    {page, screenshots, gameConfig, longRun, e2eGroup}
                );
            });
            test('registration with an email in use is rejected and counted', async ({ page, screenshots, gameConfig, longRun, e2eGroup }) => {
                await TestAuthenticationRegistration.runEmailInUseTest(
                    {page, screenshots, gameConfig, longRun, e2eGroup}
                );
            });
            test('registration with an existing username goes through the login path', async ({ page, screenshots, gameConfig, longRun }) => {
                await TestAuthenticationRegistration.runExistingUsernameTest(page, screenshots, gameConfig, longRun);
            });
            test('registration accepts the exact limits', async ({ page, screenshots, gameConfig, longRun }) => {
                await TestAuthenticationRegistration.runExactLimitsTest(page, screenshots, gameConfig, longRun);
            });
            test('login handles the direct values', async ({ page, screenshots, gameConfig, longRun }) => {
                await TestAuthenticationRegistration.runLoginValuesTest(page, screenshots, gameConfig, longRun);
            });
            test('new account logs in again with its credentials', async ({ page, screenshots, gameConfig, longRun }) => {
                await TestAuthenticationRegistration.runNewAccountLoginTest(page, screenshots, gameConfig, longRun);
            });
        });
    }

}

TestAuthenticationRegistration.run();
