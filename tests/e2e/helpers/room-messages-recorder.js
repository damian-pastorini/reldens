/**
 *
 * Reldens - Room Messages Recorder
 *
 * Records every message the server sends to the active room of the page (the listener is added once per room and the
 * start clears the recorded list), records every message the page sends to its active room (the room send wrapped
 * once per room, the start clears the sent list) and reads the sent messages of an action or checks the page sent
 * the given actions and reads every sent action (a click on the page also sends the movement stop), pings the room
 * (the server answers on the same connection, so every message it sent to the page before has arrived and was
 * handled), reads the
 * recorded messages of an action (also after a room ping), waits for one, and sends raw messages to the room: any
 * message, several messages in the same page tick (so they overlap on the server), and an object message with the id
 * the client uses for that object, so the
 * specs send the exact payloads a modified client could send. The scene change recording keeps its own list (the
 * changing scene, changed scene and reconnect acts the active room receives, each with whether it is about the page
 * player and its scene), so a change point walk can tell which scene change message never arrived.
 *
 */

const { expect } = require('@playwright/test');
const { TimeConstants } = require('./time-constants');
const { GameConst } = require('../../../lib/game/constants');

class RoomMessagesRecorder
{

    static async start(page)
    {
        await page.evaluate(() => {
            let room = window.reldens.activeRoomEvents.room;
            window.e2eRoomMessages = [];
            if(window.e2eRecordedRoomId === room.roomId){
                return;
            }
            window.e2eRecordedRoomId = room.roomId;
            room.onMessage('*', (message) => {
                if(window.e2eRecordedRoomId === room.roomId && message && 'object' === typeof message){
                    window.e2eRoomMessages.push(message);
                }
            });
        });
    }

    static async startSentRecording(page)
    {
        await page.evaluate(() => {
            let room = window.reldens.activeRoomEvents.room;
            window.e2eSentRoomMessages = [];
            if(window.e2eSentRecordedRoomId === room.roomId){
                return;
            }
            window.e2eSentRecordedRoomId = room.roomId;
            let roomSend = room.send.bind(room);
            room.send = (type, message) => {
                window.e2eSentRoomMessages.push(message);
                return roomSend(type, message);
            };
        });
    }

    static async fetchSent(page, act)
    {
        return page.evaluate(
            (expectedAct) => (window.e2eSentRoomMessages || []).filter(message => expectedAct === message?.act),
            act
        );
    }

    static async expectSent(page, acts, message)
    {
        let sentActs = await page.evaluate(
            () => (window.e2eSentRoomMessages || []).map(sentMessage => sentMessage?.act)
        );
        expect(acts.filter(act => !sentActs.includes(act)), message+': the page sent these messages').toEqual([]);
        return sentActs;
    }

    static async startSceneChangeRecording(page)
    {
        await page.evaluate((acts) => {
            let room = window.reldens.activeRoomEvents.room;
            window.e2eSceneChangeMessages = [];
            room.onMessage('*', (message) => {
                if(message && acts.includes(message.act)){
                    window.e2eSceneChangeMessages.push(
                        [message.act, room.sessionId === message.id, message.scene || '']
                    );
                }
            });
        }, [GameConst.CHANGING_SCENE, GameConst.CHANGED_SCENE, GameConst.RECONNECT]);
    }

    static async fetchMessages(page, act)
    {
        return page.evaluate(
            (expectedAct) => (window.e2eRoomMessages || []).filter(message => expectedAct === message.act),
            act
        );
    }

    static async ping(page)
    {
        await page.evaluate(() => {
            window.e2eRoomPingAnswered = false;
            window.reldens.activeRoomEvents.room.ping(() => {
                window.e2eRoomPingAnswered = true;
            });
        });
        await page.waitForFunction(() => window.e2eRoomPingAnswered, null, {timeout: TimeConstants.SERVER_RESPONSE});
    }

    static async fetchReceived(page, act)
    {
        await RoomMessagesRecorder.ping(page);
        return await RoomMessagesRecorder.fetchMessages(page, act);
    }

    static async waitForMessage(page, act, timeout)
    {
        await page.waitForFunction(
            (expectedAct) => (window.e2eRoomMessages || []).some(message => expectedAct === message.act),
            act,
            {timeout}
        );
    }

    static async sendMessage(page, message)
    {
        await page.evaluate((roomMessage) => window.reldens.activeRoomEvents.send(roomMessage), message);
    }

    static async sendMessages(page, messages)
    {
        await page.evaluate((roomMessages) => {
            for(let roomMessage of roomMessages){
                window.reldens.activeRoomEvents.send(roomMessage);
            }
        }, messages);
    }

    static async sendObjectMessage(page, objectKey, message)
    {
        return page.evaluate((args) => {
            let objectsAnimations = window.reldens.getActiveScene().objectsAnimations;
            let objectAnimation = objectsAnimations[args.objectKey]
                || Object.values(objectsAnimations).find(animation => animation.asset_key === args.objectKey);
            if(!objectAnimation){
                return false;
            }
            let objectId = objectAnimation.key === objectAnimation.asset_key ? objectAnimation.id : objectAnimation.key;
            window.reldens.activeRoomEvents.send(Object.assign({}, args.message, {id: objectId}));
            return objectId;
        }, {objectKey, message});
    }

}

module.exports.RoomMessagesRecorder = RoomMessagesRecorder;
