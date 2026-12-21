/**
 *
 * Reldens - UsersManager
 *
 * User and player management service for authentication, creation, and state tracking. A login raises the stored
 * login count through UserLoginCountRaiser (a conditional update retried up to UsersConst.LOGIN_COUNT_UPDATE_ATTEMPTS times),
 * so logins of one user at the same time each store their own count. The played time and the logout date are stored
 * by UserPlayedTimeSaver.
 *
 */

const { PlayerStatesMover } = require('./player-states-mover');
const { UserLoginCountRaiser } = require('./user-login-count-raiser');
const { UserPlayedTimeSaver } = require('./user-played-time-saver');
const { UsersConst } = require('../constants');
const { GameConst } = require('../../game/constants');
const { Logger, sc } = require('@reldens/utils');

/**
 * @typedef {import('@reldens/utils').EventsManager} EventsManager
 * @typedef {import('@reldens/storage').BaseDataServer} BaseDataServer
 * @typedef {import('../../game/server/config-manager').ConfigManager} ConfigManager
 */
class UsersManager
{

    /**
     * @param {Object} props
     */
    constructor(props)
    {
        /** @type {EventsManager|boolean} */
        this.events = sc.get(props, 'events', false);
        if(!this.events){
            Logger.error('EventsManager undefined in UsersManager.');
        }
        /** @type {BaseDataServer|boolean} */
        this.dataServer = sc.get(props, 'dataServer', false);
        if(!this.dataServer){
            Logger.error('DataServer undefined in UsersManager.');
        }
        /** @type {ConfigManager|boolean} */
        this.config = sc.get(props, 'config', false);
        /** @type {boolean} */
        this.allowDuplicateGuestNames = true;
        /** @type {Array<string>} */
        this.bannedNames = [];
        /** @type {PlayerStatesMover|boolean} */
        this.playerStatesMover = false;
        /** @type {UserLoginCountRaiser|boolean} */
        this.userLoginCountRaiser = false;
        /** @type {UserPlayedTimeSaver|boolean} */
        this.userPlayedTimeSaver = false;
        this.setGuestRoleId();
        this.setRepositories();
    }

    setGuestRoleId()
    {
        this.guestRoleId = Number(this.config?.server?.players?.guestUser?.roleId || 0);
        if(0 === this.guestRoleId){
            Logger.warning('Guest role ID is undefined.');
        }
        this.allowDuplicateGuestNames = sc.get(this.config?.server?.players, 'allowDuplicateGuestNames', true);
        this.bannedNames = this.mapBannedNames(this.config?.server?.players?.bannedNames);
    }

    /**
     * @param {string} bannedNames
     * @returns {Array<string>}
     */
    mapBannedNames(bannedNames)
    {
        let mappedNames = [];
        for(let bannedName of String(bannedNames || '').split(',')){
            let cleanName = bannedName.trim().toLowerCase();
            if('' !== cleanName){
                mappedNames.push(cleanName);
            }
        }
        return mappedNames;
    }

    setRepositories()
    {
        if(!this.dataServer){
            return false;
        }
        this.statsRepository = this.dataServer.getEntity('stats');
        this.usersRepository = this.dataServer.getEntity('users');
        this.usersLoginRepository = this.dataServer.getEntity('usersLogin');
        this.userLoginCountRaiser = new UserLoginCountRaiser({
            usersManager: this,
            attempts: UsersConst.LOGIN_COUNT_UPDATE_ATTEMPTS
        });
        this.userPlayedTimeSaver = new UserPlayedTimeSaver({usersManager: this});
        this.playersRepository = this.dataServer.getEntity('players');
        this.playerStatsRepository = this.dataServer.getEntity('playersStats');
        this.playerStateRepository = this.dataServer.getEntity('playersState');
        this.playerStatesMover = new PlayerStatesMover({
            events: this.events,
            playerStateRepository: this.playerStateRepository
        });
        this.playerStatesMover.listenEvents();
        this.usersLocaleRepository = this.dataServer.getEntity('usersLocale');
        this.questsProgressRepository = this.dataServer.getEntity('questsProgress');
        this.clanRepository = this.dataServer.getEntity('clan');
    }

    /**
     * @param {number} guestRoleId
     * @param {number} olderThanTime
     * @returns {Promise<Array<Object>>}
     */
    async loadGuestsOlderThan(guestRoleId, olderThanTime)
    {
        return (await this.usersRepository.loadByWithRelations('role_id', guestRoleId, ['related_players']))
            .filter((guestUser) => new Date(guestUser.updated_at).getTime() < olderThanTime);
    }

