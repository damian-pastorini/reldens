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
let avatarFrames = this.gameManager.config.getWithoutLogs(
    'client/players/animations/'+avatarKey+'Frames',
    this.gameManager.config.get('client/players/animations/defaultFrames')
);
```

Every value is read as `avatarFrames.left.start || 3`, so a configured `0` is taken as missing and gets the value of the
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
   (`player`). A class path without its sprite file maps and creates the animations of `player`, not of its own key
   (`gameManager.mappedAvatars['player']`), so `PlayerEngine.addPlayer()` finds no mapped avatar for that class: every
   class path needs its own `<key>.png`
5. The configured skins that are not class paths are loaded by `SkinsSpritesPreloader`
   (`lib/users/client/skins-sprites-preloader.js`) and go through the same `createPlayerAnimations(skinKey)`, so they use
   the same size, the same frames config (`client/players/animations/{skinKey}Frames`) and the same events.
   `PlayersSkinSwitcher` changes the texture and the `avatarKey` of the sprite when the player skin changes

## Idle, attack and any other animation

The engine creates and plays only the four walk animations. Every other player animation (idle, attack, hurt, cast, die)
is added by a client plugin with the events below, without any engine change. All the classes and skins get it from the
same code, because every event gives the `avatarKey`.

### 1. Load the sheet

- Frames in the same class sheet: nothing to load, add the rows under the walk ones.
- Frames in another file: load it once on `reldens.preloadUiScene`, with its own texture key:

```js
this.events.on('reldens.preloadUiScene', (uiScene) => {
    uiScene.load.spritesheet('mage_attack', '/assets/custom/sprites/mage_attack.png', uiScene.playerSpriteSize);
});
```

Every sheet played on the same sprite should have the same frame size: the sprite position is the center of the frame.

### 2. Create the animations

`reldens.createPlayerAnimations` `(scenePreloader, avatarKey)` is emitted after the walk animations of each class path and
skin, again on every room:

```js
this.events.on('reldens.createPlayerAnimations', (scenePreloader, avatarKey) => {
    scenePreloader.createAnimationWith({
        k: avatarKey+'_idle_down',
        img: avatarKey,
        start: 20,
        end: 24,
        repeat: -1,
        frameRate: 4,
        hide: false
    });
});
```

The properties of `ScenePreloader.createAnimationWith()`:

- `k`: the animation key, created only once per client session (`gameManager.createdAnimations`)
- `img`: the texture key
- `start` and `end`: the frames
- `repeat`: `-1` forever, `0` plays once
- `frameRate`: `client/general/animations/frameRate` by default
- `hide`: `true` by default, it hides the sprite when the animation ends. ALWAYS `false` for a player sprite

### 3. Play the idle

`reldens.runPlayerAnimation` `(playerEngine, playerId, playerState, playerSprite)` is emitted by
`PlayerEngine.updatePlayerState()` after the walk was played or stopped, for every player in the room:

```js
this.events.on('reldens.runPlayerAnimation', (playerEngine, playerId, playerState, playerSprite) => {
    if(playerState.mov || false === playerSprite.interpolationTarget?.isReached){
        return;
    }
    playerSprite.anims.play(playerSprite.avatarKey+'_idle_'+playerState.dir, true);
});
```

- The condition is the one of `PlayerEngine.stopPlayerAnimation()`: without the `isReached` check the idle starts while
  the sprite is still arriving.
- With the client interpolation on, the event runs only while the sprite has a pending position, so nothing stops the idle
  until the player walks again, and the walk animation replaces it by itself.
- A player who has not moved since it entered the room never emitted that event: start its idle on
  `reldens.playerEngineAddPlayer` `(playerEngine, id, addPlayerData)`, the sprite is `playerEngine.players[id]` and the
  direction `addPlayerData.dir`.

### 4. Play the attack

- Attack and effect skills (types 2 and 3): `reldens.playerAttack` `(message, room)`, emitted by
  `ReceiverWrapper.playAttackOrEffectAnimation()` for every attack in the room, from a player or from an enemy.
  `message.act` is `<skill key>_atk` or `<skill key>_eff`, `message.owner` and `message.target` are the session ID of a
  player or the key of an object. `playerEngine.players[message.owner]` is the attacker sprite, when it is a player.
- Physical skills (types 4 and 5, the bullets) do not send `_atk` or `_eff`: the shot is the `rski.Ac` message
  (`SkillConst.ACTION_SKILL_AFTER_CAST`, with `data.skillKey` and `data.extraData`), so the plugin has to listen to the room
  messages, `room.onMessage('*', ...)` on `reldens.activateRoom` `(room, gameManager)`. With that message the engine also
  plays and stops the walk animation towards the target (`ReceiverWrapper.onSkillAfterCast()`), so the player faces it. An
  attack of type 2 does not turn the player: use the position of the target to choose the direction of the animation.
- Play it with `repeat` `0` and go back to the idle on the `animationcomplete-<animation key>` event of the sprite.
- While the player walks, the walk animation is played again on every frame and replaces the attack at once. An attack
  that has to be seen while walking must be played again from the `reldens.runPlayerAnimation` listener until its time ends
  (with the `startFrame` of the elapsed time, otherwise it restarts on every frame).

The pictures drawn OVER the characters (the attack, hit, bullet, cast, death, revive and level up effects) are not
animations of the player sprite, see `.claude/skills-items-and-drops-animations.md`.
