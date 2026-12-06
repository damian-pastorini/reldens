/**
 *
 * Reldens - UserRegistration
 *
 * Registers the new accounts and the guest accounts: rejects them when the registration or the guests are disabled,
 * applies the registration and guests limits per address, the username and email format and length and the password
 * policy, holds and checks the username and the email on the other servers with their own database before a
 * registration is stored (CrossServerNamesCheck), generates the guest credentials and creates the user with the
 * configured role and status. Each rejected registration emits its own event:
 * "reldens.registrationInvalidUsernameOrEmail" (registration, userData, result), "reldens.registrationEmailInUse"
 * (registration, loaded user, userData, result), "reldens.registrationInvalidPassword" (registration, userData, result)
 * and "reldens.registrationTakenOnAnotherServer" (registration, userData, result).
 *
 */

const { PasswordPolicy } = require('../../users/password-policy');
const { UsersConst } = require('../../users/constants');
const { GameConst } = require('../constants');
const { Logger, sc } = require('@reldens/utils');

/**
 * @typedef {Object} UserRegistrationProps
 * @property {ConfigManager} config
 * @property {UsersManager} usersManager
 * @property {EventsManager} events
 * @property {Encryptor} passwordManager
 * @property {LoginAttempts} loginAttempts
 * @property {CrossServerNamesCheck} crossServerNamesCheck
 * @property {function(Object<string, any>): Object<string, any>} logUserData
 */
class UserRegistration
{

    /**
     * @param {UserRegistrationProps} props
     */
    constructor(props)
    {
        /** @type {ConfigManager} */
        this.config = props.config;
        /** @type {UsersManager} */
        this.usersManager = props.usersManager;
        /** @type {EventsManager} */
        this.events = props.events;
        /** @type {Encryptor} */
        this.passwordManager = props.passwordManager;
        /** @type {LoginAttempts} */
        this.loginAttempts = props.loginAttempts;
        /** @type {CrossServerNamesCheck} */
        this.crossServerNamesCheck = props.crossServerNamesCheck;
        /** @type {function(Object<string, any>): Object<string, any>} */
        this.logUserData = props.logUserData;
        /** @type {string} */
        this.guestEmailDomain = this.config.getWithoutLogs('server/players/guestsUser/emailDomain');
        /** @type {boolean} */
        this.allowGuestUserName = this.config.getWithoutLogs('client/general/users/allowGuestUserName', false);
        /** @type {number} */
        this.passwordMinimumLength = PasswordPolicy.fetchMinimumLength(this.config);
        /** @type {number} */
        this.registrationMaxPerIp = this.config.getWithoutLogs('server/security/registration/maxPerIp', 10);
        /** @type {number} */
        this.guestsMaxPerIp = this.config.getWithoutLogs('server/security/guests/maxPerIp', 20);
        /** @type {boolean} */
        this.allowRegistration = Boolean(this.config.getWithoutLogs('client/general/users/allowRegistration', false));
        /** @type {boolean} */
        this.allowGuest = Boolean(this.config.getWithoutLogs('client/general/users/allowGuest', false));
        /** @type {number} */
        this.passwordMaximumLength = Number(this.config.getWithoutLogs('server/security/passwordMaximumLength', 128));
        /** @type {number} */
        this.usernameMinimumLength = Number(
            this.config.getWithoutLogs('server/security/registration/usernameMinimumLength', 3)
        );
        /** @type {number} */
        this.usernameMaximumLength = Number(
            this.config.getWithoutLogs('server/security/registration/usernameMaximumLength', 50)
        );
        /** @type {number} */
        this.emailMaximumLength = Number(
            this.config.getWithoutLogs('server/security/registration/emailMaximumLength', 255)
        );
        /** @type {RegExp} */
        this.usernamePattern = /^[a-zA-Z0-9_.-]+$/;
        /** @type {RegExp} */
        this.emailPattern = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
    }

    /**
     * @param {Object<string, any>} userData
     * @param {string} requestAddress
     * @param {number} now
     * @param {Object<string, any>} result
     * @returns {Promise<Object<string, any>>}
     */
    async processGuestRequest(userData, requestAddress, now, result)
    {
        if(!this.allowGuest){
            Logger.warning('Guest request rejected, guests are disabled.');
            return result;
        }
        let guestsKey = GameConst.LOGIN_ATTEMPTS_KEYS.GUESTS;
        if(this.loginAttempts.isAddressLimitReached(guestsKey, requestAddress, this.guestsMaxPerIp, now)){
            Logger.warning('Guests creation limit reached for the request address.');
            return result;
        }
        return await this.register(this.overrideWithGuestData(userData));
    }

