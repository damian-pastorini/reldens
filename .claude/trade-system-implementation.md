# Trade System Flow - Player-to-Player Trading

## Server to Client Data Flow

**Server sends to each player (via TRADE_SHOW message):**

- `playerToExchangeKey`: The OTHER player's exchange key ('A' or 'B')
- `playerConfirmed`: The OTHER player's confirmation status (for display message)
- `myConfirmed`: THIS player's confirmation status (for button state logic)
- `items`: THIS player's available inventory items (for column 1)
- `traderItemsData`: The OTHER player's item data (for column 3 display)
- `exchangeData`: Complete exchange object with structure: `{ 'A': {itemUid: qty}, 'B': {itemUid: qty} }`
- `isTradeEnd`: Boolean indicating if both players confirmed (triggers trade completion)

**Server determines playerToExchangeKey:**

In `lib/inventory/server/exchange/exchange-update-sender.js` `ExchangeUpdateSender.send()`, called by
`InventoryMessageActions` (`lib/inventory/server/message-actions.js`) for both players on the trade start and after
every trade action:
```javascript
let playerToExchangeKey = ownerSessionId === playerTo.sessionId ? 'A' : 'B';
```

This identifies which exchange key belongs to the OTHER player (the one being sent data about in the message). The
`items` sent are the not equipped items of the receiving player.

## Trade Start

A player keeps one exchange at a time: a player whose inventory is locked is in an exchange (a trader shop or a player
trade). `server/players/exchanges/newCancelsActive` (default `0`) decides what a new exchange does:

- `0`: the invite (`tryExchangeStart()`) and the accept are refused while one of the players is locked
  (`Processor.isNewExchangeRefused()`), and the trader shows `objects.trader.exchangeInProgress`.
- `1`: the new exchange starts and the exchanges in progress of the locked players are cancelled through the
  `reldens.cancelPlayerExchanges` event (`Processor.cancelActiveExchanges()`): the inventory plugin closes the player
  trade, the objects plugin cancels the trader shops and closes their UI.

`InventoryMessageActions.startExchange()` runs when the invited player accepts:

- the invite is accepted once (the inviter `tradeInvitedSessionId` is cleared) and only while the inviter still has the
  exchange its invite created
- the accepting player cancels its own previous exchange (its own pending invite) and clears its own
  `tradeInvitedSessionId`, so that old invite can never be accepted or declined later to join or cancel the new trade
- the inviter becomes the exchange initializer again (`exchangeInitializerId`), since `initializeExchangeBetween()` resets
  the exchange data, so `runTradeAction()` keeps the inviter on the `A` side and the accepting player on the `B` side
- both players share the inviter exchange platform and both receive the trade box (`ExchangeUpdateSender.send()`)

A trade action is accepted only from the two players of that exchange, an equipped item is never pushed for exchange
(`Processor`), and the use or equip of an item is refused while the inventory is locked.

`InventoryActionsGuard` (`lib/inventory/server/inventory-actions-guard.js`) refuses the actions of the player state: a
dead or disabled player can not use or equip an item, a disabled player can not start or accept a trade, and a dead one
only with `server/players/exchanges/allowWhileDead` on (default `0`); an invite accepted from a starter that can not
start a trade is refused and cancelled. With that option off the death cancels the open trade (the inventory plugin on
`reldens.playerDeath`), and every revive cancels it whatever the option, always through
`Processor.cancelActiveExchanges()` (see the "Exchanges and the death" section of `gameplay-features.md`).

A trade closed by the server (`closeTradeAction()` without a client: the player removed from the room or its
exchanges cancelled) closes the trade box on both clients, one closed by a player closes it on the partner client. A
started trade that ends fires the package `ItemsEvents.EXCHANGE.FINALIZED` (finalized) or
`ItemsEvents.EXCHANGE.BEFORE_CANCEL` (closed by a player or by the server, replaced by a new trade or left by its
partner), and the dead players of the trade are told their death revive box again
(`DeathReviveNotifier.notifyExchangePlayers()`). Both are emitted on the server events manager the plugins listen on:
`Processor.init()` requires it as `eventsManager` and gives it to the `ExchangePlatform` (the room events for a player
trade, the trader object events for a trader shop).

## Three Column Structure

The trade UI displays three columns:

- **Column 1** (`.my-items`): My available inventory items - items I can add to trade
- **Column 2** (`.pushed-to-trade`): Items I'M SENDING to the other player
- **Column 3** (`.got-from-trade`): Items I'M RECEIVING from the other player

**HTML Structure:**

