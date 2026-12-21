# Object Animations Engine

How a DB `objects` row becomes an animated sprite on the client, what each param
does, and how to reuse one spritesheet across many objects.

Main class: `lib/objects/client/animation-engine.js` (`AnimationEngine`).

## The one thing to understand: two different keys

An object row has two keys that do completely different jobs. Mixing them up is the
usual source of bugs.

- `client_key`: the object INSTANCE identity. Keys the sprite in the scene, hit
  routing, life bars, targeting and battle lookups. MUST be unique per object.
- `asset_key`: the loaded TEXTURE (spritesheet) name, just points at a PNG. Many
  objects can share it.

`asset_key` lives in `client_params`. If you omit it, it falls back to `client_key`.

Rule of thumb:
- Want two objects to be separate things in the game: give them different `client_key`.
- Want them to draw the same sprite: give them the same `asset_key`.

## Reuse one spritesheet across many objects (the recipe)

Give every object a UNIQUE `client_key`, point them all at the SAME `asset_key`, and
create only ONE assets row for that texture. The others reuse the already-loaded
texture, no assets row of their own needed.

DB example: three doors that look identical but are three real, independent doors.

```sql
-- objects: unique client_key each, same asset_key in client_params
INSERT INTO `objects` (`room_id`,`layer_name`,`tile_index`,`class_type`,`object_class_key`,`client_key`,`private_params`,`client_params`,`enabled`) VALUES
(21,'merge-collisions',3522,2,'door_3','door_house_3','{"runOnHit":true,"roomVisible":true,"yFix":6}','{"positionFix":{"y":-18},"frameStart":0,"frameEnd":3,"repeat":0,"hideOnComplete":false,"autoStart":false,"restartTime":2000,"asset_key":"door_house_3"}',1),
(21,'merge-collisions',3534,2,'door_4','door_house_4','{"runOnHit":true,"roomVisible":true,"yFix":6}','{"positionFix":{"y":-18},"frameStart":0,"frameEnd":3,"repeat":0,"hideOnComplete":false,"autoStart":false,"restartTime":2000,"asset_key":"door_house_3"}',1),
(21,'merge-collisions',4800,2,'door_5','door_house_5','{"runOnHit":true,"roomVisible":true,"yFix":6}','{"positionFix":{"y":-18},"frameStart":0,"frameEnd":3,"repeat":0,"hideOnComplete":false,"autoStart":false,"restartTime":2000,"asset_key":"door_house_3"}',1);

-- objects_assets: ONE row for the shared texture (attach it to the first door only)
INSERT INTO `objects_assets` (`object_id`,`asset_type`,`asset_key`,`asset_file`,`extra_params`) VALUES
(<door_3 id>,'spritesheet','door_house_3','door-a-x3.png','{"frameWidth":32,"frameHeight":64}');
```

Result: the `door_house_3` texture loads once; each door is its own instance, so a hit
animates the exact door you hit.

Do NOT give the three doors the same `client_key`. They then overwrite each other in
the client scene registry (only one sprite survives) and life-bar/targeting lookups
resolve to the wrong or a missing instance and crash. Sharing the texture is done with
`asset_key`, never by sharing `client_key`.

## Parameters

Values shown are from the door example above.

### private_params (server side, control WHEN the animation fires)

- `runOnHit`: play when the player collides with the object body. Door: `true`.
- `roomVisible`: broadcast the animation to everyone in the room. Door: `true`.
- `playerVisible`: send only to the player who triggered it, instead of the room. Door: unset.
- `yFix` (and `xFix`): shift the SERVER body + anchor by N pixels; moves collision AND render. Door: `6`.

### client_params (client side, control HOW it looks/plays)

