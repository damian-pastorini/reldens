/**
 *
 * Reldens - UserRegistrationBuilder
 *
 * Builds the user registration setups: a UserRegistration over a real LoginAttempts (one attempt allowed) with the
 * users manager, the events and the cross server names check recording what they get (the created users, the emitted
 * event names, the sync emitted events with all their arguments, the held and released values, a release counted only
 * with the hold id its hold gave), the given registered emails, limit per address and registration and guests enabled
 * flag, and sends the registration and guest requests from one address.
 *
 */

const { UserRegistration } = require('../../lib/game/server/user-registration');
const { LoginAttempts } = require('../../lib/game/server/memory/login-attempts');
const { Encryptor } = require('@reldens/server-utils');
const { sc } = require('@reldens/utils');

class UserRegistrationBuilder
{

    createRegistrationSetup(registeredEmails, maxPerIp, isEnabled = true)
    {
        let registrationSetup = {
            createdUsers: [],
            emittedEvents: [],
            emittedSyncData: [],
            heldValues: [],
            releasedValues: [],
            isFreeOnOtherServers: true,
            invalidResult: {error: 'invalid'},
            now: Date.now()
        };
        let configValues = {
            'server/players/guestsUser/emailDomain': '@guest.test',
            'client/general/users/allowGuestUserName': true,
            'client/general/users/allowRegistration': isEnabled,
            'client/general/users/allowGuest': isEnabled,
            'server/security/registration/maxPerIp': maxPerIp,
            'server/security/guests/maxPerIp': maxPerIp
        };
        registrationSetup.userRegistration = new UserRegistration({
            config: {
                getWithoutLogs: (path, defaultValue) => sc.get(configValues, path, defaultValue),
                server: {players: {initialUser: {roleId: 1, status: 1}, guestUser: {roleId: 2}}}
            },
            usersManager: {
                loadUserByEmail: async (email) => -1 !== registeredEmails.indexOf(email) ? {id: 1, email} : false,
                createUser: async (userData) => {
                    registrationSetup.createdUsers.push(userData);
                    return Object.assign({id: 10}, userData);
                }
            },
            events: {
                emit: async (eventName) => registrationSetup.emittedEvents.push(eventName),
                emitSync: (eventName, ...eventArgs) => {
                    registrationSetup.emittedEvents.push(eventName);
                    registrationSetup.emittedSyncData.push([eventName, ...eventArgs]);
                }
            },
            passwordManager: Encryptor,
            loginAttempts: new LoginAttempts({maxAttempts: 1}),
            crossServerNamesCheck: {
                holdEverywhere: async (values) => {
                    registrationSetup.heldValues.push(...values);
                    return registrationSetup.isFreeOnOtherServers ? 'hold-'+values.join('-') : false;
                },
                release: (values, holdId) => 'hold-'+values.join('-') === holdId
                    && registrationSetup.releasedValues.push(...values)
            },
            logUserData: (userData) => ({user: {username: userData.username}})
        });
        return registrationSetup;
    }

    async processRegistrations(registrationSetup, registrationRequests)
    {
        let registrationResult = false;
        for(let registrationRequest of registrationRequests){
            registrationResult = await registrationSetup.userRegistration.processRegistrationRequest(
                Object.assign({isNewUser: true}, registrationRequest),
                '10.0.0.1',
                registrationSetup.now,
                registrationSetup.invalidResult
            );
        }
        return registrationResult;
    }

    async processGuests(registrationSetup, guestsData)
    {
        let guestResult = false;
        for(let guestData of guestsData){
            guestResult = await registrationSetup.userRegistration.processGuestRequest(
                guestData,
                '10.0.0.1',
                registrationSetup.now,
                registrationSetup.invalidResult
            );
        }
        return guestResult;
    }

}

module.exports.UserRegistrationBuilder = UserRegistrationBuilder;
