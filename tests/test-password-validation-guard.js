/**
 *
 * Reldens - Test Password Validation Guard
 *
 * Tests the reserved password validations of the login checks (ISSUE #617): a resolved validation answers its result,
 * a rejected validation is logged with the given error message, the identity and its error and answers the rejected
 * result, a validation over the cap is logged with the limit message and never runs, and every finished validation
 * releases its reservation so the next one runs.
 *
 */

const { BaseTest } = require('./base-test');
const { PasswordValidationGuard } = require('../lib/game/server/password-validation-guard');
const { LoggerOutputCapture } = require('./fixtures/logger-output-capture');
const { Logger } = require('@reldens/utils');

class TestPasswordValidationGuard extends BaseTest
{

    constructor(config)
    {
        super(config);
        this.messages = {limit: 'Password validations limit reached.', error: 'Password validation error.'};
        this.rejectedResult = {error: 'rejected'};
    }

    async runReserved(guard, reservedValidation, logLevel = Logger.logLevels.error)
    {
        let reserved = {runs: 0};
        reserved.loggedText = await LoggerOutputCapture.capture(logLevel, async () => {
            reserved.result = await guard.runReserved(this.messages, 'player', async () => {
                reserved.runs++;
                return await reservedValidation();
            }, this.rejectedResult);
        });
        return reserved;
    }

    async testAResolvedValidationAnswersItsResult()
    {
        await this.test('a resolved reserved validation answers its result and releases its reservation', async () => {
            let guard = new PasswordValidationGuard({maxPendingValidations: 1});
            let reserved = await this.runReserved(guard, async () => ({user: {id: 1}}));
            this.assert.deepStrictEqual([reserved.result, reserved.runs, reserved.loggedText], [{user: {id: 1}}, 1, '']);
            this.assert.strictEqual(guard.pendingValidations, 0);
        });
    }

    async testARejectedValidationIsLoggedAndReleased()
    {
        await this.test('a rejected reserved validation is logged with the identity and its error, answers the rejected result and the next one runs', async () => {
            let guard = new PasswordValidationGuard({maxPendingValidations: 1});
            let reserved = await this.runReserved(guard, async () => {
                throw {message: 'The users storage is not available.'};
            });
            this.assert.strictEqual(reserved.result, this.rejectedResult);
            this.assert.ok(reserved.loggedText.includes(this.messages.error), reserved.loggedText);
            this.assert.ok(reserved.loggedText.includes('player'), reserved.loggedText);
            this.assert.ok(reserved.loggedText.includes('The users storage is not available.'), reserved.loggedText);
            this.assert.strictEqual(guard.pendingValidations, 0);
            let nextReserved = await this.runReserved(guard, async () => true);
            this.assert.deepStrictEqual([nextReserved.result, nextReserved.runs], [true, 1]);
        });
    }

    async testAValidationOverTheCapNeverRuns()
    {
        await this.test('a reserved validation over the cap is logged with the limit message and never runs', async () => {
            let guard = new PasswordValidationGuard({maxPendingValidations: 1});
            guard.pendingValidations = 1;
            let reserved = await this.runReserved(guard, async () => true, Logger.logLevels.warning);
            this.assert.deepStrictEqual([reserved.result, reserved.runs], [this.rejectedResult, 0]);
            this.assert.ok(reserved.loggedText.includes(this.messages.limit), reserved.loggedText);
            this.assert.strictEqual(guard.pendingValidations, 1);
        });
    }

}

module.exports.TestPasswordValidationGuard = TestPasswordValidationGuard;
