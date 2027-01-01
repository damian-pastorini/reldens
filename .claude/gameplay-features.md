# Gameplay Features

Seven gameplay features: stats auto recovery, the teleport NPC, points per kill by level, item growth, death teleport to
town (with the restoration item and the resurrection ad), the scores reset per period and the ad items that give a
skin.

Every feature lives in its core module and is wired by that module plugin, so it runs only while the module feature is
enabled in the `features` table:

- `actions` (`lib/actions/server/plugin.js`): the auto recovery (`RoomAutoRecovery` on `reldens.sceneRoomOnCreate` and
  `reldens.onRoomDispose`) and the death teleport (`PlayerDeathRelocator` on `reldens.playerDeath`)
- `ads` (`lib/ads/server/plugin.js`): the resurrection ad (`ResurrectionAdGate`, created on
  `reldens.serverConfigFeaturesReady` once the ads collection is loaded)
- `inventory` (`lib/inventory/server/plugin.js`): the item growth (`ItemsGrowthApplier` on
  `reldens.createPlayerInventoryAfter`, over the `@reldens/items-system` `ItemGrowthLeveler`)
- `scores` (`lib/scores/server/plugin.js`): the points per kill (`IncreaseScoreOnKill`) and the scores reset
  (`ScoresPeriodReset`, created and started on `reldens.serverReady` with the rooms manager)
- `users` (`lib/users/server/plugin.js`): the skin ticket gate (`SkinAdTicketGate` on
  `reldens.beforeSceneExecuteMessages` and `reldens.beforeGiveAdRewardItem`) and the skin applier (`PlayerSkinApplier`
  on `reldens.createPlayerInventoryAfter`); `lib/users/client/plugin.js` binds the client skins classes in
  `listenSkinsEvents()`
- `objects`: the teleport NPC object type

Every feature with a switch is disabled by default (the `enabled` rows are `0`) except the stats auto recovery of the
players and the enemies (its `enabled` rows are `1`), and the sample ads are disabled
(`ads.enabled = 0`). An ad is played and rewarded only when the ad and its provider (`ads_providers.enabled`) are
enabled, see "Ads rewards rules" below. The sample items icons are in `theme/default/assets/custom/` and the sample
rows (items, ads, the teleport NPC) are in the sample data files.

## Database changes

Applied to the install and basic config files, both sample data files, and to existing databases by
`migrations/development/rc.1-sql-update.sql`:

- `items_inventory.customData` (TEXT, after `is_active`): the custom data of one item instance, the item growth keeps
  its level and experience there; the update adds it only when the column is missing
- `objects_types` row `9` `teleport`
- the features enabled in the basic config are added when missing (the quests feature was never added by an update),
  the existing features keep their enabled value
- the config rows listed below
- sample data: the `skin` items group (7), the items `restoration_scroll` (9), `skin_ad_ticket` (10),
  `skin_warlock_robe` (11) and `growing_sword` (12, with the `atk` +10 modifier 6), the ads `resurrection-video` (7) and
  `skin-ad-ticket` (8) with their `ads_event_video` rows (3 and 4), the teleport NPC "Portia" (object 43 in the town,
  room 41, asset 33, tile 4640: column 48 of the southern street row 56, away from the players start, because the path
  finder grid does not mark the NPC bodies, so an NPC on the start area blocks the town door walk and changes the
  pathfinding e2e cases) and the `killScore` 8 of the Tree (object 6)

The update adds every sample row only when its key is free (the items, the skin group, the ads, the teleport NPC and its
tile), finds the related rows by their keys (the skin and weapon groups, the `crazyGames` provider, the `eventVideo`
type, the `reldens-new-age-town` room) and merges the Tree `killScore` into its current `private_params` with
`JSON_SET` only when it has none, so the content and the ids of an existing game are never replaced.

After the update on an existing database refresh the entities (`npm exec -- reldens generateEntities --override`),
otherwise `itemsInventory` has no `customData` and the item growth can not load or save the item levels.

## Configuration

- `server/autoRecovery/tickMs` (`5000`): recovery interval of every scene room, read once when the room is created
- `server/autoRecovery/players/enabled` (`1`): players recovery switch, disabled when the row is missing
- `server/autoRecovery/players/properties/hp` (`1`): amount recovered per tick, one row per stat key
- `server/autoRecovery/players/persistEveryTicks` (`12`): save the stats in the storage every N recoveries
- `server/autoRecovery/players/startDelayMs` (`10000`): time a lowered stat waits before it starts recovering
- `server/autoRecovery/objects/enabled` (`1`): enemies recovery switch, disabled when the row is missing
- `server/autoRecovery/objects/onlyOutOfBattle` (`1`): skip the enemies in battle with a player
- `server/autoRecovery/objects/properties/hp` (`1`): amount recovered per tick, one row per stat key
- `server/autoRecovery/objects/startDelayMs` (`10000`): time a lowered stat waits before it starts recovering
- `server/autoRecovery/players/onlyOutOfBattle` (`1`, enabled when missing): skip the players in battle
- `server/actions/pve/chaseTimeOut` (`0`, no limit): time without hits (from the enemy or from the player) after which a
  chasing enemy leaves the battle and goes back to its origin; an enemy `private_params` `"chaseTimeOut"` overrides it