- `asset_key`: texture to draw, shared across objects; falls back to `client_key`. Door: `door_house_3`.
- `frameStart` / `frameEnd`: first/last spritesheet frame; `0..3` = 4 frames. Door: `0` / `3`.
- `repeat`: loop count; `0` = play once, `-1` = loop forever. `AnimationEngine` falls back to `-1` when the value is not a number, but `AnimationObject` already defaults it to `0` server side, so a DB animation object plays once unless you set it. Door: `0`.
- `autoStart`: `true`, `"dyn"` or an animation key, see "The animations an object plays". With any of them the base
  animation is played on creation (needs more than 1 frame). Door: `false`.
- `hideOnComplete`: Phaser hides the sprite when the animation finishes. Door: `false`.
- `destroyOnComplete`: the sprite and its animation are removed when it finishes. Never with `repeat` `-1`, an endless
  animation never finishes.
- `restartTime`: milliseconds after finishing to reset to the first frame and pause. Door: `2000`.
- `positionFix` `{x,y}`: shift ONLY the rendered sprite, not the collision body. Door: `{y:-18}`.
- `enabled`: if false, no sprite is created (logs `Animation disabled`); default true. Door: inherits true.
- `animations`: more animations for the same sprite, see "The animations an object plays".
- `classKey`: the client class of the object, `client/customClasses/objects/<classKey>`, the `client_key` by default.
  Without a registered class the object uses `AnimationEngine`.
- `assetPath`: folder of the sheet when it is loaded after the preload, `/assets/custom/sprites/` by default.
- `isInteractive`: the sprite can be clicked. `highlightOnOver` and `highlightColor` tint it under the pointer, by
  default the `client/ui/animations/highlightOnOver` (on) and `client/ui/animations/highlightColor` (`0x00ff00`) config.

Note: `hideOnComplete` (hide) is different from `destroyOnComplete` (remove entirely).

`frameRate` in `client_params` is NOT used: `ObjectAnimationFactory.createAnimationFromAnimData()` replaces it with
`client/general/animations/frameRate`. Only the entries of `animations` can have their own `frameRate`.

## The animations an object plays

Every object (an NPC, an enemy, a chest) has a base animation and any number of extra ones.

- **Base**: `frameStart` to `frameEnd` of `client_params`, its key is the `client_key`.
- **Extra**: one entry per animation, `"<animation key>": {"start": 5, "end": 9}`. Optional properties: `frameRate`,
  `repeat`, `hideOnComplete` (the base values by default) and `asset_key`, the frames of another loaded sheet.

### Where the extra animations are stored

- A single object (an NPC, a door, a chest): the `animations` object of its `client_params`. Its `objects_animations`
  rows are loaded in the server and never reach the client.
- A respawned object (class type 7, the enemies): the `objects_animations` table, one row per animation with its
  `animationKey` and `animationData`. `RoomRespawn` writes them in `clientParams.animations` of every instance and they
  replace the `animations` of `client_params`.
- Every `objects_assets` row of the object is loaded, so an extra animation can be in its own file: add the row and use its
  `asset_key` in the animation. The base animation of a respawned object uses the first row.

### Walk animations

`ObjectAnimationFactory.updateObjectsAnimations()` runs on every position change and plays the first key that exists:

1. `<client_key>_<direction>`, for a single object
2. `<layer_name>_<objects.id>_<direction>`, for a respawned one (every instance has its own key, the id is shared)
3. the base animation

The directions are `down`, `left`, `right` and `up`.

### Idle animation

When the body stops, the walk animation stops and `autoStart` says what is played:

- `true`: the base animation. With the idle frames in `frameStart` and `frameEnd` the object has an idle, only with data.
  With `frameStart` and `frameEnd` in the same frame it stays on that still frame.
- `"dyn"` (`ObjectsConst.DYNAMIC_ANIMATION`): the walk animation of the last direction, it walks in the same place.
- Any other text: the extra animation with that key.
- Not set or `false`: the sprite stays on the last walk frame.

On creation the base animation is always the one played, whatever the `autoStart` value.

That is one idle for every direction. For an idle per direction add one extra animation for each (`..._idle_down`) and
change the `autoStart` of the object while it moves, from a client plugin:

