/**
 *
 * Reldens - RewardsSubscriber
 *
 * Processes reward distribution to players, handling items, modifiers, and experience rewards with configurable split rules.
 * A unique reward is reserved by its id when it is won, before anything is awaited, so every live instance of the
 * object (the respawn area instances load their own rewards) and every overlapping kill give it once; it is then stored
 * as given and marked given on the live reward. A stored was_given reset needs a server restart to give it again.
 * The experience share of each team member is a whole number, like the stored experience: rounded up by default, or
 * down or to the nearest one with the "splitExperienceRounding" option.
 *
 */

const { TargetDeterminer } = require('../target-determiner');
const { Reward } = require('../reward');
const { GiveRewardAction } = require('../actions/give-reward-action');
const { RewardsConst } = require('../../constants');
const { Modifier, ModifierConst } = require('@reldens/modifiers');
const { Logger, sc } = require('@reldens/utils');

/**
 * @typedef {import('@reldens/utils').EventsManagerSingleton} EventsManager
 * @typedef {import('@reldens/storage').BaseDataServer} BaseDataServer
 * @typedef {import('../../../teams/server/plugin').TeamsPlugin} TeamsPlugin
 */
class RewardsSubscriber
{

    /**
     * @param {Object} props
     */
    constructor(props)
    {
        // @TODO - BETA - Handle undefined cases.
        /** @type {TeamsPlugin|undefined} */
        this.teamsPlugin = props?.featuresManager?.featuresList?.teams?.package;
        /** @type {object} */
        this.rewardsConfig = props.featuresManager?.config?.getWithoutLogs('client/rewards/general', {}) ?? {};
        /** @type {number} */
        this.splitExperience = sc.get(this.rewardsConfig, 'splitExperience', 0);
        /** @type {number} */
        this.splitExperienceRounding = sc.get(
            this.rewardsConfig,
            'splitExperienceRounding',
            RewardsConst.SPLIT_EXPERIENCE_ROUNDING.UP
        );
        /** @type {number} */
        this.splitModifier = sc.get(this.rewardsConfig, 'splitModifier', 0);
        /** @type {TargetDeterminer} */
        this.targetDeterminer = new TargetDeterminer(this.teamsPlugin);
        /** @type {GiveRewardAction} */
        this.giveRewardAction = new GiveRewardAction();
        /** @type {Object<string, boolean>} */
        this.givenUniqueRewardsIds = {};
    }

    /**
     * @param {Object} playerSchema
     * @param {Object} targetObject
     * @param {EventsManager} eventsManager
     */
    async giveRewards(playerSchema, targetObject, eventsManager)
    {
        if(!targetObject){
            return;
        }
        let eventDrop = {playerSchema, targetObject, continueEvent: true};
        await eventsManager.emit('reldens.beforeGiveRewards', eventDrop);
        if(!eventDrop.continueEvent){
            return;
        }
        let rewards = sc.get(targetObject, 'rewards', false);
        let winningRewards = this.getWinningRewards(rewards);
        // Logger.debug('Player won rewards.', rewards, {playerId: playerSchema.player_id, objectId: targetObject.id});
        if(0 === winningRewards.length){
            return;
        }
        let itemRewards = [];
        let givenRewards = [];
        for(let winningReward of winningRewards){
            let rewardResults = await this.giveReward(winningReward, playerSchema, itemRewards);
            let giveRewardErrors = rewardResults.filter(result => !result.isSuccess);
            let isGiven = 0 === rewardResults.length || giveRewardErrors.length < rewardResults.length;
            if(isGiven){
                givenRewards.push(winningReward);
            }
            if(0 === giveRewardErrors.length){
                continue;
            }
            if(!isGiven){
                delete this.givenUniqueRewardsIds[winningReward.id];
            }
            Logger.error(
                'There was an error on the reward ID "'+winningReward.id+'".',
                winningReward,
                playerSchema.username+' (Player ID: '+playerSchema.player_id+')',
                giveRewardErrors
            );
        }
        // @TODO - BETA - Verify if we can update the unique reward if there was any errors.
        await this.updateUniqueRewards(givenRewards, targetObject.dataServer);
        if(0 === itemRewards.length){
            return;
        }
        await eventsManager.emit('reldens.afterGiveRewards', {itemRewards, playerSchema, targetObject, winningRewards});
    }