    /**
     * @param {Array<number>} playerIds
     * @returns {Promise<boolean>}
     */
    async hasClanOwner(playerIds)
    {
        for(let playerId of playerIds){
            if(await this.clanRepository.loadOneBy('owner_id', playerId)){
                return true;
            }
        }
        return false;
    }

    /**
     * @param {Object} guestUser
     * @returns {Promise<boolean>}
     */
    async deleteGuestUser(guestUser, olderThanTime)
    {
        let playerIds = sc.isArray(guestUser.related_players)
            ? guestUser.related_players.map((relatedPlayer) => relatedPlayer.id)
            : [];
        if(await this.hasClanOwner(playerIds)){
            Logger.info('Skipped guest deletion, a player owns a clan.', {userId: guestUser.id});
            return false;
        }
        let claimResult = await this.usersRepository.update(
            {
                id: guestUser.id,
                role_id: guestUser.role_id,
                updated_at: {operator: 'LT', value: sc.formatDate(new Date(olderThanTime))}
            },
            {status: GameConst.BANNED_USER_STATUS}
        );
        if(!this.isRowUpdated(claimResult)){
            Logger.info('Skipped guest deletion, the guest was used again.', {userId: guestUser.id});
            return false;
        }
        try {
            for(let playerId of playerIds){
                await this.deletePlayer(playerId);
            }
            await this.usersLoginRepository.delete({user_id: guestUser.id});
            await this.usersLocaleRepository.delete({user_id: guestUser.id});
            await this.usersRepository.deleteById(guestUser.id);
        } catch (error) {
            Logger.error('Guest deletion error: '+error.message, {userId: guestUser.id});
            await this.usersRepository.updateById(guestUser.id, {
                status: guestUser.status,
                updated_at: sc.formatDate(new Date(guestUser.updated_at))
            });
            return false;
        }
        return true;
    }

    /**
     * @param {number} playerId
     * @returns {Promise<void>}
     */
    async deletePlayer(playerId)
    {
        await this.questsProgressRepository.delete({player_id: playerId});
        await this.playersRepository.deleteById(playerId);
    }

    /**
     * @param {number} guestRoleId
     * @param {Array<number>} userIds
     * @returns {Promise<boolean>}
     */
    async touchGuests(guestRoleId, userIds)
    {
        if(0 === userIds.length){
            return false;
        }
        return this.isRowUpdated(await this.usersRepository.update(
            {id: {operator: 'IN', value: userIds}, role_id: guestRoleId},
            {updated_at: sc.getCurrentDate()}
        ));
    }

    /**
     * @param {Object|number} updateResult
     * @returns {boolean}
     */
    isRowUpdated(updateResult)
    {
        return 0 < Number(sc.hasOwn(updateResult, 'count') ? updateResult.count : updateResult);
    }

    /**
     * @param {number} userId
     * @param {string} currentPasswordHash
     * @param {string} newPasswordHash
     * @returns {Promise<boolean>}
     */
    async replacePasswordIfUnchanged(userId, currentPasswordHash, newPasswordHash)
    {
        return this.isRowUpdated(await this.usersRepository.update(
            {id: userId, password: currentPasswordHash},
            {password: newPasswordHash}
        ));
    }

    /**
     * @param {string} username
     * @returns {Promise<Object|boolean>}
     */
    async loadUserByUsername(username)
    {
        if(!username){
            Logger.critical('Missing user name.');
            return false;
        }
        return await this.loadUserByProperty('username', username);
    }

    /**
     * @param {string} email
     * @returns {Promise<Object|boolean>}
     */
    async loadUserByEmail(email)
    {
        if(!email){
            Logger.critical('Missing email.');
            return false;
        }
        return await this.loadUserByProperty('email', email);
    }

    /**
     * @param {string} propertyKey
     * @param {string} propertyValue
     * @returns {Promise<Object|boolean>}
     */
    async loadUserByProperty(propertyKey, propertyValue)
    {
        // @TODO - BETA - Replace the login association with a call to the usersLogin repository with a limit.
        let loadedUser = await this.usersRepository.loadOneByWithRelations(
            propertyKey,
            propertyValue,
            ['related_users_login', 'related_players.related_players_state']
        );
        if(!loadedUser){
            return false;
        }
        return loadedUser;
    }

