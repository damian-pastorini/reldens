/**
 *
 * Reldens - Server Timers Steps
 *
 * A server wait of the given time (TradesProbe timers-passed endpoint, a server setTimeout started after every timer
 * the spec action set and due no earlier than them, so Node already ran those timers in expiry order when it answers),
 * used to prove a server timer ran (an invite time out, a drop disappear time) or that no timer of that time exists.
 *
 */

const { expect } = require('@playwright/test');
const { SecurityApi } = require('./security-api');

class ServerTimersSteps
{

    static async waitServerTimers(context, waitMs)
    {
        let waited = await SecurityApi.request(context.gameConfig, 'POST', '/api/e2e/trades/timers-passed', {waitMs});
        expect(waited.waitMs, 'The server timers ran for '+waitMs+'ms: '+waited.error).toBe(waitMs);
    }

}

module.exports.ServerTimersSteps = ServerTimersSteps;
