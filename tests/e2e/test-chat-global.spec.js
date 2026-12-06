/**
 *
 * Reldens - Test Chat Global
 *
 * Tests the global chat room of the group players (ChatSteps, the messages each client receives recorded from the
 * scene room and the global chat room, and the stored chat rows of the sender): a rejected global message (disabled
 * for the group) reaches only the sender; a second global or private message inside the cooldown is dropped; tampered
 * messages with a blank or non string text, with no "#" or "@" (which still uses the cooldown) or a global message
 * ending in "@" and a space are delivered to nobody and store no row; a message over the stored text column (the limit
 * raised for the group) is still broadcast and stores no row; a global and a private message with HTML (the bold
 * payload of tests/fixtures/markup-injection-payloads.json) are delivered and stored without the markup characters and
 * create no element; and a send with the chat room connection lost shows the connection lost modal to the sender and
 * reaches no other client. The tampered and markup cases run with a cooldown of 0, so only the checked rule can drop a
 * message (the message with no prefix is then sent with the cooldown back, once the server waited it,
 * ChatSteps.setPassedCooldown). A message that must arrive nowhere is checked once the server handled it and every
 * earlier message reached the other client (ChatSteps.sendHandled, ChatSteps.pingRooms).
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { ChatSteps } = require('./helpers/chat-steps');
const { E2eSeedAndRestoreApi } = require('./helpers/e2e-seed-and-restore-api');
const { TimeConstants } = require('./helpers/time-constants');
const { Selectors } = require('./selectors');
const { ChatConst } = require('../../lib/chat/constants');
const GameTranslations = require('../../lib/game/client/snippets/en_US');
const MarkupInjectionPayloads = require('../fixtures/markup-injection-payloads.json');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestChatGlobal
{

    static LIMIT_PATH = 'client/chat/messages/characterLimit';
    static GLOBAL_ENABLED_PATH = 'server/chat/messages/global_enabled';
    static OVER_COLUMN_LIMIT = 200;
    static OVER_COLUMN_LENGTH = 180;

    static async enter(context, withThird = false)
    {
        test.setTimeout(TimeConstants.forLongRun(TimeConstants.GAME_START * 4, context.longRun));
        return await ChatSteps.enterPlayers(context, withThird);
    }

    static async fetchStoredRows(gameConfig, text)
    {
        return await E2eSeedAndRestoreApi.loadRows(gameConfig, 'chat', {
            player_id: await E2eSeedAndRestoreApi.fetchRowId(gameConfig, 'players', {name: gameConfig.e2ePlayerName}),
            message: text
        });
    }

    static async expectTexts(page, chatType, expectedTexts, message)
    {
        await expect.poll(async () => await ChatSteps.fetchTexts(page, chatType), {message, timeout: TimeConstants.SERVER_RESPONSE})
            .toEqual(expectedTexts);
    }

    static async runRejectedTest(context)
    {
        await E2eSeedAndRestoreApi.overrideConfig(context.gameConfig, context.e2eGroup, TestChatGlobal.GLOBAL_ENABLED_PATH, false);
        await TestChatGlobal.enter(context);
        await ChatSteps.sendText(context.page, '#e2e-rejected-global');
        await TestChatGlobal.expectTexts(
            context.page,
            ChatConst.TYPES.ERROR,
            [ChatConst.SNIPPETS.GLOBAL_MESSAGE_NOT_ALLOWED],
            'The sender gets the rejection'
        );
        await ChatSteps.pingRooms([context.secondPage]);
        expect(await ChatSteps.fetchPlayersChat(context.secondPage), 'The other client sees nothing').toEqual([]);
    }

    static async runCooldownTest(context)
    {
        await TestChatGlobal.enter(context);
        let text = 'e2e-global-cooldown-'+Date.now();
        await ChatSteps.sendHandled(context, context.page, async () => {
            await ChatSteps.sendRaw(context.page, {[ChatConst.MESSAGE.KEY]: '#'+text}, true);
            await ChatSteps.sendRaw(context.page, {[ChatConst.MESSAGE.KEY]: '#'+text+'-dropped'}, true);
            await ChatSteps.sendRaw(context.page, {
                [ChatConst.MESSAGE.KEY]: '@'+context.gameConfig.e2ePlayerName2+' '+text+'-private-dropped',
                [ChatConst.CHAT_TO]: context.gameConfig.e2ePlayerName2
            }, true);
        }, 0, [context.secondPage]);
        expect(await ChatSteps.fetchTexts(context.secondPage), 'Only the first message passes').toEqual([text]);
    }

    static async runTamperedTest(context)
    {
        await ChatSteps.setPassedCooldown(context, 0);
        await TestChatGlobal.enter(context);
        for(let rawText of [9, '', '   ', 'e2e-no-prefix', '#e2e@x ']){
            await ChatSteps.sendHandled(context, context.page, async () => await ChatSteps.sendRaw(
                context.page,
                {[ChatConst.MESSAGE.KEY]: rawText},
                true
            ), 0, [context.secondPage]);
            expect(await TestChatGlobal.fetchStoredRows(context.gameConfig, String(rawText).replace('#', '')), 'No row').toEqual([]);
        }
        expect(await ChatSteps.fetchPlayersChat(context.secondPage), 'Nothing is delivered').toEqual([]);
        await ChatSteps.setPassedCooldown(context, ChatConst.MESSAGES_COOLDOWN_MS);
        await ChatSteps.sendHandled(context, context.page, async () => {
            await ChatSteps.sendRaw(context.page, {[ChatConst.MESSAGE.KEY]: 'e2e-no-prefix-cooldown'}, true);
            await ChatSteps.sendRaw(context.page, {[ChatConst.MESSAGE.KEY]: '#e2e-after-no-prefix'}, true);
        }, 0, [context.secondPage]);
        expect(await ChatSteps.fetchPlayersChat(context.secondPage), 'The message with no prefix uses the cooldown').toEqual([]);
    }

    static async runOverColumnTest(context)
    {
        await E2eSeedAndRestoreApi.overrideConfig(context.gameConfig, context.e2eGroup, TestChatGlobal.LIMIT_PATH, TestChatGlobal.OVER_COLUMN_LIMIT);
        await TestChatGlobal.enter(context);
        let text = 'g'.repeat(TestChatGlobal.OVER_COLUMN_LENGTH);
        await ChatSteps.sendRaw(context.page, {[ChatConst.MESSAGE.KEY]: '#'+text}, true);
        await TestChatGlobal.expectTexts(context.secondPage, ChatConst.TYPES.GLOBAL, [text], 'The long message is broadcast');
        expect(await TestChatGlobal.fetchStoredRows(context.gameConfig, text), 'No row is stored').toEqual([]);
    }

    static async countStoredTexts(gameConfig, messageType, text)
    {
        return (await E2eSeedAndRestoreApi.loadRows(gameConfig, 'chat', {
            player_id: await E2eSeedAndRestoreApi.fetchRowId(gameConfig, 'players', {name: gameConfig.e2ePlayerName}),
            message_type: messageType
        })).filter(row => text === String(row.message).trim()).length;
    }

    static async runMarkupTest(context)
    {
        await ChatSteps.setPassedCooldown(context, 0);
        await TestChatGlobal.enter(context);
        let cleanedText = MarkupInjectionPayloads.boldWithIdCleaned;
        let secondName = context.gameConfig.e2ePlayerName2;
        let sentMessages = [
            {type: ChatConst.TYPES.GLOBAL, data: {[ChatConst.MESSAGE.KEY]: '#'+MarkupInjectionPayloads.boldWithId}},
            {
                type: ChatConst.TYPES.PRIVATE,
                data: {
                    [ChatConst.MESSAGE.KEY]: '@'+secondName+' '+MarkupInjectionPayloads.boldWithId,
                    [ChatConst.CHAT_TO]: secondName
                }
            }
        ];
        for(let sent of sentMessages){
            let storedCount = await TestChatGlobal.countStoredTexts(context.gameConfig, sent.type, cleanedText);
            await ChatSteps.sendRaw(context.page, sent.data, true);
            await TestChatGlobal.expectTexts(
                context.secondPage,
                sent.type,
                [cleanedText],
                'The message of type '+sent.type+' arrives without the markup characters'
            );
            await expect.poll(
                async () => await TestChatGlobal.countStoredTexts(context.gameConfig, sent.type, cleanedText),
                {message: 'The message of type '+sent.type+' is stored without the markup characters', timeout: TimeConstants.SERVER_RESPONSE}
            ).toBe(storedCount + 1);
        }
        await ChatSteps.openChat(context.secondPage);
        await expect(context.secondPage.locator('#'+MarkupInjectionPayloads.boldWithIdElementId), 'No element is created')
            .toHaveCount(0);
    }

    static async runConnectionLostTest(context)
    {
        await TestChatGlobal.enter(context);
        await context.page.evaluate((globalKey) => window.reldens.joinedRooms[globalKey].connection.close(), ChatConst.CHAT_GLOBAL);
        await ChatSteps.sendText(context.page, '#e2e-connection-lost');
        await expect(context.page.locator(Selectors.reloadModal.message), 'The sender gets the connection lost modal')
            .toHaveText(GameTranslations.game.errors.connectionLost, {timeout: TimeConstants.SERVER_RESPONSE});
        await ChatSteps.pingRooms([context.secondPage]);
        expect(
            await ChatSteps.fetchTexts(context.secondPage, ChatConst.TYPES.GLOBAL),
            'The message sent on the lost connection arrives nowhere'
        ).toEqual([]);
    }

    static run()
    {
        test.describe('Chat Global', () => {
            test('rejected global message reaches only the sender', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestChatGlobal.runRejectedTest({page, secondPage, screenshots, gameConfig, e2eGroup, longRun});
            });
            test('global and private messages inside the cooldown are dropped', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestChatGlobal.runCooldownTest({page, secondPage, screenshots, gameConfig, e2eGroup, longRun});
            });
            test('tampered chat room messages are delivered to nobody with no row', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestChatGlobal.runTamperedTest({page, secondPage, screenshots, gameConfig, e2eGroup, longRun});
            });
            test('message over the stored column is broadcast with no row', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestChatGlobal.runOverColumnTest({page, secondPage, screenshots, gameConfig, e2eGroup, longRun});
            });
            test('global and private messages with HTML are delivered and stored without the markup characters', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestChatGlobal.runMarkupTest({page, secondPage, screenshots, gameConfig, e2eGroup, longRun});
            });
            test('send with the chat room connection lost shows the connection lost modal and reaches no other client', async ({ page, secondPage, screenshots, gameConfig, e2eGroup, longRun }) => {
                await TestChatGlobal.runConnectionLostTest({page, secondPage, screenshots, gameConfig, e2eGroup, longRun});
            });
        });
    }

}

TestChatGlobal.run();