```js
this.events.on('reldens.objectBodyChanged', ({body, key}) => {
    let movedObject = this.gameManager.getActiveScene().objectsAnimations[key];
    movedObject.autoStart = movedObject.layerName+'_'+movedObject.id+'_idle_'+body.dir;
});
```

Only for the objects that have those animations: check the key first in the `anims.anims.entries` of the scene.

The `client_params` of an NPC with the `client_key` `guard_1` and idle, walk and attack in one sheet:

```json
{
    "asset_key": "guard_1",
    "autoStart": true,
    "frameStart": 20,
    "frameEnd": 24,
    "repeat": -1,
    "animations": {
        "guard_1_down": {"start": 0, "end": 4},
        "guard_1_left": {"start": 5, "end": 9},
        "guard_1_right": {"start": 10, "end": 14},
        "guard_1_up": {"start": 15, "end": 19},
        "guard_1_attack": {"start": 25, "end": 29, "frameRate": 12, "repeat": 0}
    }
}
```

`repeat` `-1` is required here: the server default is `0`, the idle would play once. A respawned enemy uses the same
`autoStart`, `frameStart`, `frameEnd` and `repeat` in its `client_params`, and the walk and attack in `objects_animations`.

### Attack animation, or any other one

The frames are only data, as any extra animation. The engine plays by itself the base, walk and idle ones, so the moment
of the others comes from a client plugin or from the client class of the object:

```js
this.events.on('reldens.playerAttack', (message) => {
    let attacker = this.gameManager.getActiveScene().objectsAnimations[message.owner];
    if(!attacker?.sceneSprite){
        return;
    }
    let attackKey = attacker.layerName+'_'+attacker.id+'_attack';
    attacker.sceneSprite.once('animationcomplete-'+attackKey, () => {
        attacker.sceneSprite.anims.play(attacker.key, true);
    });
    attacker.sceneSprite.anims.play(attackKey, true);
});
```

- `<layer_name>_<objects.id>_attack` is the `animationKey` of the `objects_animations` row of a respawned enemy. For a
  single object use the key written in its `client_params`.
- `reldens.playerAttack` `(message, room)` is emitted for the attacks of the enemies too: `message.owner` is the key of the
  enemy in `objectsAnimations`. It covers the attack and effect skills (types 2 and 3), the shot of a physical one is the
  `rski.Ac` message, see "Play the attack" in `.claude/player-animations-configuration.md`.
- An enemy that moves during its attack plays its walk again on the next position change.
- A class registered with `classKey` can play an animation in any other moment. Samples: `TreasureChestClient`
  (`theme/plugins/objects/client/treasure-chest.js`) plays the extra animation `chest_forest_1_open`, and
  `TimingToolAnimation` (`timing-tool-animation.js`) draws a tool over the player while a timing object runs.

### Created once per session

An animation is created the first time its key appears and kept in `gameManager.createdAnimations` for the whole client
session. The same key with other frames in a later room, or an admin change, is not seen until the page is reloaded.

### Events

- `reldens.createDynamicAnimationsBefore` `(animationFactory, sceneDynamic)`: before all the objects of the room, the data
  of `sceneDynamic.objectsAnimationsData` can still be changed
- `reldens.createDynamicAnimation_<client_key>` `(animationFactory, animProps)`: before one object
- `reldens.createAnimationAfter` `{animationEngine}`: the sprite exists
- `reldens.objectBodyChange` `{body, key, changes}`: a property of the body changed, before it is applied
- `reldens.objectBodyChanged` `{body, key}`: the sprite was moved, BEFORE the walk or idle animation is played

## Object position

```
server body / anchor = tilePixel + yFix
rendered sprite = tilePixel + yFix + positionFix
```

- The collision uses the server body / anchor position.
- `yFix` moves the real object (collision + render).
- `positionFix` nudges only the drawing, to line the art up over the body.

Door: body at `tileY + 6`, sprite drawn at `tileY + 6 - 18 = tileY - 12`.

### Aligning a sprite taller than the tile