- `.trade-container`
  - `.trade-row.trade-items-boxes-headers` (column titles)
  - `.trade-row.trade-items-boxes`
    - `.trade-player-col.trade-col-1.my-items` (My Items)
    - `.trade-player-col.trade-col-2.pushed-to-trade` (Sending)
    - `.trade-player-col.trade-col-3.got-from-trade` (Receiving)
  - `.trade-row.trade-confirm-actions`
    - `.cancel-action` button
    - `.disconfirm-action` button
    - `.confirm-action` button
    - `.player-confirmed` span

## Client Processing Flow

**When client receives TRADE_SHOW message:**

In `lib/inventory/client/trade-message-handler.js` `TradeMessageHandler.showTradeBox()`:
```javascript
let traderExchangeKey = sc.get(this.message, 'playerToExchangeKey', 'A');
// my exchange key is the opposite to the received exchange key:
let myExchangeKey = 'A' === traderExchangeKey ? 'B' : 'A';
this.updateItemsList(items, container, exchangeData[myExchangeKey]);
this.updateMyExchangeData((exchangeData[myExchangeKey] || {}), items, myExchangeKey);
this.updateTraderExchangeData((exchangeData[traderExchangeKey] || {}), traderItemsData, traderExchangeKey);
```

**Processing steps:**

