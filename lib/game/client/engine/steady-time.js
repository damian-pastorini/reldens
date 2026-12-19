/**
 *
 * Reldens - SteadyTime
 *
 * Returns an even time for the frames of the screen: they are drawn on a regular period, but the time the browser gives
 * to each one can be off, and moving the camera with the received times gives every step of the map a different length,
 * which is seen as a jitter. Every received time is compared with the closest expected one (the last time plus a whole
 * number of periods, so the skipped frames are still counted as real time) and only a share of the difference, limited
 * to the maximum share of the period, is applied, with the period learned from the received times by a least squares fit
 * over the last samples. When the time between frames is not a whole number of periods for as many frames in a row as
 * the learned samples (another screen rate), the period is learned again. The time never goes back.
 *
 */

/**
 * @typedef {Object} SteadyTimeProps
 * @property {number} maximumErrorShare
 * @property {number} samplesLimit
 */
class SteadyTime
{

    /**
     * @param {SteadyTimeProps} props
     */
    constructor(props)
    {
        /** @type {number} */
        this.maximumErrorShare = props.maximumErrorShare;
        /** @type {number} */
        this.samplesLimit = props.samplesLimit;
        /** @type {number} */
        this.period = 0;
        /** @type {number} */
        this.time = 0;
        /** @type {number} */
        this.receivedTime = 0;
        /** @type {number} */
        this.samples = 0;
        /** @type {number} */
        this.unexpectedTimes = 0;
    }

    /**
     * @param {number} time
     */
    restart(time)
    {
        this.period = 0;
        this.time = time;
        this.receivedTime = time;
        this.samples = 0;
        this.unexpectedTimes = 0;
    }

    /**
     * @param {number} receivedTime
     * @returns {number}
     */
    fetchTime(receivedTime)
    {
        let receivedDelta = receivedTime - this.receivedTime;
        this.receivedTime = receivedTime;
        let maximumError = this.period * this.maximumErrorShare;
        let isExpected = Math.abs(receivedDelta - this.countPeriods(receivedDelta, 1) * this.period) <= maximumError;
        this.unexpectedTimes = isExpected ? 0 : this.unexpectedTimes + 1;
        if(!this.period || this.unexpectedTimes >= this.samples){
            this.time = Math.max(this.time, receivedTime);
            this.period = receivedDelta;
            this.samples = 1;
            this.unexpectedTimes = 0;
            return this.time;
        }
        let elapsedTime = receivedTime - this.time;
        let periods = this.countPeriods(elapsedTime, 0);
        let error = Math.max(-maximumError, Math.min(elapsedTime - periods * this.period, maximumError));
        this.samples = Math.min(this.samples + 1, this.samplesLimit);
        let samplesFit = this.samples * (this.samples + 1);
        this.time += Math.max(0, periods * this.period + error * (4 * this.samples - 2) / samplesFit);
        this.period += error * 6 / samplesFit / Math.max(1, periods);
        return this.time;
    }

    /**
     * @param {number} elapsedTime
     * @param {number} minimum
     * @returns {number}
     */
    countPeriods(elapsedTime, minimum)
    {
        return this.period ? Math.max(minimum, Math.round(elapsedTime / this.period)) : minimum;
    }

}

module.exports.SteadyTime = SteadyTime;
