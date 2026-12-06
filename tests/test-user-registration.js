/**
 *
 * Reldens - Test User Registration
 *
 */

const { BaseTest } = require('./base-test');
const { UserRegistrationBuilder } = require('./fixtures/user-registration-builder');
const { UsersConst } = require('../lib/users/constants');
const { Encryptor } = require('@reldens/server-utils');
const MarkupInjectionPayloads = require('./fixtures/markup-injection-payloads.json');

class TestUserRegistration extends BaseTest
{

    constructor(config)
    {
        super(config);
        this.registrationBuilder = new UserRegistrationBuilder();
    }

    async testAUsernameOrEmailUsedOnAnotherServerIsRejected()
    {
        await this.test('a username or email used or held on another server rejects the registration', async () => {
            let registrationSetup = this.registrationBuilder.createRegistrationSetup([], 10);
            registrationSetup.isFreeOnOtherServers = false;
            let registrationResult = await this.registrationBuilder.processRegistrations(
                registrationSetup,
                [{username: 'player', email: 'player@test.com', password: 'secret'}]
            );
            this.assert.strictEqual(registrationResult, registrationSetup.invalidResult);
            this.assert.deepStrictEqual(registrationSetup.heldValues, ['player', 'player@test.com']);
            this.assert.deepStrictEqual(registrationSetup.releasedValues, []);
            this.assert.strictEqual(registrationSetup.createdUsers.length, 0);
            this.assertRejectedRegistrationEvent(
                registrationSetup,
                'reldens.registrationTakenOnAnotherServer',
                [],
                'player',
                'player@test.com'
            );
        });
    }

    assertRejectedRegistrationEvent(registrationSetup, eventName, loadedUsers, username, email)
    {
        this.assert.deepStrictEqual(registrationSetup.emittedSyncData, [[
            eventName,
            registrationSetup.userRegistration,
            ...loadedUsers,
            {isNewUser: true, username, email, password: 'secret'},
            registrationSetup.invalidResult
        ]]);
    }

    async testTheHeldUsernameAndEmailAreReleasedAfterTheStore()
    {
        await this.test('the username and email held on the other servers are released after the user is stored', async () => {
            let registrationSetup = this.registrationBuilder.createRegistrationSetup([], 10);
            await this.registrationBuilder.processRegistrations(
                registrationSetup,
                [{username: 'player', email: 'player@test.com', password: 'secret'}]
            );
            this.assert.strictEqual(registrationSetup.createdUsers.length, 1);
            this.assert.deepStrictEqual(registrationSetup.heldValues, ['player', 'player@test.com']);
            this.assert.deepStrictEqual(registrationSetup.releasedValues, ['player', 'player@test.com']);
        });
    }

    async testTheHeldValuesAreReleasedWhenTheStoreFails()
    {
        await this.test('the username and email held on the other servers are released when the store fails', async () => {
            let registrationSetup = this.registrationBuilder.createRegistrationSetup([], 10);
            let storeError = new Error('User insert failed.');
            registrationSetup.userRegistration.usersManager.createUser = async () => {
                throw storeError;
            };
            await this.registrationBuilder.processRegistrations(
                registrationSetup,
                [{username: 'player', email: 'player@test.com', password: 'secret'}]
            );
            this.assert.deepStrictEqual(registrationSetup.releasedValues, ['player', 'player@test.com']);
            this.assert.strictEqual(registrationSetup.emittedEvents.pop(), 'reldens.createNewUserError');
        });
    }

    async testTheRejectedRegistrationsAndTheGuestsAreNotCheckedOnTheOtherServers()
    {
        await this.test('the registrations rejected before the check and the guests are never sent to the other servers', async () => {
            let registrationSetup = this.registrationBuilder.createRegistrationSetup(['taken@test.com'], 10);
            await this.registrationBuilder.processRegistrations(registrationSetup, [
                {username: 'taken', email: 'taken@test.com', password: 'secret'},
                {username: 'player', email: 'player@test.com', password: 'ab'}
            ]);
            await this.registrationBuilder.processGuests(registrationSetup, [{isGuest: true, isNewUser: true}]);
            this.assert.deepStrictEqual(registrationSetup.heldValues, []);
            this.assert.strictEqual(registrationSetup.createdUsers.length, 1);
        });
    }

