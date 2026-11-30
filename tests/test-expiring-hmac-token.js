/**
 *
 * Reldens - Test Expiring HMAC Token
 *
 */

const { BaseTest } = require('./base-test');
const { ExpiringHmacToken } = require('../lib/game/server/expiring-hmac-token');

class TestExpiringHmacToken extends BaseTest
{

    constructor(config)
    {
        super(config);
        this.secret = 'test-secret';
        this.expirationMs = 60000;
        this.email = 'user@reldens.com';
        this.passwordHash = 'salt:hash';
    }

    async testTheResetTokenIsValidBeforeExpiration()
    {
        await this.test('the reset token is valid for the same email and password hash before expiration', async () => {
            let expiringHmacToken = new ExpiringHmacToken({secret: this.secret});
            let now = Date.now();
            let token = expiringHmacToken.generate([this.email, this.passwordHash], now+this.expirationMs);
            this.assert.strictEqual(expiringHmacToken.validate([this.email, this.passwordHash], token, now), true);
        });
    }

    async testTheResetTokenIsInvalidAfterExpiration()
    {
        await this.test('the reset token is invalid after the expiration time', async () => {
            let expiringHmacToken = new ExpiringHmacToken({secret: this.secret});
            let now = Date.now();
            let expiresAt = now+this.expirationMs;
            let token = expiringHmacToken.generate([this.email, this.passwordHash], expiresAt);
            this.assert.strictEqual(expiringHmacToken.validate([this.email, this.passwordHash], token, expiresAt+1), false);
        });
    }

    async testTheResetTokenIsInvalidAfterThePasswordChanged()
    {
        await this.test('the reset token is invalid once the user password hash changed', async () => {
            let expiringHmacToken = new ExpiringHmacToken({secret: this.secret});
            let now = Date.now();
            let token = expiringHmacToken.generate([this.email, this.passwordHash], now+this.expirationMs);
            this.assert.strictEqual(expiringHmacToken.validate([this.email, 'new-salt:new-hash'], token, now), false);
        });
    }

    async testTheTokenIsInvalidWithAnotherSecret()
    {
        await this.test('the token is invalid when validated with another secret', async () => {
            let now = Date.now();
            let token = new ExpiringHmacToken({secret: this.secret}).generate(['victim'], now+this.expirationMs);
            let otherSecretToken = new ExpiringHmacToken({secret: 'other-secret'});
            this.assert.strictEqual(otherSecretToken.validate(['victim'], token, now), false);
        });
    }

    async testTheTokenIsInvalidWhenTheExpirationIsTampered()
    {
        await this.test('the token is invalid when the expiration time is modified', async () => {
            let expiringHmacToken = new ExpiringHmacToken({secret: this.secret});
            let now = Date.now();
            let token = expiringHmacToken.generate(['victim'], now+this.expirationMs);
            let tamperedToken = (now+this.expirationMs*2)+token.substring(token.indexOf('.'));
            this.assert.strictEqual(expiringHmacToken.validate(['victim'], tamperedToken, now), false);
        });
    }

    async testTheMalformedTokenIsRejectedWithoutThrowing()
    {
        await this.test('a token with a multi-byte signature of the expected length is rejected', async () => {
            let expiringHmacToken = new ExpiringHmacToken({secret: this.secret});
            let now = Date.now();
            let malformedToken = (now+this.expirationMs)+'.'+'a'.repeat(63)+'é';
            let tokenValues = [this.email, this.passwordHash];
            this.assert.strictEqual(expiringHmacToken.validate(tokenValues, malformedToken, now), false);
        });
    }

    async testTheTokenWithoutTheExpectedFormatIsRejected()
    {
        await this.test('the tokens without the expiration and hex signature format are rejected', async () => {
            let expiringHmacToken = new ExpiringHmacToken({secret: this.secret});
            let now = Date.now();
            let validToken = expiringHmacToken.generate([this.email], now+this.expirationMs);
            this.assert.strictEqual(expiringHmacToken.validate([this.email], validToken+'.extra', now), false);
            this.assert.strictEqual(expiringHmacToken.validate([this.email], validToken.toUpperCase(), now), false);
            this.assert.strictEqual(expiringHmacToken.validate([this.email], validToken, now), true);
        });
    }

    async testTheTokenIsNotGeneratedWithoutSecret()
    {
        await this.test('the token is not generated without a secret', async () => {
            let expiringHmacToken = new ExpiringHmacToken({secret: ''});
            this.assert.strictEqual(expiringHmacToken.generate(['victim'], Date.now()+this.expirationMs), false);
        });
    }

    async testAUsedTokenIsRejectedUntilItExpires()
    {
        await this.test('a token is marked used once, rejected again until it expires and dropped from the used list by the next mark', async () => {
            let expiringHmacToken = new ExpiringHmacToken({secret: this.secret});
            let now = Date.now();
            let token = expiringHmacToken.generate([this.email], now+this.expirationMs);
            let otherToken = expiringHmacToken.generate([this.passwordHash], now+this.expirationMs+5);
            let usedResults = [
                expiringHmacToken.markUsed(token, now),
                expiringHmacToken.markUsed(token, now+this.expirationMs)
            ];
            let usedBeforeExpiration = Object.keys(expiringHmacToken.usedTokens);
            let isOtherMarkedAfterExpiration = expiringHmacToken.markUsed(otherToken, now+this.expirationMs+1);
            this.assert.deepStrictEqual(
                [usedResults, usedBeforeExpiration, isOtherMarkedAfterExpiration, Object.keys(expiringHmacToken.usedTokens)],
                [[true, false], [token], true, [otherToken]]
            );
        });
    }

    async testATokenLifetimeIsCheckedBeforeAnyHmacWork()
    {
        await this.test('a well formed token is within a lifetime when it expires inside it, a malformed or later expiring one is not', async () => {
            let expiringHmacToken = new ExpiringHmacToken({secret: this.secret});
            let now = Date.now();
            this.assert.deepStrictEqual(
                [
                    expiringHmacToken.isWithinLifetime(expiringHmacToken.generate([this.email], now+1000), now, 1000),
                    expiringHmacToken.isWithinLifetime(expiringHmacToken.generate([this.email], now+1001), now, 1000),
                    expiringHmacToken.isWithinLifetime('9999999999999999.not-a-signature', now, 1000),
                    expiringHmacToken.isWithinLifetime(false, now, 1000)
                ],
                [true, false, false, false]
            );
        });
    }

}

module.exports.TestExpiringHmacToken = TestExpiringHmacToken;
