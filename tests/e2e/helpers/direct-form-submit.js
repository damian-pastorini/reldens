/**
 *
 * Reldens - Direct Form Submit
 *
 * Sends the login, registration and guest requests directly through the game manager, as a modified client would do
 * it, so the values the browser forms never let through still reach the server, and asserts the shown outcome; and the
 * rejected registration events the server recorded (ServerEventsApi) for a username, each rejection with its own event
 * (ISSUE #587): "reldens.registrationInvalidUsernameOrEmail" and "reldens.registrationTakenOnAnotherServer" with the
 * user data, "reldens.registrationEmailInUse" with the loaded user and the user data (between the registration and the
 * result arguments), the expected one counted and the other two never emitted for that username.
 *
 */

const { expect } = require('@playwright/test');
const { Navigation } = require('./navigation');
const { ServerEventsApi } = require('./server-events-api');
const { TimeConstants } = require('./time-constants');
const { Selectors } = require('../selectors');

class DirectFormSubmit
{

    static REGISTER_FORM_ID = 'register-form';
    static LOGIN_FORM_ID = 'login-form';
    static GUEST_FORM_ID = 'guest-form';
    static VALID_PASSWORD = 'E2ePassword1';
    static VISIBLE_SELECTION = Selectors.characterSelect.container+':not(.hidden)';
    static INVALID_USERNAME_OR_EMAIL_EVENT = 'reldens.registrationInvalidUsernameOrEmail';
    static EMAIL_IN_USE_EVENT = 'reldens.registrationEmailInUse';
    static TAKEN_ON_ANOTHER_SERVER_EVENT = 'reldens.registrationTakenOnAnotherServer';
    static REJECTED_REGISTRATION_EVENTS = [
        DirectFormSubmit.INVALID_USERNAME_OR_EMAIL_EVENT,
        DirectFormSubmit.EMAIL_IN_USE_EVENT,
        DirectFormSubmit.TAKEN_ON_ANOTHER_SERVER_EVENT
    ];

    static createUniqueName()
    {
        return 'e2ereg'+Date.now().toString(36);
    }

    static createRegistration(username, email, password)
    {
        return {formId: DirectFormSubmit.REGISTER_FORM_ID, username, email, password, rePassword: password};
    }

    static async openPage(page)
    {
        expect(await Navigation.openPageAndWaitForNetworkIdle(page, '/'), 'Page requests must finish').toEqual([]);
    }

    static async startGame(page, formData, isNewUser)
    {
        await page.evaluate((submitData) => {
            window.reldens.startGame(submitData.formData, submitData.isNewUser);
        }, {formData, isNewUser});
    }

    static async submit(page, formData, isNewUser)
    {
        await DirectFormSubmit.openPage(page);
        await DirectFormSubmit.startGame(page, formData, isNewUser);
    }

    static async enterGuestToCreation(page, longRun)
    {
        await DirectFormSubmit.openPage(page);
        await page.click(Selectors.login.guestSubmit);
        await page.waitForSelector(Selectors.characterSelect.newPlayerName, {
            state: 'visible',
            timeout: TimeConstants.forLongRun(TimeConstants.CHARACTER_SCREEN, longRun)
        });
    }

    static async expectFormError(page, errorSelector, longRun, label)
    {
        await expect(page.locator(errorSelector), label).not.toBeEmpty({
            timeout: TimeConstants.forLongRun(TimeConstants.SERVER_RESPONSE, longRun)
        });
        await expect(page.locator(DirectFormSubmit.VISIBLE_SELECTION), label).toHaveCount(0);
    }

    static async submitRejectedRegistration(context, registration, label)
    {
        await DirectFormSubmit.submit(context.page, registration, true);
        await DirectFormSubmit.expectFormError(context.page, Selectors.registerResponse.error, context.longRun, label);
    }

    static async expectPlayerSelection(page, longRun, label)
    {
        await expect(page.locator(DirectFormSubmit.VISIBLE_SELECTION), label).toHaveCount(1, {
            timeout: TimeConstants.forLongRun(TimeConstants.CHARACTER_SCREEN, longRun)
        });
    }

    static async expectRejectedRegistrationEvents(context, username, rejectedEventName, eventsCount, loadedUser)
    {
        let userDataSummary = 'username:'+username;
        let eventArguments = loadedUser ? [loadedUser, userDataSummary] : [userDataSummary];
        await expect.poll(
            async () => (await ServerEventsApi.fetchRecordedByEvent(
                context,
                DirectFormSubmit.REJECTED_REGISTRATION_EVENTS,
                eventData => eventData.includes(userDataSummary)
            )).map(usernameEmits => usernameEmits.map(eventData => eventData.slice(1, -1))),
            {
                message: 'The registration of '+username+' emits '+rejectedEventName+' '+eventsCount
                    +' times in total and no other rejected registration event',
                timeout: TimeConstants.SERVER_RESPONSE
            }
        ).toEqual(DirectFormSubmit.REJECTED_REGISTRATION_EVENTS.map(
            eventName => new Array(rejectedEventName === eventName ? eventsCount : 0).fill(eventArguments)
        ));
    }

}

module.exports.DirectFormSubmit = DirectFormSubmit;