With the sample values a player or an enemy recovers 1 life point every 5 seconds, and only 10 seconds after its last
damage and after its battle ended, so a fight is never undone by the recovery.
- `server/scores/obtainedScorePerPlayerLevelMultiplier` (`0`): extra points per level of the killed player
- `server/scores/npcKills/enabled` (`1`): enemies kills score switch
- `server/scores/playerKills/enabled` (`1`): players kills score switch
- `server/players/death/teleportToTown/enabled` (`0`): death teleport switch
- `server/players/death/teleportToTown/roomId` (`41`): town room, falls back to `server/players/initialState/room_id`
- `server/players/death/restorationItemKey` (`restoration_scroll`): item that revives where the player died
- `server/players/death/resurrectionAdsKey` (`resurrection-video`): ad that rewards the restoration item
- `server/scores/reset/enabled` (`0`): scores reset switch
- `server/scores/reset/period` (`daily`): `daily`, `weekly` or `monthly`
- `server/scores/reset/checkIntervalMs` (`60000`): period check interval, read once on start
- `server/scores/reset/resetDetails` (`0`): also delete the `scores_detail` rows
- `server/scores/reset/lastPeriodKey` (empty): last reset period, written by the reset itself
- `client/players/skins/keys` (`warlock`): skins sprites to preload (comma separated)
- `server/skins/adsKey` (`skin-ad-ticket`): ad played by the skin ticket
- `server/skins/adTicketItemKey` (`skin_ad_ticket`): item that requests the skin ad
- `server/ads/videoMaximumDuration` (no row, `AdsConst.VIDEOS_MAXIMUM_DURATION` `60000`): time after which a player
  disabled by an ad start is activated again when the ad never ends

The config paths and defaults are in `ActionsConst.AUTO_RECOVERY`, `ActionsConst.DEATH`, `ScoresConst.RESET`,
`UsersConst.SKINS` and `AdsConst.CONFIG_PATHS`. The auto recovery, death, skins and ads values are read once at startup
and kept on properties (`loadConfig()`, the e2e config overrides load them again); the scores reset values are read on
every use, except its interval.

## Stats auto recovery

`lib/actions/server/`:

- `RoomAutoRecovery` starts one interval per scene room on `reldens.sceneRoomOnCreate` and clears it on
  `reldens.onRoomDispose`; a tick never overlaps the previous one of the same room and a failed tick is logged and
  releases the room for the next one
- a player or an enemy in battle (with `onlyOutOfBattle`) never recovers and the first tick that sees its battle ended
  restarts every delay, so the delay counts from the battle end: an enemy is in battle while its
  `battle.inBattleWithPlayers` has a player, a player while an enemy of the room has it there or a PvP battle of it or
  against it is open (`actions.pvp.inBattleWith`, closed `actions/pvp/battleTimeOff` after the last attack); the kill,
  the chase time out, the death and the scene change end the enemy battle
- `Pve` (`lib/actions/server/pve.js`) keeps the time of the last hit of every player (`lastHitAt`, set on every
  `startBattleWith` call, from the player skills, physical included, and the bodies hit, and when the enemy hits the
  player, never by the enemy own battle loop `continueBattleWith`, cleared when the player leaves the battle); with
  `actions/pve/chaseTimeOut` above 0 the enemy that has to chase a player whose last hit is older than that time leaves
  the battle and goes back to its origin, so running far enough escapes
- `PlayersAutoRecovery` raises the configured stats of every alive player up to `statsBase`, skipping the dead, the
  disabled, the players changing scene and the ones without a client; every `persistEveryTicks` recoveries it calls
  `room.savePlayerStats()` (which emits `reldens.savePlayerStatsUpdateClient` and sends the `PLAYER_STATS` message, the
  count is the `autoRecoveryTicks` private data), every other recovery emits
  `reldens.autoRecoveryPlayerStatsUpdateClient` (`client, playerSchema, room`) and sends the `PLAYER_STATS` message;
  the users plugin life bars and the teams plugin team and clan stats listen to both events with one callback each
- `ObjectsAutoRecovery` raises the configured stats of every active enemy up to `initialStats`; the enemy
  `private_params` `"autoRecovery"` overrides the amounts (`{"hp": 5}`) or disables it (`false`), and the life bar
  update is broadcast when the life property changed
- `StatsRecoveryCalculator.recover(stats, maxStats, amounts, recoveryState, {startDelayMs, now, inBattle})` never
  passes the maximum and returns the changed keys; the recovery state keeps the value every stat had after the previous
  tick, a lower value (or a stat seen for the first time) restarts its `startDelayMs`, so a stat starts recovering only
  when it took no damage for that time (the delay counts from the tick that sees the lowered value); `inBattle` stops
  every recovery and is kept in the state (`inBattle: true`) until the first tick out of battle restarts every delay;
  the players keep the state in the `autoRecoveryState` private data and the enemies in their `autoRecoveryState`
  property (declared in the `EnemyObject` constructor)

## Teleport NPC

`TeleportObject` (`lib/objects/server/object/type/teleport-object.js`, class type `9`, events prefix `tpnpc`) extends
`NpcObject`. The dialog options come from the `client_params` `"options"` and the destinations from the
`private_params` `"destinations"`, keyed by the option value, so the client only sends the option value:

```json
{"destinations": {"1": {"room": "reldens-forest-level-1"}, "2": {"room": "reldens-new-age-town-house-01", "x": 400, "y": 300, "dir": "down"}}}
```

