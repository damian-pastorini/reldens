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

DB example: three doors that look identical but are three real, independent doors. These are the doors of the
`reldens-new-age-town` room of the sample data (`migrations/production/reldens-sample-data-v4.0.0.sql`):

```sql
-- objects: unique client_key each, same asset_key in client_params
INSERT INTO `objects` (`room_id`,`layer_name`,`tile_index`,`class_type`,`object_class_key`,`client_key`,`private_params`,`client_params`,`enabled`) VALUES
(41,'merge-collisions',2078,2,'door_3','door_house_3','{"runOnHit":true,"roomVisible":true,"yFix":6,"collisionResponse":false}','{"positionFix":{"y":-22},"frameStart":0,"frameEnd":3,"repeat":0,"hideOnComplete":false,"autoStart":false,"restartTime":2000,"asset_key":"door_house_3"}',1),
(41,'merge-collisions',3387,2,'door_4','door_house_4','{"runOnHit":true,"roomVisible":true,"yFix":6,"collisionResponse":false}','{"positionFix":{"y":-26},"frameStart":0,"frameEnd":3,"repeat":0,"hideOnComplete":false,"autoStart":false,"restartTime":2000,"asset_key":"door_house_3"}',1),
(41,'merge-collisions',3242,2,'door_5','door_house_5','{"runOnHit":true,"roomVisible":true,"yFix":6,"collisionResponse":false}','{"positionFix":{"y":-22},"frameStart":0,"frameEnd":3,"repeat":0,"hideOnComplete":false,"autoStart":false,"restartTime":2000,"asset_key":"door_house_3"}',1);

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
- `collisionResponse`: `false` makes the body pass-through, the hit is still detected and still runs the animation.
  Without it the body is solid (objects are `DYNAMIC` bodies by default) and blocks the way. Door: `false`.
- `collisionType`: the body type, `DYNAMIC` by default; a body on a wall tile needs `STATIC` (`2`) or the wall pushes it.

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
- `positionFix` `{x,y}`: shift ONLY the rendered sprite, not the collision body, also while the object walks (the
  skills sprites over it follow the sprite, the skills directions keep using the body). The depth is the bottom
  of the body, `y + tileHeight / 2` like the players `y + physicalBody height / 2`, whatever the `positionFix` and the
  empty rows of the sheet, so the character standing in front is drawn over the other one. Door: `{y:-22}`.
- `enabled`: if false, no sprite is created (logs `Animation disabled`); default true. Door: inherits true.
- `animations`: more animations for the same sprite, see "The animations an object plays".
- `classKey`: the client class of the object, `client/customClasses/objects/<classKey>`, the `client_key` by default.
  Without a registered class the object uses `AnimationEngine`.
- `assetPath`: folder of the sheet when it is loaded after the preload, `/assets/custom/sprites/` by default.
- `isInteractive`: the sprite can be clicked. `highlightOnOver` and `highlightColor` tint it under the pointer, by
  default the `client/ui/animations/highlightOnOver` (on) and `client/ui/animations/highlightColor` (`0x00ff00`) config.

Note: `hideOnComplete` (hide) is different from `destroyOnComplete` (remove entirely).

`frameRate` in `client_params` is the frame rate of the base animation, `client/general/animations/frameRate` by default.
The entries of `animations` use their own `frameRate` or this one.

## The animations an object plays

Every object (an NPC, an enemy, a chest) has a base animation and any number of extra ones.

- **Base**: `frameStart` to `frameEnd` of `client_params`, its key is the `client_key`.
- **Extra**: one entry per animation, `"<animation key>": {"start": 5, "end": 9}`. Optional properties: `frameRate`,
  `repeat`, `hideOnComplete` (the base values by default), `destroyTime` and `asset_key`, the frames of another loaded
  sheet.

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

When the body stops, the walk animation stops and the object plays its idle, the first extra animation that exists of
`<client_key>_idle_<direction>`, `<client_key>_idle`, `<layer_name>_<objects.id>_idle_<direction>` and
`<layer_name>_<objects.id>_idle`. Without an idle, `autoStart` says what is played:

- `true`: the base animation. With the idle frames in `frameStart` and `frameEnd` the object has an idle, only with data.
  With `frameStart` and `frameEnd` in the same frame it stays on that still frame.
- `"dyn"` (`ObjectsConst.DYNAMIC_ANIMATION`): the walk animation of the last direction, it walks in the same place.
- Any other text: the extra animation with that key.
- Not set or `false`: the sprite stays on the last walk frame.

On creation the idle is played, or without it the base animation with any `autoStart` value.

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
        "guard_1_default_atk": {"start": 25, "end": 29, "frameRate": 12, "repeat": 0}
    }
}
```

`repeat` `-1` is required here: the server default is `0`, the idle would play once. A respawned enemy uses the same
`autoStart`, `frameStart`, `frameEnd` and `repeat` in its `client_params`, and the walk and attack in `objects_animations`.

### Attack animation, or any other one

