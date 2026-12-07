/**
 *
 * Reldens - Death Resolution Steps
 *
 * Counts the death resolutions of the actions feature (every playerDeathRelocator resolveDeath call once the spec
 * starts counting, through the MessageActionsSteps feature method override), so a spec reads the server state only
 * once the resolution it waits for finished: one resolution after a server wait of its timer time (ServerTimersSteps,
 * so every due timer already started its resolution and the calls count is final: exactly one started and finished),
 * like the automatic retry after a failed save or the death restored in a new session (the removed session timer is
 * cleared), or the game over time resolution held while a resurrection ad plays (held again every hold check, so at
 * least one); or no resolution after that server wait when the running resolution already revived the player (a
 * revive whose stats save failed schedules no retry).
 *
 */

const { expect } = require('@playwright/test');
const { MessageActionsSteps } = require('./message-actions-steps');
const { ServerTimersSteps } = require('./server-timers-steps');
const { GameplayE2eStateApi } = require('./gameplay-e2e-state-api');

class DeathResolutionSteps
{

    static RELOCATOR_PATH = 'actions/package/playerDeathRelocator';
    static RESOLVE_METHOD = 'resolveDeath';

    static async countResolutions(context)
    {
        await MessageActionsSteps.countHandled(
            context,
            MessageActionsSteps.FEATURE,
            DeathResolutionSteps.RELOCATOR_PATH,
            [],
            [],
            DeathResolutionSteps.RESOLVE_METHOD
        );
    }

    static async fetchResolutions(context)
    {
        return await GameplayE2eStateApi.fetchRoomMethodFailures(
            context.gameConfig,
            DeathResolutionSteps.RELOCATOR_PATH,
            DeathResolutionSteps.RESOLVE_METHOD
        );
    }

    static async expectOneResolutionAfter(context, waitMs, message)
    {
        await ServerTimersSteps.waitServerTimers(context, waitMs);
        await MessageActionsSteps.expectHandled(
            context,
            MessageActionsSteps.FEATURE,
            DeathResolutionSteps.RELOCATOR_PATH,
            1,
            message+': it ran once and finished',
            DeathResolutionSteps.RESOLVE_METHOD
        );
        expect(
            (await DeathResolutionSteps.fetchResolutions(context)).called,
            message+': every due timer started its resolution, no other one ran'
        ).toBe(1);
    }

    static async expectNoResolutionAfter(context, waitMs, message)
    {
        await ServerTimersSteps.waitServerTimers(context, waitMs);
        expect(await DeathResolutionSteps.fetchResolutions(context), message).toMatchObject({called: 0, finished: 0});
    }

    static async expectHeldResolution(context, timeout)
    {
        await expect.poll(
            async () => (await DeathResolutionSteps.fetchResolutions(context)).finished,
            {message: 'The game over time resolution ran and was held', timeout}
        ).toBeGreaterThan(0);
    }

}

module.exports.DeathResolutionSteps = DeathResolutionSteps;
