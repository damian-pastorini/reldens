/**
 *
 * Reldens - UserPlayedTimeSaver
 *
 * Stores the played time of a user from its player session: every save (a session end or a persist during the
 * session) adds only the whole seconds played since the previous save, moving the play start time forward by them (the
 * remaining milliseconds count on the next save), so a session with several saves never counts its time twice; only a
 * session end writes the logout date of the last login of the user.
 *
 */

const { Logger, sc } = require('@reldens/utils');

/**
 * @typedef {import('./manager').UsersManager} UsersManager
 * @typedef {import('./player').Player} Player
 */
class UserPlayedTimeSaver
{

    /**
     * @param {{usersManager: UsersManager}} props
     */
    constructor(props)
    {
        /** @type {UsersManager} */
        this.usersManager = props.usersManager;
    }

    /**
     * @param {Player} playerSchema
     * @param {boolean} isSessionEnd
     * @returns {Promise<Player|boolean>}
     */
    async save(playerSchema, isSessionEnd)
    {
        if(!playerSchema){
            return false;
        }
        let countedSeconds = Math.round((Date.now() - playerSchema.playStartTime) / 1000);
        playerSchema.playStartTime += countedSeconds * 1000;
        playerSchema.playedTime = Number(playerSchema.playedTime) + countedSeconds;
        let updateResult = await this.usersManager.usersRepository.updateById(
            playerSchema.userId,
            {played_time: playerSchema.playedTime}
        );
        if(!updateResult){
            Logger.critical('User played time update error.', playerSchema.player_id);
        }
        if(!isSessionEnd){
            return playerSchema;
        }
        let usersLoginRepository = this.usersManager.usersLoginRepository;
        usersLoginRepository.sortBy = 'login_date';
        usersLoginRepository.sortDirection = 'DESC';
        let lastLogin = await usersLoginRepository.loadOneBy('user_id', playerSchema.userId);
        usersLoginRepository.sortBy = false;
        usersLoginRepository.sortDirection = false;
        await usersLoginRepository.updateById(lastLogin.id, {logout_date: sc.getCurrentDate()});
        return playerSchema;
    }

}

module.exports.UserPlayedTimeSaver = UserPlayedTimeSaver;
