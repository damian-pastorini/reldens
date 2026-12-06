/**
 *
 * Reldens - Game Room Join
 *
 * Joins the game rooms from the tests process through the Colyseus client, as a client without a browser would do it,
 * from the IPv4 or the IPv6 local address, so the server sees two different request addresses. Returns whether the
 * join was accepted and the rejection message, an accepted join leaves the room right away. Also logs in, registers
 * new accounts and sends wrong password logins through those joins; and records the refused scene joins
 * ("reldens.joinRoomInvalid", ISSUE #589) to check a user got exactly one, with the room, its client, the join options
 * and the user model of that username, and whether it is a guest.
 *
 */

const { expect } = require('@playwright/test');
const { Client } = require('@colyseus/sdk');
const { SecurityApi } = require('./security-api');
const { ServerEventsApi } = require('./server-events-api');
const { TimeConstants } = require('./time-constants');
const { DirectFormSubmit } = require('./direct-form-submit');
const { GameConst } = require('../../../lib/game/constants');

class GameRoomJoin
{

    static IPV4_HOST = '127.0.0.1';
    static IPV6_HOST = '[::1]';
    static WRONG_PASSWORD = 'e2e-wrong-password';
    static ACCEPTED = {joined: true, error: ''};
    static REJECTED = {joined: false, error: GameConst.INVALID_LOGIN_MESSAGE};
    static JOIN_INVALID_EVENT = 'reldens.joinRoomInvalid';

    static async join(gameConfig, options, host = GameRoomJoin.IPV4_HOST, roomName = GameConst.ROOM_GAME)
    {
        let joinResult = {joined: false, error: ''};
        let joinedRoom = false;
        try {
            joinedRoom = await new Client(SecurityApi.hostUrl(gameConfig, host)).joinOrCreate(roomName, options);
        } catch(error){
            joinResult.error = error.message;
        }
        joinResult.joined = Boolean(joinedRoom);
        if(joinedRoom){
            await joinedRoom.leave();
        }
        return joinResult;
    }

    static createAccount(nameSuffix, email = '')
    {
        let account = {username: DirectFormSubmit.createUniqueName()+nameSuffix};
        account.email = email || account.username+'@yourgame.com';
        return account;
    }

    static async register(gameConfig, account, host = GameRoomJoin.IPV4_HOST)
    {
        return await GameRoomJoin.join(gameConfig, Object.assign(
            DirectFormSubmit.createRegistration(account.username, account.email, DirectFormSubmit.VALID_PASSWORD),
            {isNewUser: true}
        ), host);
    }

    static async createRegisteredAccount(gameConfig, nameSuffix, host = GameRoomJoin.IPV4_HOST)
    {
        let account = GameRoomJoin.createAccount(nameSuffix);
        expect(await GameRoomJoin.register(gameConfig, account, host), account.username).toEqual(GameRoomJoin.ACCEPTED);
        return account;
    }

    static async login(gameConfig, username, password, host = GameRoomJoin.IPV4_HOST)
    {
        return await GameRoomJoin.join(gameConfig, {username, password}, host);
    }

    static async failLogins(gameConfig, usernames, host = GameRoomJoin.IPV4_HOST)
    {
        for(let username of usernames){
            expect(await GameRoomJoin.login(gameConfig, username, GameRoomJoin.WRONG_PASSWORD, host), username).toEqual(
                GameRoomJoin.REJECTED
            );
        }
    }

    static async expectInvalidJoin(context, roomName, username, isGuest)
    {
        await expect.poll(
            async () => (await ServerEventsApi.fetchRecorded(context, GameRoomJoin.JOIN_INVALID_EVENT)).filter(
                eventData => 'username:'+username === eventData[3]
            ),
            {message: 'The refused join of '+username+' emits one invalid join', timeout: TimeConstants.SERVER_RESPONSE}
        ).toEqual([[
            'roomName:'+roomName,
            expect.stringMatching(/^sessionId:/),
            'username:'+username,
            'username:'+username,
            isGuest
        ]]);
    }

}

module.exports.GameRoomJoin = GameRoomJoin;