The sprite has no `setOrigin`, so Phaser uses origin `0.5, 0.5`: the sprite is drawn
CENTERED on the tile center. A sprite taller than the tile therefore spills equally
above and below the tile, and its foot does not rest on the tile.

To make the foot sit on the tile, raise it by half the overshoot:

```
positionFix.y ≈ -(frameHeight - tileHeight) / 2
```

Then nudge it a few px for empty art.

`positionFix` is a FIXED offset, it does not scale with the sprite. Each sprite
HEIGHT needs its own `positionFix.y`. If the sprite height changes by N pixels, adjust
`positionFix.y` by `-N/2` (taller sprite = more negative).

Examples on a 32px tile:

- 64px sprite: `-(64-32)/2 = -16` (the doors use `-18`, 2px extra for art padding).
- 68px sprite (same art, 4px taller): `-18 - (68-64)/2 = -20`.

## Lifecycle (what happens at runtime)

1. Server sends each object's `client_params` to the client as animation data.
2. `AnimationEngine` is constructed from those params.
3. `createAnimation()`:
   - if `enabled` is false, stop (logs `Animation disabled`);
   - if the `asset_key` texture is not loaded yet (for example an object created after the scene preload), load it
     once from the room preload assets (the `objects_assets` row `asset_file` and `extra_params`, the same data
     `ScenePreloader.preloadValidAssets()` uses) and retry `createAnimation()` after the loader completes;
   - register a Phaser animation named after `client_key`, using the `asset_key` frames;
   - create the sprite at the computed position and store it in the scene under
     `client_key`;
   - if `autoStart`, play now.
4. On hit, the server broadcasts the animation message; the client finds the sprite by
   `client_key` and calls `runAnimation()` to play it. `restartTime` resets it after.
5. When the body moves, the walk and idle animations are played as described in "The animations an object plays".
   An object whose body is not active (a dead enemy waiting for its respawn) is hidden, not animated.

## Code map (for maintainers)

- Key resolution: `AnimationEngine` constructor in `animation-engine.js`:

```js
this.asset_key = sc.get(props, 'asset_key', props.key);
```

- Instance registry (keyed by `client_key`): `AnimationEngine.createAnimation()`:

```js
currentScene.objectsAnimations[this.key] = this;
```

- Hit routing (by `client_key`): `ObjectsPlugin.startObjectAnimation()` in `lib/objects/client/plugin.js`:

```js
if(!sc.hasOwn(currentScene.objectsAnimations, message.key)){
    return false;
}
currentScene.objectsAnimations[message.key].runAnimation();
```

- Texture load (by `asset_key`, one per assets row): `ScenePreloader.preloadValidAssets()` in
  `lib/game/client/scene-preloader.js`:

```js
this.load.spritesheet(asset.asset_key, `/assets/custom/sprites/${asset.asset_file}`, assetParams);
```

- Missing texture fallback: `AnimationEngine.createAnimation()` loads the texture once from the room preload
  assets and retries when the loader completes (see Lifecycle above).
- Position math (server): `P2world.createWorldObject()` in `lib/world/server/p2world.js`:

```js
posX += sc.get(roomObject, 'xFix', 0);
posY += sc.get(roomObject, 'yFix', 0);
```

- Position math (client): `AnimationEngine.calculateAnimPosition()` and the sprite placement in
  `AnimationEngine.createAnimation()`:

```js
let spriteX = this.positionFix ? this.animPos.x : this.x;
let spriteY = this.positionFix ? this.animPos.y : this.y;
```

- Server params: defaults in the `AnimationObject` constructor (`this.clientParams`) in
  `lib/objects/server/object/type/animation-object.js`; `client_key`/param mapping in the `BaseObject` constructor
  (`this.key = props.client_key;`) and `BaseObject.mapClientParams()` in
  `lib/objects/server/object/type/base-object.js`.
- `client_key` is also the lookup key for life bars, battle and targeting
  (`lib/actions/client/receiver-wrapper.js`, `lib/game/client/scene-dynamic.js`), which is
  why it must be unique.
