/**
 *
 * Reldens - ExchangeEndsListeners
 *
 * Adds the exchange ends listeners a real ActionsPlugin attaches (BEFORE_CANCEL and FINALIZED) to the setup events
 * manager (the server events manager of the setup, where the @reldens/items-system ExchangePlatform emits them), the
 * same way the plugin attaches each one (prepended or appended), so their order against other listeners of the same
 * event is the one of the server. Each attached listener records its event in the setup ended exchanges and runs the
 * plugin listener with the setup death revive notifier; the other plugin listeners are not attached. The attached
 * listeners are removed before each new listen and on remove.
 *
 */

const { GameplayPlayerBuilder } = require('./gameplay-player-builder');
const { ActionsPlugin } = require('../../lib/actions/server/plugin');
const { ItemsEvents } = require('@reldens/items-system');

class ExchangeEndsListeners
{

    constructor()
    {
        /** @type {Array<string>} */
        this.exchangeEndEvents = [ItemsEvents.EXCHANGE.BEFORE_CANCEL, ItemsEvents.EXCHANGE.FINALIZED];
        /** @type {Array<Object>} */
        this.attachedListeners = [];
        /** @type {Object|boolean} */
        this.eventsManager = false;
    }

    /**
     * @param {Object} setup
     */
    listen(setup)
    {
        this.remove();
        this.eventsManager = setup.events;
        setup.endedExchanges = [];
        let plugin = new ActionsPlugin();
        plugin.setup({
            events: {
                on: (eventKey, callback) => this.attach(
                    setup,
                    eventKey,
                    callback,
                    (listener) => setup.events.on(eventKey, listener)
                ),
                prepend: (eventKey, callback) => this.attach(
                    setup,
                    eventKey,
                    callback,
                    (listener) => setup.events.prepend(eventKey, listener)
                )
            },
            dataServer: {getEntity: () => false},
            config: GameplayPlayerBuilder.createConfigManager({})
        });
        plugin.deathReviveNotifier = setup.notifier;
    }

    /**
     * @param {Object} setup
     * @param {string} eventKey
     * @param {Function} callback
     * @param {Function} attachListener
     * @returns {boolean}
     */
    attach(setup, eventKey, callback, attachListener)
    {
        if(!this.exchangeEndEvents.includes(eventKey)){
            return false;
        }
        let listener = (event) => {
            setup.endedExchanges.push(eventKey);
            callback(event);
        };
        this.attachedListeners.push({eventKey, listener});
        attachListener(listener);
        return true;
    }

    remove()
    {
        for(let attachedListener of this.attachedListeners){
            this.eventsManager.off(attachedListener.eventKey, attachedListener.listener);
        }
        this.attachedListeners = [];
    }

}

module.exports.ExchangeEndsListeners = ExchangeEndsListeners;