- an option without destination (the sample "Nowhere") closes the dialog
- a dead or disabled player gets the dialog closed and is never relocated, so the NPC can not skip the death resolution
- a destination without a string `room`, or a room `room.validateRoom()` refuses for that user (guests included), shows
  the `"invalidDestinationMessage"` private param (default `I can not take you there.`)
- otherwise the dialog closes and `PlayerRelocator` moves the player

What the NPC needs in the database (the sample one is the object `43`, "Portia"):

- `objects.layer_name` and `objects.tile_index`: the tile where it stands, `row * map width + column` in any layer of the
  map (the samples use `ground`). Choose one without collisions, next to the arrival point of the room
- `private_params`: `"runOnAction": true`, `"playerVisible": true`, `"hasState": true`, `"collisionType": 4` and the
  `"destinations"`
- `client_params`: `"content"` (the dialog text), `"options"` (`{"1": {"label": "Forest", "value": 1}}`), `"ui": true`,
  `"autoStart": true` and `"animations"`, with the frames per direction keyed as `<client_key>_<direction>`
  (`{"teleport_master_1_down": {"start": 0, "end": 2}}`). Its idle is `frameStart`, `frameEnd` and `"repeat": -1`, see
  `.claude/object-animations-engine.md`
- one `objects_assets` row with its spritesheet
- every destination without `x` and `y` needs a default return point in that room (`rooms_return_points`, `is_default`
  `1`), see "Rooms And Arrival Points" in `.claude/game-content-setup-guide.md`
- one more NPC in every destination to come back: the options are the only way out of a room without change points

The player has to be within `server/objects/actions/interactionsDistance` (`140` in the basic config) to open the dialog
and to choose an option.

`PlayerRelocator` (`lib/rooms/server/player-relocator.js`) moves a player without a change point. The same room places
the body on the new position and saves the state; another room runs the change point flow (`isNextRoomAvailable()`, the
state save, the `CHANGING_SCENE` broadcast, `broadcastSceneChange()`). A failed state save restores the previous state
(`RoomScene.replacePlayerState()`) and never sends `CHANGING_SCENE`, so the client keeps the current scene visible.
Without `x` and `y` the destination room default return point is used. A player without body or already changing scene
is skipped, checked again after the destination room load, so overlapping relocations (a double option click) or a
change point started meanwhile run a single scene change. The death teleport uses it too.

The change points flow (`RoomScene.nextSceneInitialPosition()`) follows the same order: the `CHANGING_SCENE` broadcast
is sent only after the next room, its return point and the state save succeeded, and a failed save restores the
previous state, so a failed scene change never leaves the client scene hidden.

## Points per kill

`IncreaseScoreOnKill` (`lib/scores/server/subscriber/increase-score-on-kill.js`):

- player kill: `obtainedScorePerPlayer + killedPlayerLevel * obtainedScorePerPlayerLevelMultiplier`, the level is the
  killed player class path `currentLevel` (`IncreaseScoreOnKillMapper.fromPlayerDeathEvent()`)
- enemy kill with `scores/useNpcCustomScore` enabled: the enemy `private_params` `"killScore"` (`0` gives no points),
  falling back to `obtainedScorePerNpc` when it is missing or not a number
- `scores/npcKills/enabled` and `scores/playerKills/enabled` (both `1`, a missing switch counts as enabled) turn each
  kill type on or off: a disabled kill type changes no score, no kills count and stores no `scores_detail` row

## Item growth

An item with a `"growth"` custom data (`items_item.customData`) grows with the experience of its owner:

```json
{"growth": {"experienceShare": 100, "modifiersIncreasePercentPerLevel": 50, "requireEquipped": true, "levels": {"2": 5, "3": 30, "4": 90, "5": 200}}}
```

- `experienceShare`: percent of the experience gained that the item receives (100 when missing)
- `requireEquipped`: only an equipped item grows, unless it is `false`
- `levels`: experience required by every level, the level never goes down
- `modifiersIncreasePercentPerLevel`: every level after the first increases the modifiers values by that percent of the
  original value (`SET`, `METHOD` and `SET_N` operations are never scaled)

Every item instance keeps its own level and experience in its `items_inventory.customData`
(`{"growth": {"level": 2, "experience": 12}}`). The growth mechanics are in `@reldens/items-system`:
`ItemGrowthLeveler` (`initializeItem()`, `addOwnerExperience()`, the level up and the modifiers scaling),
`ItemGrowthCalculator` (the maths) and `ItemsConst.GROWTH` (the default level, the percent base and the operations that
are never scaled). On a level up the package unequips an equipped item, scales its modifiers, fires
`ItemsEvents.GROWTH_LEVEL_UP`, fires `ItemsEvents.GROWTH_LEVEL_UP_AFTER` (the items sender sends the
`ItemsConst.ACTION_ITEM_GROWTH` message, the items receiver assigns the sent properties to the client item and fires
`ITEM_GROWTH_RECEIVED` on the client manager) and equips the item again; `ItemsEvents.GROWTH_EXPERIENCE_ADDED` follows every experience added. The
experience added to the same item runs in order (the experience received during a level up is never lost), and a failed
step (the unequip, a growth listener or the equip again) is logged and stored as the items manager `lastError`
(`items.growth.stepFailed`): a failed unequip stops the level up, the failed listeners never stop the equip again.

