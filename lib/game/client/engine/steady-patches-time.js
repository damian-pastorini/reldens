/**
 *
 * Reldens - SteadyPatchesTime
 *
 * Returns an even time for the state patches of the server: they are sent every patch time, but they arrive some
 * milliseconds before or after it, and moving the sprites with the received times changes their speed on every patch.
 * Every received time is compared with the expected one (the last time plus a whole number of patches, the ones without
 * changes are not sent) and only a share of the difference is applied, so the error is divided between the last samples.
 * A patch is the next one from half of the patch time on, and it counts as one more only when it arrives up to the early
 * share before it, so a late patch is not taken as two. The delay of a late patch is limited to the late share, so one
 * stalled frame does not move the time of the next patches. After more patches without receiving any than the samples
 * already averaged, or without a patch time, the time starts again from the received one.
 *
 */

/**
 * @typedef {Object} SteadyPatchesTimeProps
 * @property {number} patchTime
 * @property {number} earlyShare
 * @property {number} lateShare
 * @property {number} samplesLimit
 */
class SteadyPatchesTime
{

    /**
     * @param {SteadyPatchesTimeProps} props
     */
    constructor(props)
    {
        /** @type {number} */
        this.patchTime = props.patchTime;
        /** @type {number} */
        this.earlyShare = props.earlyShare;
        /** @type {number} */
        this.lateShare = props.lateShare;
        /** @type {number} */
        this.samplesLimit = props.samplesLimit;
        /** @type {number} */
        this.time = 0;
        /** @type {number} */
        this.samples = 0;
    }

    /**
     * @param {number} receivedTime
     * @returns {number}
     */
    fetchTime(receivedTime)
    {
        let elapsedTime = receivedTime - this.time;
        let elapsedPatches = elapsedTime / this.patchTime;
        let patches = Math.max(Math.round(Math.min(elapsedPatches, 1)), Math.floor(elapsedPatches + this.earlyShare));
        if(!this.patchTime || patches > this.samples){
            this.time = receivedTime;
            this.samples = 1;
            return this.time;
        }
        this.samples = Math.min(this.samples + 1, this.samplesLimit);
        let error = Math.min(elapsedTime - patches * this.patchTime, this.patchTime * this.lateShare);
        this.time += Math.max(0, patches * this.patchTime + error / this.samples);
        return this.time;
    }

}

module.exports.SteadyPatchesTime = SteadyPatchesTime;
