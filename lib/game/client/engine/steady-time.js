/**
 *
 * Reldens - SteadyTime
 *
 * Returns an even time for the frames of the screen: they are drawn on a regular period, but the time the browser gives
 * to each one can be off, and moving the camera with the received times gives every step of the map a different length,
 * which is seen as a jitter. The period is not known, so it is learned from the received times: the shares of the error
 * applied to the time and to the period are the ones of a least squares fit over the last samples, with the error
 * limited to the maximum share of the period. The skipped frames are counted as whole periods, so they are still real
 * time. When the time between frames is not a whole number of periods for as many frames in a row as the learned samples
 * (another screen rate), the period is learned again.
 *
 */

const { SteadyPeriodTime } = require('./steady-period-time');

/**
 * @typedef {Object} SteadyTimeProps
 * @property {number} maximumErrorShare
 * @property {number} samplesLimit
 */
class SteadyTime extends SteadyPeriodTime
{

    /**
     * @param {SteadyTimeProps} props
     */
    constructor(props)
    {
        super({
            period: 0,
            earlyErrorShare: props.maximumErrorShare,
            lateErrorShare: props.maximumErrorShare,
            samplesLimit: props.samplesLimit
        });
        /** @type {number} */
        this.maximumErrorShare = props.maximumErrorShare;
        /** @type {number} */
        this.receivedTime = 0;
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
        let expectedDelta = Math.max(1, Math.round(receivedDelta / this.period)) * this.period;
        let isExpected = Math.abs(receivedDelta - expectedDelta) <= this.period * this.maximumErrorShare;
        this.unexpectedTimes = isExpected ? 0 : this.unexpectedTimes + 1;
        if(!this.period || this.unexpectedTimes >= this.samples){
            this.period = receivedDelta;
            this.unexpectedTimes = 0;
            return this.startSamples(receivedTime);
        }
        let periods = Math.max(0, Math.round((receivedTime - this.time) / this.period));
        let error = this.addSample(receivedTime, periods);
        let samplesFit = this.samples * (this.samples + 1);
        this.moveTime(periods, error * (4 * this.samples - 2) / samplesFit);
        this.period += error * 6 / samplesFit / Math.max(1, periods);
        return this.time;
    }

}

module.exports.SteadyTime = SteadyTime;
