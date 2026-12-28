# Skills, Items And Drops Animations

The animations that are their own sprites, drawn over or under the characters: attack, effect, hit, bullet, cast, death,
revive, level up, used items and dropped items.

The sprite of the character itself can also play its own animation for each of these states, see "Character Own
Animations". Its frames and its walk and idle animations are in `.claude/player-animations-configuration.md` for the
players and in `.claude/object-animations-engine.md` for the NPCs and the enemies.

## Skills Animations

### Where they are stored

- **For every skill**: the config `client/skills/animations/<key>`, one JSON row (type 4):

```json
{"key":"default_hit","animationData":{"enabled":true,"type":"spritesheet","img":"default_hit","frameWidth":64,"frameHeight":64,"start":0,"end":3,"repeat":0,"depthByPlayer":"above"}}
```

- **For one skill**: the `skills_skill_animations` table, with the `skill_id`, the `key` (`atk`, `eff`, `bullet`, `hit`,
  `cast`, `death`) and the `animationData`. `DataLoader.appendSkillsAnimations()` (`lib/actions/server/data-loader.js`)
  adds them to the same config list on the server start, with the key `<skill key>_<key>` (`fireball_bullet`).
- Its `classKey` is the key of a class registered in `client/customClasses/skills/animations/<classKey>`: its static
  `prepareAnimation` and `createAnimation` run after the default preload and creation of the animation.
- The `blockMovement` of the skill `customData` is copied to its animations: the cast sprite stays in its place instead of
  following the player.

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
  right. The direction played is the one from the owner to the target, the longest distance wins with `1`, or the current
  direction of the character when it has no target. It compares the positions of both characters: a player sprite is
  drawn at its position minus `client/players/size/leftOffset` and `topOffset`, and those offsets are added back first

`PreloaderHandler` (`lib/actions/client/preloader-handler.js`) loads them on `reldens.preloadUiScene` and creates them on
`reldens.createPreload`, once per client session.

### Which one is played, and when

- **Attack and effect** (skills of types 2 and 3): `<skill key>_atk` and `<skill key>_eff`, or `default_atk` and
  `default_eff`, on the attacker. `default_eff` is not in the basic config, add it to see the effects.
- **Hit**: `<skill key>_hit`, or `default_hit`. On the target with the attack of types 2 and 3, on the place of the hit with
  types 4 and 5 (the bullets).
- **Bullet** (types 4 and 5): `<skill key>_bullet`, or `default_bullet`. With `dir` the server gives the direction of the
  shot: left or right with `3`, up or down with any other value (`P2world.calculateDirection()`).
- **Cast**: `<skill key>_cast`, or `default_cast`, only for a skill with `castTime` over `0`, of a player or an enemy. It
  follows the caster, unless the skill has `blockMovement`. `default_cast` is not enabled in the basic config.
- **Death**: `<skill key of the last attack>_death`, or `default_death`, on the place of the death of a player or an enemy
  (`ObjectBattleAnimation`), at the depth of the dead character (or of the death position plus the sprite height when
  the character sprite is already gone). When the animation does not exist yet it is tried again every
  `client/general/animations/missingSpritesTimeOut` (200 milliseconds) up to
  `client/general/animations/missingSpritesMaxRetries` (5) times.
- **Revive**: `default_revive`, on the revived player (`PlayerReviveDisplay`).

Only an animation in the list with its file loaded is played, a missing default one just shows nothing.

### Messages and events for a plugin

- `<skill key>_atk` and `<skill key>_eff` `{owner, target}`: the attack of types 2 and 3, sent to the whole room. The client
  emits `reldens.playerAttack` `(message, room)` with it, for the players and for the enemies.
- `<skill key>_hit` `{x, y, owner, target}`: the hit of types 4 and 5
- `rski.Bc`: the cast of a player or an enemy starts. `rski.Ac`: the shot of types 4 and 5, from a player or an enemy
- `rski.Ad`: the damage made by a player, to the whole room. `rski.Lu`: the level up, only for its player

`owner` and `target` are the session ID of a player or the key of an object. In the `rski` messages they are in
`data.extraData`: `oT` and `tT` the types, `oK` and `tK` the keys.

## Level Up Animations

The `skills_class_level_up_animations` table, with the same `animationData`. `DataLoader.appendLevelsAnimations()` adds
them to `client/levels/animations` with one of these keys:

- without class path and level: `level_default`
- with `class_path_id`: `level_<class key>`
- with `level_id`: `level_<level>`, the level number (`skills_levels.key`) and not the row id
- with both: `level_<class key>_<level>`

Only the player who levels up sees it, over its player: the first that exists of `level_<class key>_<level>`,
`level_<class key>`, `level_<level>` and `level_default`.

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

## Character Own Animations

Besides the sprites above, the sprite of the character itself (a player, an NPC or an enemy) plays its own animation for
each state when that animation exists (`CharacterAnimations`, `lib/game/client/engine/character-animations.js`). The key
is `<character key>_<state>`, tried first with the direction (`_down`, `_left`, `_right`, `_up`) and then without it, like
`journeyman_fireball_cast_left` or `journeyman_fireball_cast`.

- The character key: the avatar key of a player (its class path key, or `player` for a class path without its image), the
  `client_key` of an object, then its `<layer_name>_<objects.id>`.
- Cast: `<skill key>_cast`, then `default_cast`. It repeats until the skill runs.
- Attack and effect: `<skill key>_atk` or `<skill key>_eff`, then `default_atk` or `default_eff`.
- Bullet: `<skill key>_bullet`, then `default_bullet`.
- Hit: `<skill key>_hit`, then `default_hit`. Only when no other state is playing.
- Death: `<skill key>_death`, then `default_death`. The character is hidden when it ends.
- Only for the players: revive `default_revive`, level up `level_<level>` then `level_default`, used item `aK_<item key>`.
- Idle: `idle`, while the character stands still.

The direction is the one towards the target, or the current one of the character. How they play:

- A state plays to its end even while the character walks. With `client/general/animations/walkInterruptsCharacterAnimations`
  set to `1` (`0` by default) the walk replaces it.
- It ends when its animation completes or at its `destroyTime`. An animation with `repeat` `-1` and no `destroyTime` plays
  once, except the cast.
- A dead character plays only its death until it is revived. With
  `client/objects/animations/changeBodyVisibilityOnInactiveState` set to `0` (`1` by default) the dead objects are not
  hidden.
- When a state ends the character walks again, plays its idle or shows its still frame.
- Any other code that plays or stops an animation on the sprite takes it over and releases the state.

The frames of the players are in `client/players/animations/<avatar key>Frames`, see
`.claude/player-animations-configuration.md`. The ones of the objects are in the `animations` of the `client_params` or
the `objects_animations` rows, see `.claude/object-animations-engine.md`.
