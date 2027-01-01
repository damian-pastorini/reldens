/**
 *
 * Reldens - SteadyPeriodTime
 *
 * Base of the classes that return an even time for something received on a regular period: SteadyTime (the frames of the
 * screen) and SteadyPatchesTime (the state patches of the server). Each class counts the periods passed since the last
 * time and gives the share of the error to apply, everything else is here: startSamples begins from a received time,
 * addSample counts the sample and returns the error against the expected time (the last time plus the passed periods)
 * limited to the early and late shares of the period, and moveTime applies it, so the time never goes back.
 *
 */

/**
 * @typedef {Object} SteadyPeriodTimeProps
 * @property {number} period
 * @property {number} earlyErrorShare
 * @property {number} lateErrorShare
 * @property {number} samplesLimit
 */
class SteadyPeriodTime
{

    /**
     * @param {SteadyPeriodTimeProps} props
     */
    constructor(props)
    {
        /** @type {number} */
        this.period = props.period;
        /** @type {number} */
        this.earlyErrorShare = props.earlyErrorShare;
        /** @type {number} */
        this.lateErrorShare = props.lateErrorShare;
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
    startSamples(receivedTime)
    {
        this.time = Math.max(this.time, receivedTime);
        this.samples = 1;
        return this.time;
    }

    /**
     * @param {number} receivedTime
     * @param {number} periods
     * @returns {number}
     */
    addSample(receivedTime, periods)
    {
        this.samples = Math.min(this.samples + 1, this.samplesLimit);
        return Math.max(
            -this.period * this.earlyErrorShare,
            Math.min(receivedTime - this.time - periods * this.period, this.period * this.lateErrorShare)
        );
    }

    /**
     * @param {number} periods
     * @param {number} appliedError
     * @returns {number}
     */
    moveTime(periods, appliedError)
    {
        this.time += Math.max(0, periods * this.period + appliedError);
        return this.time;
    }

}

module.exports.SteadyPeriodTime = SteadyPeriodTime;
