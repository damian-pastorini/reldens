/**
 *
 * Reldens - Server Events Api
 *
 * The spec side of ServerEventsRecorder: starts recording the given server events for the spec group (the group reset
 * removes its listeners and records) and reads the summarized arguments of every emit of one event, so a spec proves
 * each event fired exactly once with the same data on its path; the emits of several events kept by the given check
 * are read per event in the given order, so a spec proves each path fires its own event and none of the others. A spec
 * sending messages the server refuses without an answer sends them from the player page and waits until the recorded
 * reldens.beforeSceneExecuteMessages of that player session counts every one (the count takes every message of the session, so it waits for every message the
 * page sent recording holds, like the movement stop a click also sends), the recorder is added after the plugins
 * listeners, so every one of them
 * (the death revive answers, the resurrection ad and skin tickets gates) already ran for each sent message (the room
 * message actions run after the event); the session count before the sends is read apart, for the messages a page
 * click sends. The stats updates of a player ("reldens.savePlayerStatsUpdateClient", the room
 * savePlayerStats with its client, its player and its room) are expected by count for one session. The recorded emits
 * of an event for one session (the session summary of the given event property) are counted and awaited, like the
 * reldens.joinRoomEnd of the page session join or the reldens.battleEnded of a kill (recorded before, the recorder
 * listener runs after every plugin listener, like the login rewards handlers or the kill rewards, since the events
 * manager awaits them in order).
 *
 */

const { expect } = require('@playwright/test');
const { SecurityApi } = require('./security-api');
const { RoomMessagesRecorder } = require('./room-messages-recorder');
const { TimeConstants } = require('./time-constants');

class ServerEventsApi
{

    static SCENE_MESSAGES_EVENT = 'reldens.beforeSceneExecuteMessages';
    static SCENE_MESSAGES_PLAYER_KEY = 'playerSchema';
    static STATS_UPDATE_EVENT = 'reldens.savePlayerStatsUpdateClient';
    static JOIN_ROOM_END_EVENT = 'reldens.joinRoomEnd';
    static BATTLE_ENDED_EVENT = 'reldens.battleEnded';

    static async record(context, eventNames)
    {
        let recording = await SecurityApi.request(context.gameConfig, 'POST', '/api/e2e/server-events/record', {
            group: context.e2eGroup,
            eventNames
        });
        expect(recording.listening, 'The server records the events').toEqual(eventNames);
    }

    static async fetchRecorded(context, eventName)
    {
        return (await SecurityApi.request(
            context.gameConfig,
            'GET',
            '/api/e2e/server-events/recorded?'+new URLSearchParams({group: context.e2eGroup, eventName}).toString()
        )).events;
    }

    static async fetchRecordedByEvent(context, eventNames, isExpectedEmit)
    {
        let recordedByEvent = [];
        for(let eventName of eventNames){
            recordedByEvent.push((await ServerEventsApi.fetchRecorded(context, eventName)).filter(isExpectedEmit));
        }
        return recordedByEvent;
    }

    static async expectStatsUpdates(context, sessionId, roomName, count, message)
    {
        let sessionSummary = 'sessionId:'+sessionId;
        await expect.poll(
            async () => (await ServerEventsApi.fetchRecorded(context, ServerEventsApi.STATS_UPDATE_EVENT)).filter(
                eventData => eventData.includes(sessionSummary)
            ),
            {message, timeout: TimeConstants.SERVER_RESPONSE}
        ).toEqual(new Array(count).fill([sessionSummary, sessionSummary, 'roomName:'+roomName]));
    }

    static async fetchSessionEventsCount(context, eventName, propertyKey, sessionId)
    {
        return (await ServerEventsApi.fetchRecorded(context, eventName)).filter(
            eventData => 'sessionId:'+sessionId === eventData.shift()[propertyKey]
        ).length;
    }

    static async expectSessionEventsCount(context, eventName, propertyKey, sessionId, count, message)
    {
        await expect.poll(
            async () => await ServerEventsApi.fetchSessionEventsCount(context, eventName, propertyKey, sessionId),
            {message, timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(count);
    }

    static async expectJoinListenersRan(context, page, message)
    {
        let sessionId = await page.evaluate(() => window.reldens.activeRoomEvents.room.sessionId);
        await ServerEventsApi.expectSessionEventsCount(
            context,
            ServerEventsApi.JOIN_ROOM_END_EVENT,
            'client',
            sessionId,
            1,
            message
        );
    }

    static async countSceneListeners(context, sessionId)
    {
        await ServerEventsApi.record(context, [ServerEventsApi.SCENE_MESSAGES_EVENT]);
        return await ServerEventsApi.fetchSessionEventsCount(
            context,
            ServerEventsApi.SCENE_MESSAGES_EVENT,
            ServerEventsApi.SCENE_MESSAGES_PLAYER_KEY,
            sessionId
        );
    }

    static async expectSceneListenersRan(context, sessionId, baseline, sentCount, message)
    {
        await ServerEventsApi.expectSessionEventsCount(
            context,
            ServerEventsApi.SCENE_MESSAGES_EVENT,
            ServerEventsApi.SCENE_MESSAGES_PLAYER_KEY,
            sessionId,
            baseline + sentCount,
            message+': every sent message ran the scene listeners'
        );
    }

    static async runAndAwaitSceneListeners(context, sessionId, acts, sendMessages, message)
    {
        await RoomMessagesRecorder.startSentRecording(context.page);
        let baseline = await ServerEventsApi.countSceneListeners(context, sessionId);
        await RoomMessagesRecorder.start(context.page);
        await sendMessages();
        let sentActs = await RoomMessagesRecorder.expectSent(context.page, acts, message);
        await ServerEventsApi.expectSceneListenersRan(context, sessionId, baseline, sentActs.length, message);
        return sentActs.filter(sentAct => acts.includes(sentAct));
    }

    static async sendAndAwaitSceneListeners(context, sessionId, messages, message)
    {
        let sentActs = await ServerEventsApi.runAndAwaitSceneListeners(
            context,
            sessionId,
            messages.map(sentMessage => sentMessage.act),
            async () => await RoomMessagesRecorder.sendMessages(context.page, messages),
            message
        );
        expect(sentActs, message+': every message was sent').toHaveLength(messages.length);
    }

    static async doubleClickAndAwaitSceneListeners(context, sessionId, selector, act, message)
    {
        return await ServerEventsApi.runAndAwaitSceneListeners(
            context,
            sessionId,
            [act],
            async () => await context.page.locator(selector).dblclick(),
            message
        );
    }

}

module.exports.ServerEventsApi = ServerEventsApi;