    /**
     * @param {Object<string, any>} userData
     * @param {string} requestAddress
     * @param {number} now
     * @param {Object<string, any>} result
     * @returns {Promise<Object<string, any>>}
     */
    async processRegistrationRequest(userData, requestAddress, now, result)
    {
        if(!this.allowRegistration){
            Logger.warning('Registration request rejected, registration is disabled.');
            return result;
        }
        if(!this.isValidRegistrationData(userData)){
            Logger.info('Invalid registration username or email.', this.logUserData(userData));
            this.events.emitSync('reldens.registrationInvalidUsernameOrEmail', this, userData, result);
            return result;
        }
        let user = await this.usersManager.loadUserByEmail(userData.email);
        if(user){
            Logger.info('User already exists.', this.logUserData(userData));
            this.events.emitSync('reldens.registrationEmailInUse', this, user, userData, result);
            this.loginAttempts.registerLoginFailure(userData.username, requestAddress, now);
            return result;
        }
        let registrationKey = GameConst.LOGIN_ATTEMPTS_KEYS.REGISTRATION;
        if(this.loginAttempts.isAddressLimitReached(registrationKey, requestAddress, this.registrationMaxPerIp, now)){
            Logger.warning('Registration limit reached for the request address.');
            return result;
        }
        if(!PasswordPolicy.isValid(userData.password, this.passwordMinimumLength, this.passwordMaximumLength)){
            Logger.info('Invalid registration password.', this.logUserData(userData));
            this.events.emitSync('reldens.registrationInvalidPassword', this, userData, result);
            return result;
        }
        let userValues = [userData.username, userData.email];
        let holdId = await this.crossServerNamesCheck.holdEverywhere(userValues);
        if(!holdId){
            Logger.info('Username or email used or held on another server.', this.logUserData(userData));
            this.events.emitSync('reldens.registrationTakenOnAnotherServer', this, userData, result);
            return result;
        }
        let registrationResult = await this.register(userData);
        await this.crossServerNamesCheck.release(userValues, holdId);
        return registrationResult;
    }

    /**
     * @param {Object<string, any>} userData
     * @returns {boolean}
     */
    isValidRegistrationData(userData)
    {
        if(!sc.isString(userData.username)){
            return false;
        }
        if(!sc.isString(userData.email)){
            return false;
        }
        if(this.usernameMinimumLength > userData.username.length){
            return false;
        }
        if(this.usernameMaximumLength < userData.username.length){
            return false;
        }
        if(!this.usernamePattern.test(userData.username)){
            return false;
        }
        if(this.emailMaximumLength < userData.email.length){
            return false;
        }
        return this.emailPattern.test(userData.email);
    }

    /**
     * @param {Object<string, any>} userData
     * @returns {Object<string, any>}
     */
    overrideWithGuestData(userData)
    {
        let generatedGuestName = 'guest-'+sc.getTime()+'-'+sc.randomChars(8);
        userData.username = this.allowGuestUserName
            ? generatedGuestName+'-'+String(userData.username).replace(/[^a-zA-Z0-9-]/g, '').substring(0, 20)
            : generatedGuestName;
        userData.email = userData.username+this.guestEmailDomain;
        userData.password = this.passwordManager.generateSecureToken(12);
        return userData;
    }

    /**
     * @param {Object<string, any>} userData
     * @returns {string}
     */
    fetchRegistrationOrigin(userData)
    {
        if(userData.isGuest){
            return UsersConst.ORIGINS.GUEST;
        }
        if(sc.get(userData, 'isFirebaseLogin', false)){
            return UsersConst.ORIGINS.FIREBASE;
        }
        return UsersConst.ORIGINS.REGISTRATION;
    }

    /**
     * @param {Object<string, any>} userData
     * @returns {Promise<Object<string, any>>}
     */
    async register(userData)
    {
        let result = {error: GameConst.INVALID_LOGIN_MESSAGE};
        if(!userData.isNewUser){
            Logger.error('Registration invalid parameters.', this.logUserData(userData));
            await this.events.emit('reldens.register', this, userData, result);
            return result;
        }
        try {
            let defaultRoleId = this.config.server.players.initialUser.roleId;
            let roleId = !userData.isGuest ? defaultRoleId : this.config.server.players.guestUser.roleId;
            let newUser = await this.usersManager.createUser({
                email: userData.email,
                username: userData.username,
                password: this.passwordManager.encryptPassword(userData.password),
                role_id: roleId,
                status: this.config.server.players.initialUser.status,
                origin: this.fetchRegistrationOrigin(userData)
            });
            let result = {user: newUser};
            await this.events.emit('reldens.createNewUserAfter', newUser, this, result);
            return result;
        } catch (error) {
            Logger.error('Registration try/catch error.', error, this.logUserData(userData));
            await this.events.emit('reldens.createNewUserError', this, userData, result);
            return result;
        }
    }

}

module.exports.UserRegistration = UserRegistration;
