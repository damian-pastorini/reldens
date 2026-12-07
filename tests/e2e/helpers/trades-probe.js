/**
 *
 * Reldens - Trades Probe
 *
 * Server side e2e endpoint for the trading specs: the live trade state of a player in its room, the inventory lock, the
 * inventory items (by the inventory id, with the key, the quantity and the equipped state), the session id of the
 * player it invited and its exchange platform (the initializer session id, whether both inventories are set, the owner
 * of each inventory, the confirmations and the offered quantities of each side); and a server wait of the given
 * milliseconds: Node runs every due timer (in expiry order, the ones of the same duration in the order they were
 * scheduled) before it reads the next request, so once it answers every trade invite time-out due no later than it
 * already ran, and a spec knows a time-out happened on the server even when it changed nothing.
 *
 */

const timersPromises = require('timers/promises');
const { RoomObjectsState } = require('./room-objects-state');
const { Logger, sc } = require('@reldens/utils');

class TradesProbe
{

    static mapItems(manager)
    {
        let items = {};
        for(let inventoryId of Object.keys(manager.items)){
            let item = manager.items[inventoryId];
            items[inventoryId] = {key: item.key, qty: item.qty, equipped: Boolean(item.equipped)};
        }
        return items;
    }

    static mapTrade(trade)
    {
        if(!trade){
            return false;
        }
        return {
            initializerId: trade.exchangeInitializerId,
            isOpen: Boolean(trade.inventories?.A && trade.inventories?.B),
            ownersIds: {A: trade.inventories?.A?.owner?.sessionId || false, B: trade.inventories?.B?.owner?.sessionId || false},
            confirmations: trade.confirmations,
            exchangeBetween: trade.exchangeBetween
        };
    }

    static fetchTradeState(room, playerName)
    {
        let playerSchema = RoomObjectsState.findPlayerByName(room, playerName);
        let manager = playerSchema?.inventory?.manager;
        if(!manager){
            return {error: 'Inventory of '+playerName+' not found in room '+room.roomName+'.'};
        }
        return {
            locked: Boolean(manager.locked),
            items: TradesProbe.mapItems(manager),
            invitedSessionId: playerSchema.tradeInvitedSessionId || false,
            trade: TradesProbe.mapTrade(playerSchema.tradeInProgress)
        };
    }

    static registerEndpoints(serverManager)
    {
        serverManager.app.get('/api/e2e/trades/state', async (request, response) => {
            await RoomObjectsState.respondForRoom(
                serverManager,
                sc.get(request.query, 'roomName', ''),
                response,
                async (room) => TradesProbe.fetchTradeState(room, sc.get(request.query, 'playerName', ''))
            );
        });
        serverManager.app.post('/api/e2e/trades/timers-passed', async (request, response) => {
            let waitMs = Number(sc.get(request.body, 'waitMs', 0));
            await timersPromises.setTimeout(waitMs);
            response.json({waitMs});
        });
        Logger.info('[trades-probe] Trades endpoints registered.');
    }

}

module.exports.TradesProbe = TradesProbe;