1. Extract exchange keys:
   - `traderExchangeKey` = value from `playerToExchangeKey` (OTHER player's key)
   - `myExchangeKey` = opposite of `traderExchangeKey` (THIS player's key)

2. Update Column 1 (my available items):
   - Call `updateItemsList(items, container, exchangeData[myExchangeKey])`
   - Passes MY exchange data to check which items to hide (items with full qty in trade)

3. Update Column 2 (items I'm sending):
   - Call `updateMyExchangeData(exchangeData[myExchangeKey], items, myExchangeKey)`
   - Shows items from MY exchange key

4. Update Column 3 (items I'm receiving):
   - Call `updateTraderExchangeData(exchangeData[traderExchangeKey], traderItemsData, traderExchangeKey)`
   - Shows items from TRADER's exchange key

## HTML Recreation Pattern

**Every TRADE_SHOW message triggers full HTML recreation:**

In `TradeMessageHandler.updateItemsList()`:
```javascript
container.innerHTML = this.createTradeContainer(tradeItems);
this.activateItemsBoxActions(tempItemsList);
this.activateConfirmButtonAction(sc.get(this.message, 'exchangeData', {}));
```

Server sends TRADE_SHOW to BOTH players simultaneously when:
- Item added/removed
- Player confirms/disconfirms
- ANY trade state change

**Implications:**
- All buttons and DOM elements are DESTROYED and RECREATED each time
- Event listeners must be re-attached after every update (`activateItemsBoxActions()` and `activateConfirmButtonAction()` right after the HTML is set)
- Server state is the ONLY source of truth
- No client-side state should be maintained between updates

## Button State Logic

**Server sends confirmation statuses:**
- `playerConfirmed`: OTHER player's confirmation status (for display message "Player X CONFIRMED")
- `myConfirmed`: THIS player's confirmation status (for button state logic)

**Button States Calculation:**

`TradeMessageHandler.updateItemsList()` calls:
```javascript
this.activateConfirmButtonAction(sc.get(this.message, 'exchangeData', {}));
```

In `TradeMessageHandler.activateConfirmButtonAction()`:
```javascript
let myExchangeKey = sc.get(this.message, 'playerToExchangeKey', 'A');
let traderExchangeKey = 'A' === myExchangeKey ? 'B' : 'A';
let myExchangeData = exchangeData[myExchangeKey] || {};
let traderExchangeData = exchangeData[traderExchangeKey] || {};
let myHasItems = 0 < Object.keys(myExchangeData).length;
let traderHasItems = 0 < Object.keys(traderExchangeData).length;
let hasAnyItems = myHasItems || traderHasItems;
let iConfirmed = sc.get(this.message, 'myConfirmed', false);
```

**Confirm Button:**
- `disabled = iConfirmed || !hasAnyItems`
- Disabled when: Player already confirmed OR no items in trade
- Enabled when: Player not confirmed AND items exist in trade

**Disconfirm Button:**
- `disabled = !iConfirmed`
- Disabled when: Player not confirmed
- Enabled when: Player already confirmed

**Each player sees their own button states based on their own confirmation status from `myConfirmed` field.**

## Example Data Flow

**Scenario: Player A (key='A') adds itemX to trade, then confirms**

**Server state after adding item:**
```javascript
exchangeData = {
  'A': {itemX: 1},
  'B': {}
}
confirmations = {
  'A': false,
  'B': false
}
```

**Message sent to Player A:**
```javascript
{
  playerToExchangeKey: 'B',
  playerConfirmed: false,
  myConfirmed: false,
  exchangeData: { 'A': {itemX: 1}, 'B': {} },
  items: {...},
  traderItemsData: {}
}
```

**Player A UI state:**
- Column 1: Shows Player A's available items (itemX hidden if full qty placed)
- Column 2: Shows `exchangeData['A']` = {itemX: 1} (sending to Player B)
- Column 3: Shows `exchangeData['B']` = {} (receiving from Player B - empty)
- Confirm button: ENABLED (myConfirmed=false, hasAnyItems=true)
- Disconfirm button: DISABLED (myConfirmed=false)

**Message sent to Player B:**
```javascript
{
  playerToExchangeKey: 'A',
  playerConfirmed: false,
  myConfirmed: false,
  exchangeData: { 'A': {itemX: 1}, 'B': {} },
  items: {...},
  traderItemsData: {itemX: {...}}
}
```

**Player B UI state:**
- Column 1: Shows Player B's available items
- Column 2: Shows `exchangeData['B']` = {} (sending to Player A - empty)
- Column 3: Shows `exchangeData['A']` = {itemX: 1} (receiving from Player A)
- Display message: No confirmation message (playerConfirmed=false)
- Confirm button: ENABLED (myConfirmed=false, hasAnyItems=true)
- Disconfirm button: DISABLED (myConfirmed=false)

**After Player A clicks confirm:**

Server updates confirmations:
```javascript
confirmations = {
  'A': true,
  'B': false
}
```

**Message sent to Player A:**
```javascript
{
  playerToExchangeKey: 'B',
  playerConfirmed: false,
  myConfirmed: true,
  // ... rest same
}
```

**Player A UI state:**
- Confirm button: DISABLED (myConfirmed=true)
- Disconfirm button: ENABLED (myConfirmed=true)

**Message sent to Player B:**
```javascript
{
  playerToExchangeKey: 'A',
  playerConfirmed: true,
  myConfirmed: false,
  // ... rest same
}
```

**Player B UI state:**
- Display message: "Player A CONFIRMED" (playerConfirmed=true)
- Confirm button: ENABLED (myConfirmed=false)
- Disconfirm button: DISABLED (myConfirmed=false)

## Item Actions Display

**CSS Behavior (`theme/default/css/items-system.scss`, inside `.trade-container .trade-row.trade-items-boxes`):**

```scss
.my-items,
.pushed-to-trade,
.got-from-trade {

    .trade-item .actions-container.trade-actions {
        display: block;
    }

}
```

**Important:** The trade actions are always visible in the three columns. The only toggle is the item info box, handled on the client by `ItemDisplayEnricher.activateItemInfoToggle()`, which adds/removes the `item-info-visible` class on the item box.

## Files Involved

**Client:**
- `lib/inventory/client/trade-message-handler.js` - Main trade UI handler
- `lib/inventory/client/trade-items-helper.js` - Item instance creation
- `lib/inventory/client/item-display-enricher.js` - Item info toggle and trade action buttons
- `theme/default/css/items-system.scss` - Trade UI styles
- `theme/default/assets/features/inventory/templates/trade-player-container.html` - Trade UI template

**Server:**
- `lib/inventory/server/message-actions.js` - Trade message handling
- `lib/inventory/server/exchange/exchange-update-sender.js` - The `TRADE_SHOW` update sent to each player
- `lib/inventory/server/exchange/processor.js` - Exchange operations (init, add, remove, confirm), and
  `updatePlayerConfirmation(props, isConfirmed)` for the player-to-player confirm (then finalize) and disconfirm, mapped
  from the trade sub-actions by `InventoryMessageActions.mapSubAction()`

**Constants:**
- `lib/objects/constants.js` - Trade action constants (ADD, REMOVE, CONFIRM, DISCONFIRM)
- `lib/inventory/constants.js` - Inventory action constants (TRADE_START, TRADE_SHOW, etc.)

**Translations:**
- `lib/inventory/client/snippets/en_US.js` - UI labels (trade.actions.disconfirm)

## CSS Styling

All the rules below are in `theme/default/css/items-system.scss`.

**Player Confirmed Message** (`.trade-container .player-confirmed`):
- Styled block with border and background
- Empty state handling with transparent background

**Button Layout** (`.trade-container .trade-confirm-actions`):
- Flexbox with center justification
- No float positioning

**Remove Button** (`.trade-item .trade-action-remove`):
- Absolute positioning at `right: -10px`
- Icon size 20px

**Item Actions** (`.trade-container .trade-row.trade-items-boxes`, `.trade-item .actions-container.trade-actions`):
- Displayed as block in the three columns
- Inside the NPC trader dialog box (`.ui-dialog-box.type-trader.trade-in-progress .item-box.trade-item`) they are laid out inline as a flex row
