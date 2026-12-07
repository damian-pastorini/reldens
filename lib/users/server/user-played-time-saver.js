/**
 *
 * Reldens - UserPlayedTimeSaver
 *
 * Stores the played time of a user from its player session: every save (a session end or a persist during the
 * session) adds only the whole seconds played since the previous save, moving the play start time forward by them (the
 * remaining milliseconds count on the next save), so a session with several saves never counts its time twice; only a
 * session end writes the logout date, on the users_login row of the session login: the row a new login creates
 * (UsersManager.updateUserLastLogin) or, for a login continued from another server, the newest row of the user by ID
 * when the game room join continues it, kept by user ID, so the logout never depends on the login dates (second
 * precision) nor goes to the row of a newer login of the account on another server.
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
        /** @type {Object<string, number|boolean>} */
        this.loginRowIdsByUserId = {};
    }

    /**
     * @param {number|string} userId
     * @returns {Promise<void>}
     */
    async keepContinuedLoginRowId(userId)
    {
        let loginRowId = false;
        try {
            loginRowId = sc.get(sc.get(await this.loadNewestLoginRows(userId, 1), 0, {}), 'id', false);
        } catch (error) {
            Logger.error(
                'Continued login row not loaded, its session end writes no logout date.',
                userId,
                error.message
            );
        }
        this.loginRowIdsByUserId[userId] = loginRowId;
    }

    /**
     * @param {number|string} userId
     * @param {number} limit
     * @returns {Promise<Array<Object>>}
     */
    async loadNewestLoginRows(userId, limit)
    {
        let usersLoginRepository = this.usersManager.usersLoginRepository;
        let entityState = usersLoginRepository.preserveEntityState();
        let newestLoginRows = await usersLoginRepository.loadEntityData(
            {user_id: Number(userId)},
            {limit, sortBy: 'id', sortDirection: 'DESC'}
        );
        usersLoginRepository.restoreEntityState(entityState);
        return newestLoginRows;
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
        let loginRowId = sc.get(this.loginRowIdsByUserId, playerSchema.userId, false);
        if(!loginRowId){
            Logger.warning('Session login row not found, no logout date written.', playerSchema.userId);
            return playerSchema;
        }
        await this.usersManager.usersLoginRepository.updateById(loginRowId, {logout_date: sc.getCurrentDate()});
        return playerSchema;
    }

}

module.exports.UserPlayedTimeSaver = UserPlayedTimeSaver;