    /**
     * @param {Object} userData
     * @returns {Promise<Object>}
     */
    async createUser(userData)
    {
        return await this.usersRepository.create(userData);
    }

    /**
     * @param {string} playerName
     * @returns {Promise<boolean>}
     */
    async isNameAvailable(playerName)
    {
        if(this.bannedNames.includes(String(playerName).toLowerCase())){
            Logger.debug('Banned name: '+playerName);
            return false;
        }
        if(this.allowDuplicateGuestNames){
            Logger.debug('Allow duplicate guest names.');
            return await this.isAvailableForGuest(playerName);
        }
        return !(await this.playersRepository.loadOneBy('name', playerName))?.name;
    }

    /**
     * @param {string} playerName
     * @returns {Promise<boolean>}
     */
    async isAvailableForGuest(playerName)
    {
        let playersByName = await this.playersRepository.loadByWithRelations('name', playerName, ['related_users']);
        for(let player of playersByName){
            if(this.guestRoleId !== player.related_users.role_id){
                return false;
            }
        }
        return true;
    }

    /**
     * @param {Object} playerData
     * @returns {Promise<Object|boolean>}
     */
    async createPlayer(playerData)
    {
        let stateData = sc.get(playerData, 'state', null);
        let playerInsertData = {
            name: playerData.name,
            user_id: playerData.user_id
        };
        let newPlayerModel = await this.playersRepository.create(playerInsertData);
        if(!newPlayerModel){
            return false;
        }
        try {
            if(stateData){
                let stateInsertData = Object.assign({}, stateData, {player_id: newPlayerModel.id});
                let createdState = await this.playerStateRepository.create(stateInsertData);
                if(createdState){
                    newPlayerModel.related_players_state = createdState;
                }
            }
            await this.generatePlayerStats(newPlayerModel.id);
        } catch(error) {
            await this.deletePlayer(newPlayerModel.id);
            throw error;
        }
        return newPlayerModel;
    }

    /**
     * @param {number} playerId
     * @returns {Promise<boolean>}
     */
    async generatePlayerStats(playerId)
    {
        let statsList = await this.statsRepository.loadAll();
        if(0 === statsList.length){
            return false;
        }
        for(let stat of statsList){
            let statData = {
                player_id: playerId,
                stat_id: stat['id'],
                base_value: stat['base_value'],
                value: stat['base_value']
            };
            await this.playerStatsRepository.create(statData);
        }
        return true;
    }

    /**
     * @param {Object} userModel
     * @returns {Promise<Object|boolean>}
     */
    async updateUserLastLogin(userModel)
    {
        try {
            let currentDate = sc.getCurrentDate();
            let loginRow = await this.usersLoginRepository.create({user_id: userModel.id, login_date: currentDate});
            this.userPlayedTimeSaver.loginRowIdsByUserId[userModel.id] = sc.get(loginRow, 'id', false);
            return await this.userLoginCountRaiser.raise(userModel.id, currentDate);
        } catch (error) {
            Logger.error('Update user last login error: '+error.message, {userId: userModel.id});
        }
        return false;
    }

    /**
     * @param {string} email
     * @param {Object} updatePatch
     * @returns {Promise<Object>}
     */
    updateUserByEmail(email, updatePatch)
    {
        return this.usersRepository.updateBy('email', email, updatePatch);
    }

    /**
     * @param {string} email
     * @param {number} sentTime
     * @param {number} intervalStartTime
     * @returns {Promise<boolean>}
     */
    async reservePasswordResetSentTime(email, sentTime, intervalStartTime)
    {
        return this.isRowUpdated(await this.usersRepository.update(
            {
                email,
                OR: [
                    {password_reset_sent_at: null},
                    {password_reset_sent_at: {operator: 'LTE', value: sc.formatDate(new Date(intervalStartTime))}}
                ]
            },
            {password_reset_sent_at: sc.formatDate(new Date(sentTime))}
        ));
    }

    /**
     * @param {number} playerId
     * @param {Object} newState
     * @returns {Promise<Object>}
     */
    updateUserStateByPlayerId(playerId, newState)
    {
        return this.playerStateRepository.updateBy('player_id', playerId, newState);
    }

    /**
     * @param {number} playerId
     * @param {number} statId
     * @param {Object} statPatch
     * @returns {Promise<Object>}
     */
    async updatePlayerStatByIds(playerId, statId, statPatch)
    {
        return this.playerStatsRepository.update({player_id: playerId, stat_id: statId}, statPatch);
    }

}

module.exports.UsersManager = UsersManager;
