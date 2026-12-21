/**
 *
 * Reldens - EnemySkills
 *
 * Loads the skills of an enemy in its actions, keys and targets, the ones its battle picks from: the default skill of
 * its props or of the enemies config, and the skills of its "objects_skills" rows. It also tells every client of the
 * room that the enemy starts casting a skill, with the same message the skills sender uses for the players, so the
 * clients play the cast animation of the enemies too. The enemy creates one instance and keeps it, the cast listener is
 * removed with the other enemy listeners, by the enemy uid.
 *
 */

const { SkillConst, SkillsEvents } = require('@reldens/skills');
const { Logger } = require('@reldens/utils');

/**
 * @typedef {import('./enemy-object').EnemyObject} EnemyObject
 */
class EnemySkills
{

    /**
     * @param {Object} props
     * @param {EnemyObject} props.enemyObject
     */
    constructor(props)
    {
        /** @type {EnemyObject} */
        this.enemyObject = props.enemyObject;
    }

    setupDefaultAction()
    {
        if('' === this.enemyObject.defaultSkillKey){
            return;
        }
        this.addSkillByKey(this.enemyObject.defaultSkillKey, this.enemyObject.defaultSkillTarget);
    }

    /**
     * @returns {Promise<void>}
     */
    async setupActions()
    {
        let objectSkills = await this.enemyObject.dataServer.getEntity('objectsSkills').loadByWithRelations(
            'object_id',
            this.enemyObject.id,
            ['related_skills_skill']
        );
        if(!objectSkills){
            return;
        }
        for(let objectSkill of objectSkills){
            if(!objectSkill.related_skills_skill?.key){
                Logger.error('Object skill not found.', objectSkill);
                continue;
            }
            let addSkillResult = this.addSkillByKey(objectSkill.related_skills_skill.key, objectSkill.target);
            if(false === addSkillResult){
                Logger.error(
                    'Could not add a "'+objectSkill.related_skills_skill.key+'" skill to object id: '+this.enemyObject.id
                );
            }
        }
        await this.enemyObject.events.emit('reldens.setupActions', {enemyObject: this.enemyObject});
    }

    /**
     * @param {string} skillKey
     * @param {string} skillTarget
     * @returns {boolean}
     */
    addSkillByKey(skillKey, skillTarget)
    {
        let skillData = this.enemyObject.config.skills.skillsList[skillKey];
        if(!skillData){
            return false;
        }
        let skillOwnerData = Object.assign({
            owner: this.enemyObject,
            ownerIdProperty: 'uid',
            eventsPrefix: this.enemyObject.eventsPrefix,
            affectedProperty: this.enemyObject.defaultAffectedProperty,
            events: this.enemyObject.events
        }, skillData['data']);
        let skillInstance = new skillData['class'](skillOwnerData);
        skillInstance.label = skillOwnerData.label || skillKey;
        this.enemyObject.actionsKeys.push(skillKey);
        this.enemyObject.actions[skillKey] = skillInstance;
        this.enemyObject.actionsTargets[skillKey] = skillTarget;
        return true;
    }

    listenCastStart()
    {
        this.enemyObject.events.onWithKey(
            this.enemyObject.eventsPrefix+'.'+SkillsEvents.SKILL_BEFORE_CAST,
            this.broadcastSkillBeforeCast.bind(this),
            this.enemyObject.eventUniqueKey('skillBeforeCastBroadcast'),
            this.enemyObject.uid
        );
    }

    /**
     * @param {Object} skill
     * @param {Object} target
     * @returns {boolean}
     */
    broadcastSkillBeforeCast(skill, target)
    {
        if(!skill.room){
            return false;
        }
        let messageData = Object.assign({skillKey: skill.key}, skill.owner.getPosition());
        messageData.extraData = skill.owner.getSkillExtraData({skill, target});
        skill.room.broadcast('*', {
            act: SkillConst.ACTION_SKILL_BEFORE_CAST,
            owner: skill.owner.broadcastKey,
            data: messageData
        });
        return true;
    }

}

module.exports.EnemySkills = EnemySkills;
