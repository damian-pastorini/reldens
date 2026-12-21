# Player Animations Configuration

## Overview

Player sprite animations and size are configured via the `config` table (database-driven).
There is no dedicated entity for animations - all values are stored as config rows.
When each walk animation is played and stopped, and how the sprite moves, is described in `.claude/movement-smoothness.md`.

## Player Size

Controls the spritesheet frame dimensions used when loading the player sprite.

**Scope**: `client`

- `client/players/size/width` - frame width in pixels (default: `52`)
- `client/players/size/height` - frame height in pixels (default: `72`)

These are read in:
- `lib/game/client/scene-preloader.js` `ScenePreloader` constructor, which only builds the spritesheet frame size used by Phaser `load.spritesheet()` (the fallback player sprite and the class paths sprites loaded through `uiScene.playerSpriteSize`):

```js
this.playerSpriteSize = {
    frameWidth: this.gameManager.config.get('client/players/size/width', 52),
    frameHeight: this.gameManager.config.get('client/players/size/height', 72)
};
```

- `lib/users/client/plugin.js` `UsersPlugin.showAvatarContainer()`, which reads `client/players/size/width` and `client/players/size/height` to size the character selection avatar preview

Note: size is global only. Per-class-path size is not implemented yet.

## Animation Frames

Frame ranges define which spritesheet frames correspond to each movement direction.

### Default frames (fallback for all class paths)

**Config key**: `client/players/animations/defaultFrames`
**Type**: stored as one number row (type 2) per leaf, e.g. `client/players/animations/defaultFrames/left/start`; ConfigManager rebuilds them into the nested object below

```json
{
    "left":  { "start": 3, "end": 5 },
    "right": { "start": 6, "end": 8 },
    "up":    { "start": 9, "end": 11 },
    "down":  { "start": 0, "end": 2 }
}
```

### Per-class-path frame overrides

**Config key**: `client/players/animations/{avatarKey}Frames`
**Type**: same shape as `defaultFrames`, one number row per leaf

Where `avatarKey` is the `key` field of the `skills_class_path` record for that class path.

Example for a class path with `key = "mage"`:
- Config path: `client/players/animations/mageFrames`

```json
{
    "left":  { "start": 9,  "end": 11 },
    "right": { "start": 3,  "end": 5  },
    "up":    { "start": 6,  "end": 8  },
    "down":  { "start": 0,  "end": 2  }
}
```

If no per-class-path config row exists, the `defaultFrames` value is used as fallback.

**Resolution logic** (`lib/game/client/scene-preloader.js` `ScenePreloader.createPlayerAnimations()`):
```javascript
let defaultFrames = this.gameManager.config.get('client/players/animations/defaultFrames');
let avatarFrames = this.gameManager.config.getWithoutLogs(
    'client/players/animations/'+avatarKey+'Frames',
    defaultFrames
);
let walkFrames = Object.assign({}, defaultFrames, avatarFrames);
```

A walk direction missing in `{avatarKey}Frames` uses the one of `defaultFrames`.
Every value is read as `walkFrames.left.start || 3`, so a configured `0` is taken as missing and gets the value of the
3 frames sheet: `3` to `5` for left, `6` to `8` for right, `9` to `11` for up and `0` to `2` for down. Only the down row can
start in the frame `0`, and no row can end in it.

### How avatarKey is assigned

The `avatarKey` is set server-side from `skills_class_path.key` in
`lib/actions/server/player-enricher.js` (`PlayerEnricher.withClassPath()` for the players list and
`PlayerEnricher.withSkillsServerAndClassPath()` for the current player) and sent to the client as part of
player state data:

```js
player.currentClassPathKey = player.avatarKey = classPath.related_skills_class_path.key;
```

## Other animation config keys

- `client/players/animations/fallbackImage` - sprite filename to use when no class-path sprite is found (default: `GameConst.IMAGE_PLAYER_BASE`)
- `client/players/animations/basedOnPress` - if `true`, animation plays on key press; if `false`, plays based on position delta
- `client/players/animations/collideWorldBounds` - whether player physics body collides with world bounds
- `client/players/animations/fadeDuration` - duration in ms of the camera `fadeFrom()` played when the player scene is created (default: `1000`)
- `client/players/animations/diagonalHorizontal` - if `true`, horizontal animation plays during diagonal movement

## Sprite loading flow

1. Server sends class path data (including `key`) to client with initial game data
2. `lib/actions/client/preloader-handler.js` `PreloaderHandler.preloadClassPaths()` iterates all class paths and calls
   `uiScene.load.spritesheet(avatarKey, '/assets/custom/sprites/'+avatarKey+GameConst.FILES.EXTENSIONS.PNG, uiScene.playerSpriteSize)`
3. After load, `PreloaderHandler.createAvatarsAnimations()` calls `createPlayerAnimations(avatarKey)` which reads the per-class-path
   or default frame config and registers Phaser animations keyed as `{avatarKey}_{direction}`
   (e.g. `mage_left`, `mage_right`, `mage_up`, `mage_down`)
4. `ScenePreloader.preloadPlayerDefaultSprite()` loads the `fallbackImage` with the key `GameConst.IMAGE_PLAYER`
   (`player`). A class path without its sprite file uses the `player` image and animations
   (`gameManager.mappedAvatars[<class key>]` is `player`)
5. The configured skins that are not class paths are loaded by `SkinsSpritesPreloader`
   (`lib/users/client/skins-sprites-preloader.js`) and go through the same `createPlayerAnimations(skinKey)`, so they use
   the same size, the same frames config (`client/players/animations/{skinKey}Frames`) and the same events.
   `PlayersSkinSwitcher` changes the texture and the `avatarKey` of the sprite when the player skin changes

## Idle, attack and any other animation

Every key of `{avatarKey}Frames` (or of `defaultFrames` for an avatar without its own frames) besides the four walk
directions is one more animation of that avatar, created with the key `{avatarKey}_{config key}`
(`AvatarExtraAnimations`, `lib/users/client/avatar-extra-animations.js`): `idle`, `idle_left`, `fireball_cast_left`,
`default_atk` or any other. It is stored like the walk frames, one row per value
(`client/players/animations/mageFrames/idle_down/start`):

- `start` and `end`: the frames
- `frameRate`: `client/general/animations/frameRate` by default
- `repeat`: `0` by default, it plays once, and `-1` for the keys that start with `idle`
- `destroyTime`: milliseconds until the animation ends
- `asset_key`: the frames of another image, `/assets/custom/sprites/<asset_key>.png`, loaded with the players size or the
  `frameWidth` and `frameHeight` of the animation

A wrong value or a missing image only discards that animation, with an error in the log. Every sheet played on the same
sprite should have the same frame size: the sprite position is the center of the frame.

The engine plays them by itself: the idle (`idle_<direction>`, or `idle`) while the player stands still, and the cast,
attack, effect, bullet, hit, death, revive, level up and used item states, see "Character Own Animations" in
`.claude/skills-items-and-drops-animations.md`.

For anything the config does not cover, a client plugin can still use the events: `reldens.createPlayerAnimations`
`(scenePreloader, avatarKey)` after the animations of every class path and skin (`scenePreloader.createAnimationWith()`,
always with `hide` `false` for a player sprite), `reldens.runPlayerAnimation` `(playerEngine, playerId, playerState,
playerSprite)` after every walk update and `reldens.playerAttack` `(message, room)` for every attack and effect. An
animation played by a plugin on the sprite releases the state that was playing.

The pictures drawn OVER the characters (the attack, hit, bullet, cast, death, revive and level up effects) are not
animations of the player sprite, see `.claude/skills-items-and-drops-animations.md`.
