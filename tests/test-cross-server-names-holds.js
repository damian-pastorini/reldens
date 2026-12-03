/**
 *
 * Reldens - Test Cross Server Names Holds
 *
 * Tests the holds kept by a CrossServerNamesCheck for the names that match an Object prototype property (ISSUE #546):
 * the "__proto__" player name and username are held like any other value, by a local hold and by a received check, so
 * a second hold or check of the same value (in any case) is rejected, and the release and the expiration free them.
 *
 */

const { BaseTest } = require('./base-test');
const { CrossServerNamesCheck } = require('../lib/game/server/cross-server-names-check');
const { ServerMessengerPropsBuilder } = require('./fixtures/server-messenger-props-builder');
const { GameConst } = require('../lib/game/constants');

class TestCrossServerNamesHolds extends BaseTest
{

    constructor(config)
    {
        super(config);
        this.firstHoldId = 'h'.repeat(GameConst.NAMES_CHECK.HOLD_ID_LENGTH);
        this.secondHoldId = 'k'.repeat(GameConst.NAMES_CHECK.HOLD_ID_LENGTH);
    }

    createServer(routePath)
    {
        return new CrossServerNamesCheck(Object.assign(
            {
                serversUrls: ['http://server-a:8080'],
                usersManager: {
                    isNameAvailable: async () => true,
                    loadUserByUsername: async () => false,
                    loadUserByEmail: async () => false
                }
            },
            ServerMessengerPropsBuilder.create('http://server-b:8080', {}, 'shared-secret', routePath)
        ));
    }

    mapHolds(server)
    {
        let holds = [];
        for(let heldValue of server.heldValues){
            holds.push([heldValue.value, heldValue.holdId]);
        }
        return holds;
    }

    async testAPrototypeNameIsHeldLocallyLikeAnyOtherName()
    {
        await this.test('a local hold of the "__proto__" player name is kept, rejects a second hold and is released (ISSUE #546)', async () => {
            let server = this.createServer(GameConst.ROUTE_PATHS.CHECK_PLAYER_NAME);
            let results = [
                server.hold(['__proto__'], 1000, this.firstHoldId),
                this.mapHolds(server),
                server.hold(['__PROTO__'], 1000, this.secondHoldId)
            ];
            server.removeHolds(['__proto__'], this.secondHoldId);
            results.push(this.mapHolds(server));
            server.removeHolds(['__proto__'], this.firstHoldId);
            results.push(server.heldValues);
            this.assert.deepStrictEqual(results, [
                true,
                [['__proto__', this.firstHoldId]],
                false,
                [['__proto__', this.firstHoldId]],
                []
            ]);
        });
    }

    async testAPrototypeUsernameIsHeldByAReceivedCheck()
    {
        await this.test('a received check of the "__proto__" username is held, rejects a second check of the same name and expires (ISSUE #546)', async () => {
            let server = this.createServer(GameConst.ROUTE_PATHS.CHECK_USER_NAME);
            let checkAction = GameConst.NAMES_CHECK.CHECK_ACTION;
            let results = [
                await server.receiveAction(checkAction, this.firstHoldId, {values: ['__proto__', '__proto__@test.com']}),
                this.mapHolds(server),
                await server.receiveAction(checkAction, this.secondHoldId, {values: ['__Proto__', 'other@test.com']})
            ];
            server.removeExpiredHolds(Date.now()+GameConst.NAMES_CHECK.REMOTE_HOLD_MS);
            results.push(server.heldValues);
            this.assert.deepStrictEqual(results, [
                {isSuccess: true},
                [['__proto__', this.firstHoldId], ['__proto__@test.com', this.firstHoldId]],
                {isSuccess: false},
                []
            ]);
        });
    }

}

module.exports.TestCrossServerNamesHolds = TestCrossServerNamesHolds;