`ItemsGrowthApplier` (`lib/inventory/server/items-growth-applier.js`) connects the package growth to the player on
`reldens.createPlayerInventoryAfter`: it loads the rows of the growing items, initializes them with their stored growth
and sends each one with the items sender `sendItemGrowthData()` (the items set was already sent), initializes every item added on `ADD_ITEM_BEFORE` (a new
item starts at level 1, before the item is sent), passes the class path `LEVEL_EXPERIENCE_ADDED` experience to
`addOwnerExperience()` (listened after the stored growth is loaded, an experience saved before would replace the
stored growth), saves the growth on `GROWTH_EXPERIENCE_ADDED`, and on `GROWTH_LEVEL_UP` calculates the item
display data again (before the item growth is sent) and sends the system chat message with the
`items.growth.reachedLevel` snippet (`%itemLabel reached level %level.`, translated on the client).

Every player item keeps its display data in its `customData`, `modifiersDisplay`
(`ItemsModifiersEnricher.extractModifiers()`, the scaled values) and `growthLevel` (0 for the items that do not grow),
set by `ItemsModifiersEnricher.applyDisplayData()` when the item is loaded (`ItemsFactory.fromModel()`), added, grown or
loaded with its stored growth. `PlayerSubscriber` adds `customData` to the items sender add and item growth
properties, so the items set, add and item growth messages carry it. On the client every new item spreads its custom
data (items-system `ItemBase`), the item growth message spreads it on the existing item (`ItemBase.updateProperties()`),
and the inventory plugin renders the item box again on `ITEM_GROWTH_RECEIVED` with the `item.html` template, which shows the translated
`items.growth.level` snippet when the level is above 0 and every modifier (`.item-modifiers`), in the inventory and in
the equipment slots; the trade boxes built from the plain items data read the same values from their `customData`.

Every item instance has its own modifiers (the items loaded from the storage by
`ItemsFactory.fromModel()`, the new items by `ItemsFactory.isolateModifiers()`), so the growth scales the modifiers
values of that instance only.

The items created during the game (`ItemsManager.createItemInstance()` of `@reldens/items-system`: rewards, drops,
trades) receive the Modifier instances of the shared items model data (`room.config.inventory.items`), and the package
sets those modifiers target to the last owner that created an item, so equipping one player item could apply its
modifiers to another player. `StorageObserver.saveNewItem()` (`lib/inventory/server/storage-observer.js`, on
`ADD_ITEM_BEFORE`) replaces them with copies targeting the item owner (`ItemsFactory.isolateModifiers()`) before the
item is stored and added.

## Death teleport to town

`Battle.clientDeathUpdate()` (`lib/actions/server/battle.js`) stores the revive timer in the `playerDeathTimer` private
data and emits `reldens.playerDeath` with `revivePlayerCallback`, the battle revive bound to the room, the body, the
player, the affected property and the client, so the listeners never receive the battle.
The death queues the player body for removal (`roomWorld.removeBodies`, processed on the next world step), and
`Battle.revivePlayer()` takes the body off that queue before adding it back, so a revive that runs before that step
(`players/gameOver/timeOut` 0) never ends with the revived player without body.
`ActionsPlugin.setup()` (`lib/actions/server/plugin.js`) logs a missing events manager, data server or config.
`listenEvents()` checks the events manager once and attaches nothing without it, and `listenConfigRequiredEvents()`
checks the config once and attaches none of the listeners that need it without it (the player class path and skills
enrichment and the death listeners). The death classes (`PlayerDeathRelocator`, `DeathReviveNotifier`,
`DeathReviveRequests`) are created by the plugin, their constructors only assign the props and
they never check them again. On `reldens.serverReady` the relocator reads the death config once and keeps it on its
properties (`loadConfig()`: the teleport, auto revive, auto consume, game over time out and restoration item key
values, the e2e config overrides load it again), and loads the town room once
(`players/death/teleportToTown/roomId`, or the players initial room when it is not set): the teleport is enabled only
with that room loaded, an unknown room logs the error and the players revive where they died.
`PlayerDeathRelocator` (`lib/actions/server/player-death-relocator.js`) resets on every death the death private data
(`restorationItemChoice`, `playerReviveReady`, `playerDeathResolving`, `playerReviveHoldUntil`) and keeps the death event
(`playerDeathEvent`). Two options, both enabled by default (the previous behavior):

- `players/death/autoRevive`: enabled, the player is revived once `players/gameOver/timeOut` passed; disabled, the
  game over box tells the seconds left (`playerReviveAt`) and, once that time passed, the relocator marks the revive
  ready and emits `reldens.playerReviveReady`, the box shows the revive button and the player is revived only when it
  sends the `drq` request (`ActionsConst.DEATH.ACTIONS.REVIVE_REQUEST`): the revive stays ready, so a failed revive
  (a rejected stats save) can be asked again; one resolution runs at a time per death (`playerDeathResolving`, shared by
  the timers and the requests), so a request during a scheduled resolution never consumes a second restoration item
- `players/death/autoConsumeRestorationItem` (only with the teleport enabled, the item has no use otherwise):
  enabled, a carried restoration item is consumed and revives the player where it died; disabled, the game over box
  asks to use it (yes) or keep it (no), the `drc` choice (`RESTORATION_ITEM_CHOICE` with a boolean `use`) is accepted
  once per death, an unanswered or kept item is not consumed and the player revives in the town; the resurrection ad
  reward is the choice to use the item it gives

The resulting cases, with or without items:

