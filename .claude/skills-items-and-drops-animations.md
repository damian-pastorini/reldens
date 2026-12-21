# Skills, Items And Drops Animations

The animations that are their own sprites, drawn over or under the characters: attack, effect, hit, bullet, cast, death,
revive, level up, used items and dropped items.

The animations of the characters themselves (walk, idle, attack pose) are in `.claude/player-animations-configuration.md`
for the players and in `.claude/object-animations-engine.md` for the NPCs and the enemies.

## Skills Animations

### Where they are stored

- **For every skill**: the config `client/skills/animations/<key>`, one JSON row (type 4):

```json
{"key":"default_hit","animationData":{"enabled":true,"type":"spritesheet","img":"default_hit","frameWidth":64,"frameHeight":64,"start":0,"end":3,"repeat":0,"depthByPlayer":"above"}}
```

- **For one skill**: the `skills_skill_animations` table, with the `skill_id`, the `key` (`bullet`, `hit`, `cast`, `death`)
  and the `animationData`. `DataLoader.appendSkillsAnimations()` (`lib/actions/server/data-loader.js`) adds them to the
  same config list on the server start, with the key `<skill key>_<key>` (`fireball_bullet`).

The skills importer writes the table from the `animations` of each skill, with the shared values in
`defaults.animations` (`defaults` for all of them, or by animation key). With `appendSkillKeyOnAnimationImage` the skill key
is added before the `img`.

### The animationData

- `enabled`: required, without `true` the animation is not loaded
- `type`: `spritesheet`
- `img`: file name without extension, in `assets/custom/actions/sprites/` of the theme
- `frameWidth`, `frameHeight`, `start`, `end`: the frames
- `repeat`: `0` plays once, `-1` forever (only for a bullet, or with `destroyTime`)
- `frameRate`: `client/general/animations/frameRate` by default, or `duration`, the milliseconds of the whole animation
- `hide`: hide the sprite at the end, `true` by default
- `destroyTime`: milliseconds until a cast or level up sprite is removed. Without it the sprite is never destroyed, only
  hidden at its end
- `depthByPlayer`: `"above"` draws a hit, cast or level up over the player. Any other value draws it under the player
- `dir`: one file per direction, `<img>_<direction>.png`. `0` none, `1` the four directions, `2` up and down, `3` left and
  right

`PreloaderHandler` (`lib/actions/client/preloader-handler.js`) loads them on `reldens.preloadUiScene` and creates them on
`reldens.createPreload`, once per client session.

### Which one is played, and when

- **Attack and effect** (skills of types 2 and 3): `default_atk` and `default_eff`, on the attacker. `default_eff` is not
  in the basic config, add it to see the effects. See "Current limits" for the ones of a single skill.
- **Hit**: `<skill key>_hit`, or `default_hit`. On the target with the attack of types 2 and 3, on the place of the hit with
  types 4 and 5 (the bullets).
- **Bullet** (types 4 and 5): `<skill key>_bullet`, or `default_bullet`. With `dir` the server gives the direction of the
  shot: left or right with `3`, up or down with any other value (`P2world.calculateDirection()`).
- **Cast**: `<skill key>_cast`, or `default_cast`, only for a skill with `castTime` over `0`. It follows the player.
  `default_cast` is not enabled in the basic config.
- **Death**: `<skill key of the last attack>_death`, or `default_death`, on the place of the death of a player or an enemy
  (`ObjectBattleAnimation`). When the animation does not exist yet it is tried again every
  `client/general/animations/missingSpritesTimeOut` (200 milliseconds) up to
  `client/general/animations/missingSpritesMaxRetries` (5) times.
- **Revive**: `default_revive`, on the revived player (`PlayerReviveDisplay`).

Only an animation in the list with its file loaded is played, a missing default one just shows nothing.

### Messages and events for a plugin

- `<skill key>_atk` and `<skill key>_eff` `{owner, target}`: the attack of types 2 and 3, sent to the whole room. The client
  emits `reldens.playerAttack` `(message, room)` with it, for the players and for the enemies.
- `<skill key>_hit` `{x, y, owner, target}`: the hit of types 4 and 5
- `rski.Bc`: the cast of a player starts. `rski.Ac`: the shot of types 4 and 5, from a player or an enemy
- `rski.Ad`: the damage made by a player, to the whole room. `rski.Lu`: the level up, only for its player

`owner` and `target` are the session ID of a player or the key of an object. In the `rski` messages they are in
`data.extraData`: `oT` and `tT` the types, `oK` and `tK` the keys.

## Level Up Animations

The `skills_class_level_up_animations` table, with the same `animationData`. `DataLoader.appendLevelsAnimations()` adds
them to `client/levels/animations` with one of these keys:

- without class path and level: `level_default`
- with `class_path_id`: `level_<class key>`
- with `level_id`: `level_<skills_levels.id>`, the row id and not the level number
- with both: `level_<class key>_<skills_levels.id>`

Only the player who levels up sees it. `level_<class key>` is used before `level_default`.

## Used Items Animations

The `animationData` of the `customData` of the item (`items_item`), played when a usable item runs
(`InventoryReceiver`, `lib/inventory/client/inventory-receiver.js`). The sheet is `/assets/custom/sprites/<item key>.png`,
loaded the first time the item is used.

- `frameWidth`, `frameHeight` (64), `start` (0), `end` (1), `repeat` (3), `frameRate` (the general one), `hide` (`true`). The
  `0` in `repeat` and `end` is taken as missing and gets the default
- `usePlayerPosition`: draw it on the player, or `fixedX` and `fixedY` for a fixed place
- `followPlayer`: it moves with the player
- `startsOnTarget`: on the target player instead of the player of each client
- `destroyOnComplete`: remove it at the end
- `closeInventoryOnUse`: close the inventory of the owner
- `ignoreIfPlaying`: `true` by default, using it again does not restart it

## Dropped Items Animations

The `drops_animations` table, one row per item: `asset_type`, `asset_key`, `file` (in `assets/custom/sprites/`) and the
JSON `extra_params` with `start`, `end`, `repeat`, `frameWidth` and `frameHeight`.

- With `end` over `start` the drop plays by itself, forever without a `repeat`. `autoStart` and `hideOnComplete` are used only
  for the drops already on the floor when a player enters the room, a drop that falls in front of the player always plays.
- Without the frame size it uses `client/map/dropsTile/width` and `client/map/dropsTile/height`, or the size of the map tiles.
- `yoyo` is sent to the client and not used.

A drop is one more object in the client (`AnimationEngine`), so everything in `.claude/object-animations-engine.md` about
the base animation applies to it.

## Map Tiles Animations

The animated tiles come from the `animation` of the tileset tiles in the map file, see "Tile Animations" in
`.claude/tileset-to-map-generator-technical.md`.

## Current Limits

What the data allows to save and the client does not do:

1. A `skills_skill_animations` row with the key `atk` or `eff` is loaded and never played:
   `ReceiverWrapper.playAttackOrEffectAnimation()` looks for the skill key without the `_atk` or `_eff`, so it always plays the
   default one. A picture per skill needs a plugin on `reldens.playerAttack`, or the `hit` animation.
2. The level up animations with a `level_id` are never played: `ReceiverWrapper.onLevelUp()` looks for them with the new
   skills of the level and not with the level.
3. The `classKey` of `skills_skill_animations` is saved as `class` in the list and the client reads `classKey`, so it does
   nothing.
4. `blockMovement` in the skill `customData` stops the player in the server while casting, but the client does not receive
   it in the animation: the cast sprite always follows the player.
