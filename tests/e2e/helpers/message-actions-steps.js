/**
 *
 * Reldens - Message Actions Steps
 *
 * The message actions calls counted only for the given senders session ids and acts (LiveObjectsOverrides, the other
 * calls just run the method) and awaited until the method finished the given count, so a spec reads the state only once
 * the server handled every message it sent: the executeMessageActions of a live feature object (by its path in the
 * features list, like the inventory or the rewards claim message actions) or the executeSceneMessageActions of a scene
 * room (by its room name, every message action of the room, like the drops pick up of the rewards), or another method
 * of the room given by its key, like the executeMovePlayerActions that runs a player move after the message actions;
 * and the messages of the given senders session ids (all of them when none is given) sent and awaited until the scene
 * room of the given page finished the given count.
 *
 */

const { expect } = require('@playwright/test');
const { SecurityApi } = require('./security-api');
const { GameplayE2eStateApi } = require('./gameplay-e2e-state-api');
const { Navigation } = require('./navigation');
const { TimeConstants } = require('./time-constants');

class MessageActionsSteps
{

    static FEATURE = 'feature';
    static ROOM = 'room';
    static HANDLED_METHODS = {feature: 'executeMessageActions', room: 'executeSceneMessageActions'};
    static MOVE_METHOD = 'executeMovePlayerActions';
    static TARGET_KEYS = {feature: 'featurePath', room: 'roomName'};

    static async countHandled(
        context,
        overrideKind,
        callsKey,
        sessionIds,
        acts,
        methodKey = MessageActionsSteps.HANDLED_METHODS[overrideKind]
    ){
        let override = await SecurityApi.request(
            context.gameConfig,
            'POST',
            '/api/e2e/live-objects/'+overrideKind+'-method-override',
            {
                group: context.e2eGroup,
                [MessageActionsSteps.TARGET_KEYS[overrideKind]]: callsKey,
                methodKey,
                sessionIds,
                acts
            }
        );
        expect(override.sessionIds, 'The '+callsKey+' messages of the senders are counted: '+override.error)
            .toEqual(sessionIds);
    }

    static async expectHandled(
        context,
        overrideKind,
        callsKey,
        sentCount,
        message,
        methodKey = MessageActionsSteps.HANDLED_METHODS[overrideKind]
    ){
        await expect.poll(
            async () => (await GameplayE2eStateApi.fetchRoomMethodFailures(
                context.gameConfig,
                callsKey,
                methodKey
            )).finished,
            {message, timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(sentCount);
    }

    static async sendRoomHandled(
        context,
        roomPage,
        sessionIds,
        acts,
        sentCount,
        sendMessages,
        methodKey = MessageActionsSteps.HANDLED_METHODS.room
    ){
        let roomName = await Navigation.getCurrentRoomName(roomPage);
        await MessageActionsSteps.countHandled(context, MessageActionsSteps.ROOM, roomName, sessionIds, acts, methodKey);
        await sendMessages();
        await MessageActionsSteps.expectHandled(
            context,
            MessageActionsSteps.ROOM,
            roomName,
            sentCount,
            'The '+roomName+' room handled the sent messages',
            methodKey
        );
    }

}

module.exports.MessageActionsSteps = MessageActionsSteps;
