/**
 *
 * Reldens - SteadyPatchesTime
 *
 * Returns an even time for the state patches of the server: they are sent every patch time, but they arrive some
 * milliseconds before or after it, and moving the sprites with the received times changes their speed on every patch.
 * The period is the patch time and the error is divided between the last samples. The patches without changes are not
 * sent, so several can pass between two received ones. A patch is the next one from half of the patch time on, and it
 * counts as one more only when it arrives up to the early share before it, so a late patch is not taken as two. The
 * delay of a late patch is limited to the late share, so one stalled frame does not move the time of the next patches.
 * After more patches without receiving any than the samples already averaged, or without a patch time, the time starts
 * again from the received one.
 *
 */

const { SteadyPeriodTime } = require('./steady-period-time');

/**
 * @typedef {Object} SteadyPatchesTimeProps
 * @property {number} patchTime
 * @property {number} earlyShare
 * @property {number} lateShare
 * @property {number} samplesLimit
 */
class SteadyPatchesTime extends SteadyPeriodTime
{

    /**
     * @param {SteadyPatchesTimeProps} props
     */
    constructor(props)
    {
        super({
            period: props.patchTime,
            earlyErrorShare: 1,
            lateErrorShare: props.lateShare,
            samplesLimit: props.samplesLimit
        });
        /** @type {number} */
        this.earlyShare = props.earlyShare;
    }

    /**
     * @param {number} receivedTime
     * @returns {number}
     */
    fetchTime(receivedTime)
    {
        let elapsedPatches = (receivedTime - this.time) / this.period;
        let patches = Math.max(Math.round(Math.min(elapsedPatches, 1)), Math.floor(elapsedPatches + this.earlyShare));
        if(!this.period || patches > this.samples){
            return this.startSamples(receivedTime);
        }
        return this.moveTime(patches, this.addSample(receivedTime, patches) / this.samples);
    }

}

module.exports.SteadyPatchesTime = SteadyPatchesTime;
