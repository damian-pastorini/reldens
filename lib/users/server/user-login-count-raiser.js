/**
 *
 * Reldens - UserLoginCountRaiser
 *
 * Raises the stored login count of a user on its login with a conditional update on the count it read, retried on the
 * new stored count when another login of the same user changed it in between, so logins at the same time (on one
 * server or on several servers sharing the storage) each store their own count and the sessions check can tell the
 * newest one.
 *
 */

const { Logger } = require('@reldens/utils');

/**
 * @typedef {import('./manager').UsersManager} UsersManager
 *
 * @typedef {Object} UserLoginCountRaiserProps
 * @property {UsersManager} usersManager
 * @property {number} attempts
 */
class UserLoginCountRaiser
{

    /**
     * @param {UserLoginCountRaiserProps} props
     */
    constructor(props)
    {
        /** @type {UsersManager} */
        this.usersManager = props.usersManager;
        /** @type {number} */
        this.attempts = props.attempts;
    }

    /**
     * @param {number} userId
     * @param {string} currentDate
     * @returns {Promise<Object|boolean>}
     */
    async raise(userId, currentDate)
    {
        let usersRepository = this.usersManager.usersRepository;
        for(let attempt = 0; attempt < this.attempts; attempt++){
            let storedUser = await usersRepository.loadById(userId);
            if(!storedUser){
                Logger.error('Login count not raised, the user is not stored.', {userId});
                return false;
            }
            let loginPatch = {updated_at: currentDate, login_count: Number(storedUser.login_count) + 1};
            if(this.usersManager.isRowUpdated(
                await usersRepository.update({id: userId, login_count: storedUser.login_count}, loginPatch)
            )){
                return Object.assign(storedUser, loginPatch);
            }
        }
        Logger.error('Login count not raised, another login changed it on every attempt.', {userId});
        return false;
    }

}

module.exports.UserLoginCountRaiser = UserLoginCountRaiser;
