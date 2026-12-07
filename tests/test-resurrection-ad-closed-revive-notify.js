/**
 *
 * Reldens - Test Resurrection Ad Closed Revive Notify
 *
 * Tests the revive told again when the requested resurrection ad of a dead player is closed without its reward
 * (ISSUE #586), over the notifier setup of the DeathRelocationBuilder (the ads ResurrectionAdGate and the death revive
 * notifier wired as the plugins do it, "reldens.deathReviveNotify" and "reldens.resurrectionAdClosedReviveNotify"
 * sharing one callback): a start rejected by the ads system, a failed ad and an ad ended without the reward each close
 * the ad and tell the town revive once, without the ad offer, through "reldens.resurrectionAdClosedReviveNotify"; an ad
 * ended with its reward closes the ad and tells nothing (the reward itself is told on "reldens.deathReviveNotify").
 *
 */

const { BaseTest } = require('./base-test');
const { DeathRelocationBuilder } = require('./fixtures/death-relocation-builder');
const { ActionsConst } = require('../lib/actions/constants');
const { AdsConst } = require('../lib/ads/constants');

class TestResurrectionAdClosedReviveNotify extends BaseTest
{

    constructor(config)
    {
        super(config);
        this.deathBuilder = new DeathRelocationBuilder();
        this.resurrectionAd = this.deathBuilder.resurrectionAd;
    }

    /**
     * @returns {Promise<Object>}
     */
    async createRequestedAdSetup()
    {
        let setup = await this.deathBuilder.createNotifierSetup({}, {restorationQty: 0});
        setup.playerSchema.setPrivate(AdsConst.PRIVATE_DATA.RESURRECTION_AD, {
            deathEvent: setup.playerSchema.getPrivate(ActionsConst.DEATH.PRIVATE_DATA.PLAYER_DEATH_EVENT),
            isRequested: true,
            isClosed: false
        });
        return setup;
    }

    /**
     * @param {Object} setup
     * @param {string} act
     * @returns {Object}
     */
    createAdEvent(setup, act)
    {
        return {
            playerSchema: setup.playerSchema,
            room: setup.room,
            messageData: {act, ads_id: this.resurrectionAd.id}
        };
    }

    async testEveryCloseWithoutRewardTellsTheTownReviveWithoutTheAd()
    {
        await this.test('a rejected start, a failed ad and an end without the reward each tell the town revive once without the ad', async () => {
            let closes = [
                (gate, setup) => gate.holdReviveOrCloseFailedStart(
                    Object.assign(this.createAdEvent(setup, AdsConst.ACTIONS.AD_STARTED), {startResult: false})
                ),
                async (gate, setup) => await gate.closeRequestOrHoldRevive(
                    this.createAdEvent(setup, AdsConst.ACTIONS.AD_FAILED)
                ),
                (gate, setup) => gate.releaseReviveHold(
                    Object.assign(this.createAdEvent(setup, AdsConst.ACTIONS.AD_ENDED), {claimResult: false})
                )
            ];
            let toldMessages = [];
            for(let close of closes){
                let setup = await this.createRequestedAdSetup();
                await close(setup.gate, setup);
                toldMessages.push([
                    setup.playerSchema.getPrivate(AdsConst.PRIVATE_DATA.RESURRECTION_AD).isClosed,
                    setup.client.sentMessages
                ]);
            }
            this.assert.deepStrictEqual(
                toldMessages,
                closes.map(() => [true, [this.deathBuilder.townMessageWithoutAd]])
            );
        });
    }

    async testRewardedEndTellsNothingOnClose()
    {
        await this.test('an ad ended with its reward closes the ad and tells nothing on its close', async () => {
            let setup = await this.createRequestedAdSetup();
            setup.gate.releaseReviveHold(
                Object.assign(this.createAdEvent(setup, AdsConst.ACTIONS.AD_ENDED), {claimResult: {id: 'reward'}})
            );
            this.assert.deepStrictEqual(
                [setup.playerSchema.getPrivate(AdsConst.PRIVATE_DATA.RESURRECTION_AD).isClosed, setup.client.sentMessages],
                [true, []]
            );
        });
    }

}

module.exports.TestResurrectionAdClosedReviveNotify = TestResurrectionAdClosedReviveNotify;
