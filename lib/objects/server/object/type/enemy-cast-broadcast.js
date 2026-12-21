/**
 *
 * Reldens - EnemyCastBroadcast
 *
 * Tells every client of the room that an enemy starts casting a skill, with the same message the skills sender uses for
 * the players, so the clients play the cast animation of the enemies too. The listener is removed with the other enemy
 * listeners, by the enemy uid.
 *
 */

const { SkillConst, SkillsEvents } = require('@reldens/skills');

class EnemyCastBroadcast
{

    /**
     * @param {Object} props
     * @param {Object} props.events
     * @param {string} props.uid
     * @param {string} props.eventsPrefix
     * @param {Function} props.eventUniqueKeyFn
     */
    constructor(props)
    {
        this.events = props.events;
        this.uid = props.uid;
        this.eventsPrefix = props.eventsPrefix;
        this.eventUniqueKeyFn = props.eventUniqueKeyFn;
    }

    setup()
    {
        this.events.onWithKey(
            this.eventsPrefix+'.'+SkillsEvents.SKILL_BEFORE_CAST,
            this.broadcastSkillBeforeCast.bind(this),
            this.eventUniqueKeyFn('skillBeforeCastBroadcast'),
            this.uid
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

module.exports.EnemyCastBroadcast = EnemyCastBroadcast;
