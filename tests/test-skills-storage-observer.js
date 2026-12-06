/**
 *
 * Reldens - Test Skills Storage Observer
 *
 * Tests the skill owner save on a cast (ISSUE #610): @reldens/skills fires SKILL_APPLY_OWNER_EFFECTS on every cast, so
 * a skill without owner effects never persists its owner and a skill with owner effects persists it once and returns
 * its result.
 *
 */

const { BaseTest } = require('./base-test');
const { StorageObserver } = require('../lib/actions/server/storage-observer');
const { ModifiersGenerator } = require('../lib/actions/server/storage/modifiers-generator');
const { ModifierConst } = require('@reldens/modifiers');

class TestSkillsStorageObserver extends BaseTest
{

    constructor(config)
    {
        super(config);
        this.costModel = {key: 'dec_mp', property_key: 'stats/mp', operation: ModifierConst.OPS.DEC, value: '5'};
        this.persistResult = {persisted: true};
    }

    createSkill(ownerEffectsModels)
    {
        let skill = {
            ownerEffects: ModifiersGenerator.fromModifiersModels(ownerEffectsModels),
            owner: {persistCalls: 0}
        };
        skill.owner.persistData = async () => {
            skill.owner.persistCalls++;
            return this.persistResult;
        };
        return skill;
    }

    async testASkillWithoutOwnerEffectsNeverPersistsItsOwner()
    {
        await this.test('a cast of a skill without owner effects never persists its owner', async () => {
            let observer = new StorageObserver({classPath: {}});
            for(let ownerEffectsModels of [[], false, null]){
                let skill = this.createSkill(ownerEffectsModels);
                this.assert.strictEqual(await observer.saveOwnerData(skill), false, 'No owner effects return false');
                this.assert.strictEqual(skill.owner.persistCalls, 0, 'The owner is not persisted');
            }
        });
    }

    async testASkillWithOwnerEffectsPersistsItsOwnerOnce()
    {
        await this.test('a cast of a skill with owner effects persists its owner once and returns its result', async () => {
            let observer = new StorageObserver({classPath: {}});
            let skill = this.createSkill([this.costModel]);
            this.assert.strictEqual(await observer.saveOwnerData(skill), this.persistResult);
            this.assert.strictEqual(skill.owner.persistCalls, 1);
        });
    }

}

module.exports.TestSkillsStorageObserver = TestSkillsStorageObserver;