The engine plays by itself the animations of every skill state (cast, attack, effect, bullet, hit and death) of the object,
with the keys in "Character Own Animations" of `.claude/skills-items-and-drops-animations.md`: `guard_1_default_atk` above,
or `<layer_name>_<objects.id>_<skill key>_atk` as the `animationKey` of an `objects_animations` row of a respawned enemy.

- `reldens.playerAttack` `(message, room)` is emitted for the attacks of the enemies too: `message.owner` is the key of the
  enemy in `objectsAnimations`.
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
server body / anchor = tileCenter + yFix
rendered sprite center = tileCenter + yFix + positionFix
```

- `tileCenter` is `column * tileWidth + tileWidth / 2` and `row * tileHeight + tileHeight / 2` (`P2world` loop over the
  layer cells, `lib/world/server/p2world.js`).
- The collision uses the server body / anchor position.
- `yFix` moves the real object (collision + render).
- `positionFix` nudges only the drawing, to line the art up over the body.

Door on a tile whose top is `T`: tile center `T + 16`, body center `T + 16 + 6 = T + 22`, sprite center
`T + 22 - 22 = T`, so the 64 px door covers `T - 32` to `T + 32`: the door tile and the tile above it.

### Aligning a sprite taller than the tile

The sprite has no `setOrigin`, so Phaser uses origin `0.5, 0.5`: the sprite is drawn
CENTERED on its position. A sprite taller than the tile therefore spills equally
above and below the tile, and its foot does not rest on the tile.

To make the foot (the bottom of the frame) sit on the bottom of the tile:

```
positionFix.y = tileHeight / 2 - frameHeight / 2 - yFix
```

`positionFix` is a FIXED offset, it does not scale with the sprite. Each sprite
HEIGHT needs its own `positionFix.y`. If the sprite height changes by N pixels, adjust
`positionFix.y` by `-N/2` (taller sprite = more negative).

Examples on a 32px tile:

- 64px door with `yFix` `6`: `16 - 32 - 6 = -22` (the demo doors). Without `yFix`: `-16`.
- 68px sprite with `yFix` `6`: `16 - 34 - 6 = -24`.
- 96px tall door (3 tiles) with `yFix` `6`: `16 - 48 - 6 = -38`.

The demo `door_4` uses `-26`, 4 px higher than the formula, to fit its own house art.

## Doors and other objects played on hit

### How the object finds its place and its body

- The object is matched to the map by `layer_name + tile_index` (`P2world.createRoomObjectBody()`). Every cell of every
  layer is checked, empty cells too, so `layer_name` only has to be a layer that exists in the map: the demo doors use
  `merge-collisions` and their cell there is empty.
- With a `layer_name` that no map layer has, no body is created and the position is never set: the sprite is drawn at
  `0,0 + positionFix` and never plays.
- Two objects with the same `layer_name` and `tile_index`: the second one replaces the first.
- The body is ALWAYS one tile (32x32), centred on the tile center + `xFix`/`yFix` (`P2world.createWorldObject()`). The size
  of the sprite never changes the body.
- With `"collisionResponse":false` the player walks through the body and the contact still fires: `beginContact`,
  `playerHitObjectBegin` and the `onHit` of the object. `AnimationObject.onHit` sends the animation to the whole room with
  `roomVisible`, or only to that player with `playerVisible`, and every client plays the sprite of that `client_key`.

### The change point under a door, and the order of the hits

- A change point body is HALF a tile (16x16), centred on its tile (`P2world.createChangePoint()`), and it is solid when
  the room change is refused.
- The door body (32x32, 6 px lower with the demo `yFix`) contains the change point body when both are on the same tile,
  so a player walking up into the doorway always hits the door first, 14 px before the change point.
- The player who goes in sees the start of the door animation, the other players in the room see it whole.
- So the door object goes on the SAME tile as the change point (the lower doorway tile). On the upper doorway tile the
  change point is hit first and the door of the entering player never plays.
- The change point needs its `rooms_change_points` row (`room_id`, `tile_index`, `next_room_id`) even when the map has a
  `change-points` layer cell. A stored change point without a map cell is only created on a walkable tile
  (`StorageChangePointsCreator.createStoredChangePoint()`): on a wall tile it is skipped, the door still opens from the
  row in front and the wall keeps the player out.

### Example: a door one tile wide (demo `door_3`)

The door of the `reldens-new-age-town` map (82 tiles wide) on tile `2078`: column 28, row 25.

- Doorway: column 28, rows 24 and 25. Nothing there in any `collisions` layer or any `over-player` layer, and the base
  layer has the OPEN doorway art: the last frame of `door-a-x3.png` is empty, so whatever the map has under the sprite
  shows when the door is open. The sprite is only the door leaf: closed (32x64), opening (22 px wide), more open
  (14 px wide) and gone.
- Door posts: columns 27 and 29, rows 24 and 25, in `merge-collisions`. They keep the walkable lane one tile wide.
- Steps: row 26, columns 27 to 29, walkable.
- Object: `door_3` above, on tile `2078`, `yFix` `6`, `positionFix.y` `-22`.
- Change point: the same tile `2078`, to the room of the house.
- Return point for the players coming out: x is the doorway column center (`28 * 32 + 16`), y is below the door. The
  importer saves `x = column * 32 + 16` and `y = row * 32 + 32` for `down` (`RoomsAssociationsCreator.saveReturnPoint()`).

Boxes of that door (y in pixels): body `806` to `838`, change point `808` to `824`, sprite `768` to `832`, all on x
`896` to `928`.

### Example: a door frame three tiles wide with the animated middle tile

The 3-wide frames of the demo town (`door_5` on tile `3242`, column 44, row 39) and the Tileset to Tilemap elements
`door-centered-001`, `door-centered-with-stairs-001` (3x5) and `door-centered-003` (3x3):

- The middle column, rows 1 and 2 of the element, is empty in EVERY layer: that 32x64 hole is where the door sprite plays.
- Every side cell is a collision, and the top row of the frame is in an `over-player` layer.
- So the walkable lane is still one tile wide and the door body and the change point sit in it, exactly like the one
  tile door. The 3-wide part is static frame art only, that is why the middle tile is always the animated one and a
  wider frame causes no problem.

### Making the door sheet

The sheet needs no drawing by hand and no video: it is the closed door with its rectangle re-shaped toward the hinges.

- Frame 1 is the closed door. In every next frame the hinge side stays on the same pixels, the leaf gets narrower and its
  free side gets shorter, its foot rises and its top falls, because the door goes inside.
- The last frame is empty, the open doorway of the map shows there.

### Rules for a door that works

1. The doorway the sprite covers is exactly the frame size: 1 tile wide and 2 tiles tall for the 32x64 doors. A drawn
   doorway bigger than the closed frame is always visible around the door.
2. The two doorway cells have no tile in any `collisions` or `over-player` layer: an `over-player` layer is drawn over the
   door (its depth is `(layerIndex + 1) * mapHeight * tileHeight`, the sprite depth is the bottom of its body).
   A published map with the house foot rows draws them over the door only when the door is behind that row.
3. The cells beside the doorway are collisions, so the lane is one tile wide: one 32 px body can't catch a player walking
   in a second lane.
4. The door object and the change point are on the lower doorway tile, with `"collisionResponse":false`.
5. The base layer under the door has the open doorway, because the last frame is empty.
6. The return point is one or more rows below the door and NEVER on a change point: the arrival moves the player only
   away from pushing bodies (`WorldWalkableNodesAroundProvider`), so a return point on the change point sends the player
   back at once.
7. `positionFix.y` follows the formula of "Aligning a sprite taller than the tile".

### What goes wrong

- The door opens with no room change: with `yFix` `6` the body reaches 6 px into the row in front, so a player walking
  along that row can open the door; or the door has no change point; or the stored change point is on a wall tile.
- The door covers the wrong tiles: a wrong `positionFix.y`, a frame wider than the tile (it spills into the posts), or an
  `over-player` tile on the doorway.
- The player walks through the closed door: always, by design, only the posts block. The player is drawn over the door
  while its body is below the door tile.
- A second hit less than `restartTime` after the first can be cut: every finished animation schedules its own reset.
- A wider walkable door needs two objects and two change points, or one object with `xFix` `16`, a 64 px wide sprite and
  two change points.

## Looping objects (a fire in a fireplace)

There is no fire in the demo; this template only uses keys the code reads:

- `class_type` `2`, no `runOnHit` (it is `false` by default).
- `client_params`: `{"frameStart":0,"frameEnd":5,"autoStart":true,"repeat":-1,"frameRate":8,"asset_key":"house_fire"}`.
  `autoStart` only plays with more than one frame, `repeat` is `0` by default on the server, and `frameRate` is read
  from the `client_params`.
- `private_params`: `{"collisionResponse":false}`, and `"collisionType":2` (STATIC) when the tile is a wall, or the wall
  pushes the default DYNAMIC body.
- The fireplace is map art without the fire; the fire sprite plays over its hearth, placed with `positionFix`.

## Animated map tiles (water, leaves, grass)

These need no object row: they are Tiled tile animations, the `tiles[].animation` list of a tileset of the map
(`tileid` and `duration` of every frame). `TileSetAnimation` (`lib/game/client/tileset-animation.js`) swaps every cell
with that tile in every layer that has it, on timers, and `SceneDynamic` clears the timers when the scene changes.

- Demo town: the river tile `127` plays `127`, `133`, `139`, `145` every 300 ms; the ground variations swap with their
  pairs every 650 ms, and frames of 900 to 1275 ms keep them out of step.
- A tile id used as an animation frame is also swapped where it is placed as a still tile in the same layer, so the frames
  of an animation are never used as still tiles.
- Every animated tile has its own timer and every step looks at the whole layer, so a big map keeps their number low.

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
   An object whose body is not active (a dead enemy waiting for its respawn) is hidden, not animated: after its own death
   if it has one, and never with `client/objects/animations/changeBodyVisibilityOnInactiveState` set to `0`.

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
  `AnimationEngine.createAnimation()`, and in `AnimationEngine.updateObjectAndSpritePositions()` on every body update
  (the sprite always goes to `animPos`, the object `x` and `y` stay the body ones):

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