1. teleport disabled, auto revive: at the game over time the player revives where it died (the item is never used)
2. teleport disabled, no auto revive: wait, then the revive button revives the player where it died
3. teleport enabled without item, auto revive: revived in the town (or where it died after the resurrection ad)
4. teleport enabled without item, no auto revive: the same, after the revive button
5. teleport enabled with item and auto consume: the item is used, revived where it died (auto or after the button)
6. teleport enabled with item, no auto consume, auto revive: yes revives where it died consuming the item, no or no
   answer revives in the town keeping the item, at the game over time
7. teleport enabled with item, no auto consume, no auto revive: the same choice, applied by the revive button

It replaces the battle timer by its own for every death, so every revive goes through the same resolution, with the
same `players/gameOver/timeOut`, and on the revive (the timer end or the accepted revive request):

- a player who left the room or is alive again is ignored
- with the teleport disabled the player revives where it died
- with a restoration item (quantity above 0) used (auto consume or chosen) one is consumed and the player revives where
  it died
- without restoration item, while the revive is held (`playerReviveHoldUntil` private data in the future, set by the
  ads resurrection ad) it checks again every `ActionsConst.DEATH.DEFAULTS.REVIVE_HOLD_CHECK_MS` (1 second)
- otherwise it revives in the town: in the same room the player is placed on the return point and revived, from
  another room the affected stat is restored, the `REVIVED` message is sent and the player moves to the town room; a
  failed relocation revives where it died
- a failed resolution is logged, with the auto revive enabled it is retried every
  `ActionsConst.DEATH.DEFAULTS.REVIVE_RETRY_MS` (5 seconds) while the player is dead in the room, and with the auto
  revive disabled the revive stays ready, so the player can ask again

`DeathReviveRequests` (`lib/actions/server/death-revive-requests.js`, on `reldens.beforeSceneExecuteMessages`, so a
room with its actions disabled can not leave a dead player waiting) receives the `drq` and `drc` messages; the
relocator accepts them only from the dead player of the room of its death, and the chosen revive is told again.

`DeathReviveNotifier` (`lib/actions/server/death-revive-notifier.js`, on `reldens.playerDeath` and
`reldens.playerReviveReady`) sends the dead player the `drm` message (`ActionsConst.DEATH.ACTIONS.REVIVE_MESSAGE`) with
the revive mode: `reviveInPlace` (teleport disabled), `reviveWithRestorationItem` (with the item label),
`askRestorationItem` (with the item label and the town room title) or `reviveInTown` (with the town room title; the
data is passed to the `reldens.deathTownReviveData` subscribers with `playerSchema`, `client`, `room`,
`hasRestorationItem` and `reviveData`, the ads `ResurrectionAdGate` adds `resurrectionAdEventKey` there). Without the
auto revive it also carries `reviveWaitSeconds` (rounded up, at least 1) or, once the revive is ready, `reviveReady`.
It sends it again on `reldens.deathReviveNotify` (`{playerSchema, room}`, emitted by the resurrection ad when its
reward reaches a dead player) and on `reldens.resurrectionAdClosedReviveNotify` (the same data, emitted when the
requested ad is closed without the reward), both with one callback, and after every accepted restoration item choice. The client
`GameOverReviveMessage` (`lib/actions/client/game-over-revive-message.js`) renders the game over box content from the
`theme/default/assets/features/skills/templates/ui-game-over.html` template with the translated `actions.death.*`
snippets (`ActionsConst.SNIPPETS.DEATH_*`; title and wait on `GAME_OVER`, with no button until the `drm` message offers
it, plus the revive mode on `drm`, covered by `tests/test-game-over-revive-message.js` and
`tests/test-game-over-revive-message-preparation.js`). The client plugin stops its `setup()` without its game manager or
events manager (`setupCoreProperties()`), `listenEvents()` attaches nothing without them; on the UI scene creation it reads the template and translates the
fixed snippets (title and buttons) once; every message only
translates its wait and revive texts, a message received before that is not rendered. The wait text is the seconds left or the ready text
without auto revive, the `.game-over-restoration-item-use` and `.game-over-restoration-item-keep` buttons send the
choice, the `.game-over-revive` button sends the revive request and the `.game-over-resurrection-ad` button is
rendered only when the ad is offered; the ad is never played automatically, the button click fires the event key sent
by the server and the button stays, so the player can ask again when the provider could not play the ad. The server
cases are covered by `tests/test-player-death-auto-revive.js`, `tests/test-player-death-revive-choices.js`,
`tests/test-death-revive-requests.js` and `tests/test-death-revive-notifier.js`, the game over box flows by
`tests/e2e/test-death-teleport.spec.js`.