    /**
     * @param {Reward} reward
     * @param {Object} playerSchema
     * @param {Array<Object>} itemRewards
     * @returns {Promise<Array<Object>>}
     */
    async giveReward(reward, playerSchema, itemRewards)
    {
        // @TODO - BETA - Make optional give full records or partial ones.
        // give by record will give a single reward model all the options to the same player (exp, item, modifier):
        // let giveByRecord = this.config.get('rewards/general/giveByRecord');
        let rewardResults = [];
        try {
            let rewardTargets = this.targetDeterminer.forReward(playerSchema);
            if(reward.isItemType()){
                let itemResult = await this.applyItemReward(reward, rewardTargets, itemRewards);
                rewardResults.push(itemResult);
                if(!itemResult.isSuccess){
                    return rewardResults;
                }
            }
            if(reward.isModifierType()){
                rewardResults.push(await this.applyModifierReward(reward, rewardTargets));
            }
            if(reward.hasExperienceSet()){
                rewardResults.push(await this.applyExperienceReward(reward, rewardTargets));
            }
        } catch (error) {
            Logger.error('The reward ID "'+reward.id+'" could not be given.', error);
            rewardResults.push(this.createRewardResult(false, error.message));
        }
        return rewardResults;
    }

    /**
     * @param {Reward} reward
     * @param {Object<number, Object>} rewardTargets
     * @param {Array<Object>} itemRewards
     * @returns {Promise<Object>}
     */
    async applyItemReward(reward, rewardTargets, itemRewards)
    {
        if(!reward.item){
            return this.createRewardResult(false, 'The item with id "'+reward.itemId+'" was not found.');
        }
        let randomTarget = rewardTargets[sc.randomValueFromArray(Object.keys(rewardTargets))];
        if(reward.isDroppable()){
            itemRewards.push(reward);
            return this.createRewardResult(true);
        }
        let addItemsResult = await this.giveRewardAction.execute(randomTarget, reward.item.key, reward.dropQuantity);
        if(!addItemsResult){
            return this.createRewardResult(
                false,
                'Could not add item to Players Inventory - Reward ' + reward.id + ' - Item Id = ' + reward.itemId
            );
        }
        return this.createRewardResult(true);
    }

    /**
     * @param {Reward} reward
     * @param {Object<number, Object>} rewardTargets
     * @returns {Promise<Object>}
     */
    async applyModifierReward(reward, rewardTargets)
    {
        let rewardModifierModel = reward.modifier;
        if(!rewardModifierModel){
            return this.createRewardResult(false, 'The modifier with id ' + reward.modifierId + ' was not found.');
        }
        let randomTarget = rewardTargets[sc.randomValueFromArray(Object.keys(rewardTargets))];
        let configuredTargets = RewardsConst.SPLIT_MODIFIER.ALL === this.splitModifier
            ? rewardTargets
            : {[randomTarget.player_id]: randomTarget};
        for(let i of Object.keys(configuredTargets)){
            let modifier = new Modifier(rewardModifierModel);
            modifier.apply(configuredTargets[i]);
            if(ModifierConst.MOD_APPLIED !== modifier.state){
                return this.createRewardResult(
                    false,
                    'Could not add modifier to Player - Reward ' + reward.id + ' - Modifier Id = ' + reward.modifierId
                );
            }
        }
        return this.createRewardResult(true);
    }