    async testTheRegisteredEmailIsRejectedAsALoginFailure()
    {
        await this.test('an already registered email is rejected and counted as a login failure', async () => {
            let registrationSetup = this.registrationBuilder.createRegistrationSetup(['taken@test.com'], 10);
            let registrationResult = await this.registrationBuilder.processRegistrations(
                registrationSetup,
                [{username: 'taken', email: 'taken@test.com', password: 'secret'}]
            );
            let loginAttempts = registrationSetup.userRegistration.loginAttempts;
            this.assert.strictEqual(registrationResult, registrationSetup.invalidResult);
            this.assert.strictEqual(registrationSetup.createdUsers.length, 0);
            this.assert.strictEqual(loginAttempts.isLoginBlocked('taken', '', registrationSetup.now), true);
            let registeredUser = {id: 1, email: 'taken@test.com'};
            this.assertRejectedRegistrationEvent(
                registrationSetup,
                'reldens.registrationEmailInUse',
                [registeredUser],
                'taken',
                'taken@test.com'
            );
        });
    }

    async testTheRegistrationsAboveTheLimitPerAddressAreRejected()
    {
        await this.test('the registrations above the limit per address are rejected', async () => {
            let registrationSetup = this.registrationBuilder.createRegistrationSetup([], 1);
            let registrationResult = await this.registrationBuilder.processRegistrations(registrationSetup, [
                {username: 'first', email: 'first@test.com', password: 'secret'},
                {username: 'second', email: 'second@test.com', password: 'secret'}
            ]);
            this.assert.strictEqual(registrationResult, registrationSetup.invalidResult);
            this.assert.strictEqual(registrationSetup.createdUsers.length, 1);
            this.assert.strictEqual([...registrationSetup.createdUsers].shift().role_id, 1);
        });
    }

    async testThePasswordShorterThanThePolicyIsRejected()
    {
        await this.test('a registration password shorter than the policy minimum is rejected', async () => {
            let registrationSetup = this.registrationBuilder.createRegistrationSetup([], 10);
            let registrationResult = await this.registrationBuilder.processRegistrations(
                registrationSetup,
                [{username: 'player', email: 'player@test.com', password: 'ab'}]
            );
            this.assert.strictEqual(registrationResult, registrationSetup.invalidResult);
            this.assert.strictEqual(registrationSetup.createdUsers.length, 0);
            this.assert.deepStrictEqual(registrationSetup.emittedEvents, ['reldens.registrationInvalidPassword']);
        });
    }

    async testTheGuestGetsGeneratedCredentialsWithTheGuestsDomainAndRole()
    {
        await this.test('the guest account gets generated credentials with the guests domain and role', async () => {
            let registrationSetup = this.registrationBuilder.createRegistrationSetup([], 10);
            let guestData = {username: 'My Name!', isGuest: true, isNewUser: true};
            await this.registrationBuilder.processGuests(registrationSetup, [guestData]);
            let createdGuest = [...registrationSetup.createdUsers].shift();
            this.assert.strictEqual(createdGuest.username.startsWith('guest-'), true);
            this.assert.strictEqual(createdGuest.username.endsWith('-MyName'), true);
            this.assert.strictEqual(createdGuest.email, createdGuest.username+'@guest.test');
            this.assert.strictEqual(createdGuest.role_id, 2);
            this.assert.strictEqual(await Encryptor.validatePassword(guestData.password, createdGuest.password), true);
        });
    }

    async testTheGuestPasswordIsASecureRandomToken()
    {
        await this.test('the guest password is a 16 characters base64url token that changes on each guest', async () => {
            let registrationSetup = this.registrationBuilder.createRegistrationSetup([], 10);
            let firstGuest = {isGuest: true, isNewUser: true};
            let secondGuest = {isGuest: true, isNewUser: true};
            await this.registrationBuilder.processGuests(registrationSetup, [firstGuest, secondGuest]);
            this.assert.match(firstGuest.password, /^[A-Za-z0-9_-]{16}$/);
            this.assert.match(secondGuest.password, /^[A-Za-z0-9_-]{16}$/);
            this.assert.notStrictEqual(firstGuest.password, secondGuest.password);
        });
    }

    async testTheRegistrationIsRejectedWhenDisabled()
    {
        await this.test('a registration is rejected without creating users when the registration is disabled', async () => {
            let registrationSetup = this.registrationBuilder.createRegistrationSetup([], 10, false);
            let registrationResult = await this.registrationBuilder.processRegistrations(
                registrationSetup,
                [{username: 'player', email: 'player@test.com', password: 'secret'}]
            );
            this.assert.strictEqual(registrationResult, registrationSetup.invalidResult);
            this.assert.strictEqual(registrationSetup.createdUsers.length, 0);
        });
    }