The resurrection ad (`ads_event_video` on the client `reldens.resurrectionAd` event, `"replayCooldown":0`) rewards one
restoration item. `ResurrectionAdGate` (`lib/ads/server/resurrection-ad-gate.js`, created by the ads plugin with the
`players/death/resurrectionAdsKey`, the ads collection and the `server/ads/videoMaximumDuration` values read once)
accepts its `AD_STARTED` message (`reldens.beforeSceneExecuteMessages`) only from a dead player, once per death and
when the room allows it, and holds the revive (`playerReviveHoldUntil` = now + the videos maximum duration), so the
death resolution already waits while the ads system checks and stores the start. `AdsMessageActions` emits
`reldens.afterAdStarted` after processing every `AD_STARTED` message with its `startResult` (the stored played ad, or
false when the start was rejected, an unavailable ad, a played non replay ad, a replay cooldown or a storage error): a
stored start holds the revive again from that time, a rejected one closes the ad. After processing an `AD_ENDED`
message it emits `reldens.afterAdEnded`: with its reward (already given) the ad is closed and the hold released,
without it, like the `AD_FAILED` message of the requested ad, the ad is closed, the hold released and the dead player
told its revive again (`reldens.resurrectionAdClosedReviveNotify`). A closed ad is not offered again in that death; the ad state
(`resurrectionAd` private data) is bound to the death event, so every death starts with a new one.
`AdsMessageActions` receives the data server and the ads plugin, loads the `adsPlayed` repository (`setRepository()`) and
`executeMessageActions()` does nothing without them; the ads plugin `listenEvents()` attaches nothing without its events
manager or data server. `AdsMessageActions` also receives the config and reads the providers minimum durations and the videos maximum duration
once when it is created (`loadConfig()`), so the messages only read those properties. `AdsMessageActions` no longer disables a dead player on `AD_STARTED` and only activates a disabled player on
`AD_ENDED`, so the ad never revives a dead player, and no other ad can start in the same death. The death timers are
cleared when the player leaves
(`RoomScene.removeAllPlayerReferences()`) and when the room is disposed (`RoomScene.clearPlayersTimers()`).

## Exchanges and the death

A player trade or a trader shop locks the player inventory until it ends. Three server options decide what the death
does with it. Every cancel calls `Processor.cancelActiveExchanges(room, playersSchemas, isCancelEnabled)`
(`lib/inventory/server/exchange/processor.js`, a false `isCancelEnabled` cancels nothing), the only emitter of
`reldens.cancelPlayerExchanges`
(`{room, playerSchema}`, only for a locked inventory: the inventory plugin closes the player trade and the trade box on
both clients, the objects plugin cancels the trader shops); the battle and the death relocator know nothing about the
exchanges:

- `server/players/exchanges/allowWhileDead` (default `0`): off, the inventory plugin cancels the open exchanges on
  `reldens.playerDeath` before it drops the items (the inventory listeners run before the actions ones, so before the
  revive notice), and `InventoryActionsGuard` (`lib/inventory/server/inventory-actions-guard.js`) refuses the dead
  player `TRADE_START` and `TRADE_ACCEPTED`, also an invite accepted from a starter that died meanwhile (that invite is
  cancelled). On, a dead player keeps its trade and can start or accept a trade (the use and equip of an item stay
  refused while dead or locked). The NPCs, trader shops included, refuse every dead or disabled player whatever the
  option (`NpcObject.executeMessageActions()`), so it covers the player trades only.
- every revive cancels the dead player exchanges first: `PlayerDeathRelocator.runDeathResolution()` emits
  `reldens.playerReviveBefore` (the death event) once the revive hold passed and before the revive, and the inventory
  plugin cancels there; a failing listener fails the resolution (logged, retried with the auto revive), and a
  restoration item that can not be consumed (the inventory still locked) revives the player in the town keeping it, so
  the revive where it died is never given without the item.
- `server/players/exchanges/reviveOptionCancels` (default `1`): a revive option picked cancels the exchanges: the
  accepted restoration item choice (`DeathReviveRequests.answerReviveRequestOrItemChoice()`, before the box is told
  again, so it is told with the inventory unlocked; a choice that is not a boolean, a second answer or a choice sent
  while no question is open cancels nothing) and the resurrection ad accepted start
  (`ResurrectionAdGate.closeRequestOrHoldRevive()`). Off with the auto revive enabled (the actions plugin passes the
  option value to `DeathReviveRequests`, which reads the auto revive from the death relocator, and the ads plugin passes
  both as `adStartKeepsExchanges`), the option
  keeps the trade and only the revive time cancels it, and the resurrection ad is not offered while the inventory is
  locked (`adStartKeepsExchanges`). With the auto revive disabled the option always cancels, since the revive waits for
  the player request.
- `server/players/drop/cancelsExchanges` (default `1`): the death items drop (`PlayerDeathSubscriber`) of an inventory
  locked by a kept exchange cancels the exchanges first so the items drop; off, or when the cancel left it locked, the
  locked inventory drops nothing (logged). Only an item removed from the inventory drops, so an item is never dropped
  and kept at once.

A started exchange that ends (a player trade or a trader shop) fires the `@reldens/items-system` `ExchangePlatform`
`ItemsEvents.EXCHANGE.FINALIZED` (finalized) or `ItemsEvents.EXCHANGE.BEFORE_CANCEL` (cancelled, while its inventories
are still set), and the actions plugin tells its dead players their revive box again
(`DeathReviveNotifier.notifyExchangePlayers()`, each player found through its inventory sender client room), as the
exchange can change the restoration item and the lock: both players whether it is finalized, closed by a player, closed
by the server, replaced by a new trade or left by its partner, so a cancel inside the death listeners (the items drop)
that runs after the death notice still re-sends the box. An invite never started has no inventories and tells nothing. Covered by
`tests/test-death-exchanges-allow-while-dead.js`, `tests/test-death-locked-inventory-revive.js`,
`tests/test-player-death-revive-choices.js`, `tests/test-resurrection-ad-gate.js` and
`tests/test-player-death-equipped-items-drop.js`.

## Scores reset per period