    /**
     * @param {Reward} reward
     * @param {Object<number, Object>} rewardTargets
     * @returns {Promise<Object>}
     */
    async applyExperienceReward(reward, rewardTargets)
    {
        let playersKeys = Object.keys(rewardTargets);
        if(RewardsConst.SPLIT_EXPERIENCE.ALL === this.splitExperience){
            for(let i of playersKeys){
                let experiencePerPlayer = Number(reward.experience) / Number(playersKeys.length);
                let rewardTargetClassPath = rewardTargets[i].skillsServer.classPath;
                await rewardTargetClassPath.addExperience(this.roundExperience(experiencePerPlayer));
            }
        }
        if(RewardsConst.SPLIT_EXPERIENCE.PROPORTIONAL_BY_LEVEL === this.splitExperience){
            let levelsTotal = this.targetsLevelsTotal(playersKeys, rewardTargets);
            for(let i of playersKeys){
                let rewardTargetClassPath = rewardTargets[i].skillsServer.classPath;
                let experiencePerPlayer = rewardTargetClassPath.currentLevel * Number(reward.experience) / levelsTotal;
                await rewardTargetClassPath.addExperience(this.roundExperience(experiencePerPlayer));
            }
        }
        return this.createRewardResult(true);
    }

    /**
     * @param {number} experience
     * @returns {number}
     */
    roundExperience(experience)
    {
        if(RewardsConst.SPLIT_EXPERIENCE_ROUNDING.DOWN === this.splitExperienceRounding){
            return Math.floor(experience);
        }
        if(RewardsConst.SPLIT_EXPERIENCE_ROUNDING.NEAREST === this.splitExperienceRounding){
            return Math.round(experience);
        }
        return Math.ceil(experience);
    }

    /**
     * @param {Array<string>} playersKeys
     * @param {Object<number, Object>} rewardTargets
     * @returns {number}
     */
    targetsLevelsTotal(playersKeys, rewardTargets)
    {
        let levelsTotal = 0;
        for(let i of playersKeys){
            levelsTotal += Number(rewardTargets[i].skillsServer.classPath.currentLevel);
        }
        return levelsTotal;
    }

    /**
     * @param {boolean} isSuccess
     * @param {string} message
     * @returns {Object}
     */
    createRewardResult(isSuccess, message = '')
    {
        return { isSuccess, message };
    }

    /**
     * @param {Array<Reward>|boolean} rewards
     * @param {boolean} usesRewardBag
     * @returns {Array<Reward>}
     */
    getWinningRewards(rewards, usesRewardBag = false)
    {
        let rewardAwarded = [];
        if(!Reward.areValidRewards(rewards)){
            return rewardAwarded;
        }
        if(usesRewardBag){
            let rewardsBag = Reward.getRewardsBag(rewards);
            let reward = rewardsBag[Math.floor(Math.random() * rewardsBag.length)];
            if(this.isAvailableReward(reward)){
                rewardAwarded.push(this.reserveUniqueReward(reward));
            }
            return rewardAwarded;
        }
        for(let reward of rewards){
            if(!reward.isWinningReward() || !this.isAvailableReward(reward)){
                continue;
            }
            rewardAwarded.push(this.reserveUniqueReward(reward));
        }
        return rewardAwarded;
    }

    /**
     * @param {Reward} reward
     * @returns {boolean}
     */
    isAvailableReward(reward)
    {
        return reward.isValidReward() && !(reward.isUnique && sc.hasOwn(this.givenUniqueRewardsIds, reward.id));
    }

    /**
     * @param {Reward} reward
     * @returns {Reward}
     */
    reserveUniqueReward(reward)
    {
        if(reward.isUnique){
            this.givenUniqueRewardsIds[reward.id] = true;
        }
        return reward;
    }

    /**
     * @param {Array<Reward>} rewards
     * @param {BaseDataServer} dataServer
     */
    async updateUniqueRewards(rewards, dataServer)
    {
        let rewardsRepository = dataServer.getEntity('rewards');
        for(let reward of rewards){
            if(reward.isUnique && !reward.wasGiven){
                await rewardsRepository.updateById(reward.id, { was_given: 1 });
                reward.wasGiven = true;
            }
        }
    }

}

module.exports.RewardsSubscriber = RewardsSubscriber;