    async testTheGuestIsRejectedWhenDisabled()
    {
        await this.test('a guest request is rejected without creating users when the guests are disabled', async () => {
            let registrationSetup = this.registrationBuilder.createRegistrationSetup([], 10, false);
            let guestResult = await this.registrationBuilder.processGuests(
                registrationSetup,
                [{isGuest: true, isNewUser: true}]
            );
            this.assert.strictEqual(guestResult, registrationSetup.invalidResult);
            this.assert.strictEqual(registrationSetup.createdUsers.length, 0);
        });
    }

    async testTheRegistrationRejectsTheInvalidUsernameEmailAndPassword()
    {
        await this.test('the registration rejects an array username, an invalid email and the long values', async () => {
            let registrationSetup = this.registrationBuilder.createRegistrationSetup([], 10);
            await this.registrationBuilder.processRegistrations(
                registrationSetup,
                [{username: 'player', email: 'not-an-email', password: 'secret'}]
            );
            this.assertRejectedRegistrationEvent(
                registrationSetup,
                'reldens.registrationInvalidUsernameOrEmail',
                [],
                'player',
                'not-an-email'
            );
            let registrationResult = await this.registrationBuilder.processRegistrations(registrationSetup, [
                {username: ['player'], email: 'player@test.com', password: 'secret'},
                {username: 'player', email: 'not-an-email', password: 'secret'},
                {username: 'p'.repeat(51), email: 'player@test.com', password: 'secret'},
                {username: 'player', email: 'player@test.com', password: 'p'.repeat(129)}
            ]);
            this.assert.strictEqual(registrationResult, registrationSetup.invalidResult);
            this.assert.strictEqual(registrationSetup.createdUsers.length, 0);
        });
    }

    async testTheRegistrationAcceptsOnlyTheStrictEmailPattern()
    {
        await this.test('the registration rejects the emails out of the strict pattern and accepts its allowed characters', async () => {
            let registrationSetup = this.registrationBuilder.createRegistrationSetup([], 10);
            let invalidEmails = [
                MarkupInjectionPayloads.emailWithMarkup,
                MarkupInjectionPayloads.emailWithQuote,
                'pla yer@test.com',
                'player@test.c',
                'player@test.123',
                'player@te_st.com'
            ];
            await this.registrationBuilder.processRegistrations(
                registrationSetup,
                invalidEmails.map((email) => ({username: 'player', email, password: 'secret'}))
            );
            this.assert.strictEqual(registrationSetup.createdUsers.length, 0);
            this.assert.deepStrictEqual(
                registrationSetup.emittedEvents,
                invalidEmails.map(() => 'reldens.registrationInvalidUsernameOrEmail')
            );
            let allowedEmail = 'first.last_9+tag%x-y@sub-domain.test.com';
            await this.registrationBuilder.processRegistrations(
                registrationSetup,
                [{username: 'player', email: allowedEmail, password: 'secret'}]
            );
            this.assert.deepStrictEqual(registrationSetup.createdUsers.map((createdUser) => createdUser.email), [allowedEmail]);
        });
    }

    async testTheCreatedUsersStoreTheirRegistrationOrigin()
    {
        await this.test('the registration, Firebase and guest accounts store their registration origin', async () => {
            let registrationSetup = this.registrationBuilder.createRegistrationSetup([], 10);
            await this.registrationBuilder.processRegistrations(registrationSetup, [
                {username: 'player', email: 'player@test.com', password: 'secret'},
                {username: 'firebase', email: 'firebase@test.com', password: 'secret', isFirebaseLogin: true}
            ]);
            await this.registrationBuilder.processGuests(registrationSetup, [{isGuest: true, isNewUser: true}]);
            this.assert.deepStrictEqual(
                registrationSetup.createdUsers.map((createdUser) => createdUser.origin),
                [UsersConst.ORIGINS.REGISTRATION, UsersConst.ORIGINS.FIREBASE, UsersConst.ORIGINS.GUEST]
            );
        });
    }

    async testTheGuestsAboveTheLimitPerAddressAreRejected()
    {
        await this.test('the guests above the limit per address are rejected', async () => {
            let registrationSetup = this.registrationBuilder.createRegistrationSetup([], 1);
            let guestResult = await this.registrationBuilder.processGuests(
                registrationSetup,
                [{isGuest: true, isNewUser: true}, {isGuest: true, isNewUser: true}]
            );
            this.assert.strictEqual(guestResult, registrationSetup.invalidResult);
            this.assert.strictEqual(registrationSetup.createdUsers.length, 1);
        });
    }

}

module.exports.TestUserRegistration = TestUserRegistration;
