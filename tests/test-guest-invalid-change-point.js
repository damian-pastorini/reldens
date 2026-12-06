/**
 *
 * Reldens - Test Guest Invalid Change Point
 *
 * Tests the chat error line of a guest hitting a change point to a room not allowed to guests (ISSUE #628): the error
 * line is sent to the guest client and saved for the guest player and room as an error line, and a rejected save is
 * logged as "Save chat message error on guest invalid change point." with its error, after the line was sent.
 *
 */

const { BaseTest } = require('./base-test');
const { GuestInvalidChangePoint } = require('../lib/chat/server/event-listener/guest-invalid-change-point');
const { MessageFactory } = require('../lib/chat/message-factory');
const { ChatConst } = require('../lib/chat/constants');
const { LoggerOutputCapture } = require('./fixtures/logger-output-capture');
const { Logger } = require('@reldens/utils');

class TestGuestInvalidChangePoint extends BaseTest
{

    constructor(config)
    {
        super(config);
        this.snippet = ChatConst.SNIPPETS.GUEST_INVALID_CHANGE_POINT;
    }

    async sendGuestError(saveError)
    {
        let sent = {clientMessages: [], savedMessages: []};
        let event = {
            contactClient: {send: (messageType, message) => sent.clientMessages.push([messageType, message])},
            playerSchema: {player_id: 9, state: {room_id: 4}}
        };
        let chatManager = {
            saveMessage: async (...saveArgs) => {
                sent.savedMessages.push(saveArgs);
                if(saveError){
                    throw saveError;
                }
            }
        };
        sent.loggedText = await LoggerOutputCapture.capture(
            Logger.logLevels.error,
            async () => await new GuestInvalidChangePoint().sendMessage(event, chatManager)
        );
        this.assert.deepStrictEqual(
            sent.clientMessages,
            [['*', MessageFactory.create(ChatConst.TYPES.ERROR, this.snippet, {})]]
        );
        this.assert.deepStrictEqual(
            sent.savedMessages,
            [[MessageFactory.withDataToJson(this.snippet, {}), 9, 4, false, ChatConst.TYPES.ERROR]]
        );
        return sent.loggedText;
    }

    async testTheGuestErrorLineIsSentAndSaved()
    {
        await this.test('the guest invalid change point error line is sent to the guest and saved as an error line', async () => {
            this.assert.strictEqual(await this.sendGuestError(false), '');
        });
    }

    async testARejectedSaveIsLoggedAfterTheLineWasSent()
    {
        await this.test('a rejected save of the guest invalid change point line is logged with its error after the line was sent', async () => {
            let loggedText = await this.sendGuestError({message: 'The chat line could not be saved.'});
            this.assert.ok(
                loggedText.includes('Save chat message error on guest invalid change point.'),
                loggedText
            );
            this.assert.ok(loggedText.includes('The chat line could not be saved.'), loggedText);
        });
    }

}

module.exports.TestGuestInvalidChangePoint = TestGuestInvalidChangePoint;
