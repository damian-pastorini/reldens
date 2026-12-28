/**
 *
 * Reldens - WorldTimer
 *
 * Manages the physics world step timing and callback execution for the game loop. It counts the steps and the time
 * spent on them, read and reset by fetchStepsUsage() (the server health rooms usage). The tick callbacks run on every
 * timer call after the step, also while the steps are paused, and their time is not counted as steps time. On a fixed
 * step world with the step time correction every step is scheduled from the time the previous one was due, so the late
 * timers do not slow the world down; a world more than one step behind drops that time, so it never runs a steps burst.
 * A world without fixed steps (the gravity rooms) is stepped by the time since the previous call (since the timer
 * creation for the first one), so it runs one physics step per step time.
 *
 */

const { Logger, sc } = require('@reldens/utils');

/**
 * @typedef {Object} WorldTimerProps
 * @property {Object} [clockInstance]
 * @property {Array<function(): void>} [callbacks]
 * @property {Array<function(): void>} [tickCallbacks]
 */
class WorldTimer
{

    /**
     * @param {WorldTimerProps} props
     */
    constructor(props)
    {
        /** @type {Object|boolean} */
        this.clockInstance = sc.get(props, 'clockInstance', false);
        /** @type {Array<function(): void>} */
        this.callbacks = sc.get(props, 'callbacks', []);
        /** @type {Array<function(): void>} */
        this.tickCallbacks = sc.get(props, 'tickCallbacks', []);
        /** @type {Object} */
        this.worldTimer = {};
        /** @type {boolean} */
        this.paused = false;
        /** @type {number} */
        this.lastCallTime = Date.now() / 1000;
        /** @type {number} */
        this.stepTime = 0;
        /** @type {number} */
        this.nextStepTime = 0;
        /** @type {number} */
        this.startedTime = (new Date()).getTime();
        /** @type {number} */
        this.currentTime = this.startedTime;
        /** @type {number} */
        this.stepsCount = 0;
        /** @type {number} */
        this.stepsDurationMs = 0;
    }

    /**
     * @param {Object} world
     * @returns {void}
     */
    startWorldSteps(world)
    {
        if(!world){
            Logger.error('World instance invalid.', {world});
            return;
        }
        this.stepTime = 1000 * world.timeStep;
        if(this.clockInstance){
            //Logger.debug('WorldTimes using clock instance.');
            this.worldTimer = this.clockInstance.setInterval(() => {
                this.setIntervalCallback(world);
            }, this.stepTime);
            return;
        }
        if(world.useFixedWorldStep && world.stepTimeCorrection){
            this.nextStepTime = performance.now();
            this.scheduleNextStep(world);
            return;
        }
        //Logger.debug('WorldTimes using setInterval.');
        this.worldTimer = setInterval(() => {
            this.setIntervalCallback(world);
        }, this.stepTime);
    }

    /**
     * @param {Object} world
     * @returns {void}
     */
    scheduleNextStep(world)
    {
        let now = performance.now();
        this.nextStepTime += this.stepTime;
        if(this.nextStepTime < now){
            this.nextStepTime = now + this.stepTime;
        }
        this.worldTimer = setTimeout(() => {
            this.scheduleNextStep(world);
            this.setIntervalCallback(world);
        }, this.nextStepTime - now);
    }

    /**
     * @param {Object} world
     * @returns {void}
     */
    setIntervalCallback(world)
    {
        if(!this.paused){
            let stepStartTime = performance.now();
            this.currentTime += this.stepTime;
            this.stepWorld(world);
            this.executeCallbacks(this.callbacks);
            this.stepsCount++;
            this.stepsDurationMs += performance.now() - stepStartTime;
        }
        this.executeCallbacks(this.tickCallbacks);
    }

    /**
     * @returns {{stepsCount: number, stepsDurationMs: number}}
     */
    fetchStepsUsage()
    {
        let stepsUsage = {stepsCount: this.stepsCount, stepsDurationMs: this.stepsDurationMs};
        this.stepsCount = 0;
        this.stepsDurationMs = 0;
        return stepsUsage;
    }

    /**
     * @param {Object} world
     * @returns {void}
     */
    stepWorld(world)
    {
        if(world.useFixedWorldStep){
            world.step(world.timeStep);
            return;
        }
        this.stepWorldWithSubSteps(world);
    }

    /**
     * @param {Array<function(): void>} callbacks
     * @returns {void}
     */
    executeCallbacks(callbacks)
    {
        for(let callback of callbacks){
            callback();
        }
    }

    /**
     * @param {Object} world
     * @returns {void}
     */
    stepWorldWithSubSteps(world)
    {
        let now = Date.now() / 1000;
        let timeSinceLastCall = now - this.lastCallTime;
        this.lastCallTime = now;
        world.step(world.timeStep, timeSinceLastCall, world.maxSubSteps);
    }

}

module.exports.WorldTimer = WorldTimer;