`ScoresPeriodReset` (`lib/scores/server/scores-period-reset.js`) checks the period on every `checkIntervalMs` (the
interval never keeps the process alive). `ScoresPeriodKeyBuilder` (`lib/scores/server/scores-period-key-builder.js`)
builds the period key in the server local time: `2026-10-17` (daily), the week Monday `2026-10-12-W` (weekly) or `2026-10`
(monthly). The stored
`scores/reset/lastPeriodKey` row is only changed with conditional updates (its id and the value read), so with many
servers on the same storage only one resets each period; the first check only stores the key. The reset:

- reads the last `scores` and `scores_detail` ids and claims the period storing a pending value
  (`<periodKey>|resetting|{"claimedAt":<ms>,"scoresMaxId":<id>,"detailsMaxId":<id>}`, `ScoresConst.RESET.PENDING_MARK`)
- deletes the `scores` rows up to `scoresMaxId` (and the `scores_detail` rows up to `detailsMaxId` with `resetDetails`),
  so the rows created after the claim, the points of the new period, are never deleted
- stores the period key and sends the stored scores to its scene rooms players

A reset that fails or stops before the end keeps the pending value: the other checks wait while it is younger than
`ScoresConst.RESET.DEFAULTS.PENDING_TIMEOUT_MS` (`60000`) and then any server takes it over and completes it with the
same claimed ids (a stale pending value of an older period reads the current ids), so a retry or an owner that resumes
late never deletes the new period points. While a reset is pending, a kill of a player whose score row was created up
to the claimed `scoresMaxId` deletes that previous period row and stores the new points in a new row
(`IncreaseScoreOnKill.releasePreviousPeriodScore()`), so the reset delete never removes them. The score updates of a
player run one after the other (`IncreaseScoreOnKill.queuePlayerUpdate()`), so overlapping kills share one row, and an
existing row is saved only while it still holds the read id and counters (`ScoresUpdater.saveScore()`): a row deleted
by the reset or changed by another server after the read is read again and the update retried
(`ScoresConst.SCORE_UPDATE_ATTEMPTS`), so no stale total is ever written back. With the reset enabled, an updated row
is kept only while no pending claim covers it and it still exists (checked by `ScoresUpdater.saveScore()`), so a row
read before the claim and updated after it, or deleted by the reset right after the update, has the kill retried on a
new row. Only a total not saved is retried: a kill detail row not created after the total was saved is logged and the
kill counts once. The pending claim is read by
`ScoresResetClaim` (`lib/scores/server/scores-reset-claim.js`). Every server keeps the last period key it observed:
when it finds a new stored period key reset by another server it sends the stored top scores and the player scores to
its own scene rooms (its first check after the start only remembers the key). A period is marked as observed only
after its scores were sent, so a failed send is retried on the next check. A failed check is logged and releases the
next one. The running instance is the `scoresPeriodReset` property of the scores plugin
(`serverManager.featuresManager.featuresList.scores.package`).

A stored key newer than the current key of the server (same key format, greater key: a server sharing the storage in a
later time zone already started the next period) is never reset back: the server only sends the scores of that period,
or waits while it is pending, and resets again when its own next period starts. A stored key of another format (the
period setting changed) still resets. See [counts, statuses and periods](multi-server/counts-and-periods.md).

## Ad items that give a skin

- using the skin ticket item (`skins/adTicketItemKey`) replaces its normal use: `SkinAdTicketGate`
  (`lib/users/server/skin-ad-ticket-gate.js`) sends `{act: 'skinAdS', adsId}` when the player has a ticket and the ad
  exists, and accepts the skin ad `AD_STARTED` message only from a player with a ticket; the ticket is reserved (removed
  from the inventory, so it can not be traded away during the reward) on `reldens.beforeGiveAdRewardItem` and given back
  on `reldens.afterAdEnded` when no reward was given (`skin_warlock_robe`, from the `ads_event_video` of the
  `reldens.skinAdTicket` event, `"replayCooldown":0`), so every reward costs one ticket, a failed ad or a failed reward
  keeps the ticket, and a player without the ticket at the end gets no reward; the reserved mark is set before the
  ticket removal starts, and while it is set the trade accept and the NPC options (`btn-opt`) of that player, or of a
  trade accept with that player, are refused, because the inventory lock of an exchange would refuse both the reward
  and the ticket give back
- an item with a `"skinKey"` custom data changes the player look while equipped: `PlayerSkinApplier`
  (`lib/users/server/player-skin-applier.js`) sets `playerSchema.avatarKey` on the inventory `EQUIP_ITEM`, restores the
  class path avatar (or another equipped skin) on `UNEQUIP_ITEM` and applies the equipped skin on the join
- client (`lib/users/client/`): `SkinsSpritesPreloader` loads `/assets/custom/sprites/<skinKey>.png` for the
  `players/skins/keys` that are not class paths and creates their animations (`gameManager.mappedAvatars`),
  `SkinAdMessagesListener` fires `reldens.skinAdTicket` on the `skinAdS` message so the ads providers play the video,
  and `PlayersSkinSwitcher` switches every player sprite texture when its `avatarKey` changes

`AdsCollectionFinder` (`lib/ads/server/ads-collection-finder.js`) finds an enabled ad of the collection its callers read
once from `server/ads/collection` (the ad and its provider enabled) by its key or its ID and checks if a message carries
its ID; the disabled ads are never found.

## Ads rewards rules

`AdsMessageActions` (`lib/ads/server/message-actions.js`):

- `AD_STARTED` (`adS`) and `AD_ENDED` (`adE`) are accepted only for an enabled ad (`AdsCollectionFinder.findById()`),
  an unknown or disabled ad stores nothing and never disables the player
- a non replay ad already ended can not be started again; a replay ad can be started again only when its last
  rewarded play ended at least its `"replayCooldown"` milliseconds before (the `ads_event_video.event_data` key,
  `AdsConst.REPLAY_COOLDOWN` `60000` when missing), so a replay ad can not be farmed by sending the messages in a loop
- an `AD_ENDED` received before the provider `videoMinimumDuration` (`AdsConst.VIDEOS_MINIMUM_DURATION` `3000`) is
  rejected and the play stays open, it is never rewarded later by a timer
- `AD_FAILED` (`adF`, sent by the CrazyGames videos handler on the ad error instead of `AD_ENDED`) activates the
  disabled player and closes the open play without reward, so a later `AD_ENDED` of that play is rejected
- the alive player disabled on `AD_STARTED` is activated again on `AD_ENDED`, on `AD_FAILED` or after
  `server/ads/videoMaximumDuration` (the `adsReactivationTimer` private data, the timer skips a player that left the
  room), so a player can not stay disabled (and out of the battles) by never ending an ad
- the concurrent `AD_ENDED` claims of the same player and ad give a single reward
- after a valid `AD_ENDED` closed the play, `reldens.beforeGiveAdRewardItem` (`{playedAd, room, playerSchema,
  continueEvent}`) is emitted on the room events, a subscriber that sets `continueEvent` to `false` cancels the reward
  and the play stays closed

`InventoryMessageActions` (`lib/inventory/server/message-actions.js`) rejects the equip of an item key that is not in
the inventory or of an item without `equip()`, and the use of an item without `use()`. The equip toggle is the
`@reldens/items-system` `Inventory.toggleEquip()`: it waits until the equipped item of the same group is unequipped
(`Inventory.unEquipPrevious()`) before equipping the new one, so the modifiers of the previous item are always reverted
before the new item modifiers apply.

## Events added

- `reldens.createPlayerInventoryBeforeSend` (`{client, playerSchema, room, inventoryServer, sendData}`), emitted by
  the inventory `PlayerSubscriber` before the groups data (`sendData`) is sent to the client, so a listener can change
  it
- `reldens.createPlayerInventoryAfter` (the same event data), emitted by the inventory `PlayerSubscriber` after the
  inventory data is sent to the client
- `reldens.playerDeath` carries `revivePlayerCallback`
- `reldens.beforeGiveAdRewardItem` (`{playedAd, room, playerSchema, continueEvent}`), emitted by `AdsMessageActions`
  before the reward of a valid ended ad
- `reldens.skinAdTicket` (client), the skin ad event

## Tests

Unit tests (the stubs of the gameplay classes are built by `tests/fixtures/gameplay-player-builder.js`):
`test-teleport-object.js`, `test-player-relocator.js` (with `tests/fixtures/relocation-room-builder.js`),
`test-increase-score-on-kill.js` (with `tests/fixtures/increase-score-on-kill-builder.js`),
`test-ads-collection-finder.js`,
`test-scores-period-key-builder.js`, `test-stats-recovery-calculator.js`, `test-players-auto-recovery.js`,
`test-objects-auto-recovery.js`, `test-room-auto-recovery.js`, `test-player-death-relocator.js`,
`test-player-death-relocator-failures.js`, `test-player-death-auto-revive.js`, `test-player-death-revive-choices.js`,
`test-death-revive-requests.js` and `test-death-revive-notifier.js` (with `tests/fixtures/death-relocation-builder.js`),
`test-game-over-revive-message.js` (with `tests/fixtures/game-over-revive-message-builder.js`),
`test-scene-change-point.js` (the change points flow, with `tests/fixtures/scene-change-room-builder.js`),
`test-rc1-sql-update.js` (the rc.1 update run on the tests database: no updated row changes, disabled features and
existing content kept, only the missing features and sample rows added),
`test-resurrection-ad-gate.js`, `test-items-growth-applier.js` and `test-items-growth-applier-failures.js` (the invalid
stored data, the failed load, save and level reached message, with `tests/fixtures/items-growth-applier-builder.js`,
over the real items-system manager, items and modifiers; the growth maths and leveler are tested in the package),
`test-scores-period-reset.js` (with
`tests/fixtures/scores-period-reset-builder.js`), `test-player-subscriber.js` (the inventory before send and after
events, the items display data sent only with the add and update messages), `test-skin-ad-ticket-gate.js`, `test-player-skin-applier.js`, `test-skins-sprites-preloader.js`,
`test-skin-ad-messages-listener.js`, `test-players-skin-switcher.js`, `test-ads-reward-claims.js`,
`test-items-factory.js` (the modifiers isolation) and `test-message-actions-guards.js` (the equip and use checks), run
self-hosted with `RELDENS_TESTS_CONFIRMED=1 npm run test:default`.

E2E specs (see "Gameplay features specs" in the `@reldens/test-suite` `.claude/e2e-testing-guide.md`): `test-auto-recovery.spec.js`,
`test-kill-score.spec.js`, `test-item-growth.spec.js`, `test-ad-skins.spec.js`, `test-teleport-npc.spec.js`,
`test-death-teleport.spec.js` and `test-scores-reset.spec.js`, run self-hosted with
`npm run test:e2e -- --db-reset=<tests/config.json dbName>`.
