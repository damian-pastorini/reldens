# Movement Smoothness

How a walking player goes from the pressed key to the sprite and the map drawn on the client, how the walk animations are played, the options of every part and what prevents the jitter.

## The full flow

With the default values:

1. The client sends the direction once when the key is pressed (`PlayerEngine.left()`, `right()`, `up()`, `down()`) and a stop when it is released. A window that loses the focus never gets the release (Phaser resets its keys without a key up), so the UI scene releases the held keys, the held arrow button and the dragged joystick and sends the stop (`ScenePreloader.releaseHeldControls()`); a touch the browser cancels instead of ending it stops the arrow buttons and the joystick like the touch end. The joystick follows only the finger that touched its thumb (`Joystick.touchId`), so another finger lifted from a skill or menu button never stops it, and a touch end anywhere else sends no stop. With the pointer it sends the target tile and the server walks the path. The client never moves the sprite by itself, unless `client/general/engine/experimentalClientPrediction` is on.
2. The server sets the speed and the direction of the player body (`PhysicalBody`), and the world moves it on every physics step: every 40 ms, 7.2 px at a speed of 180 px per second.
3. `PhysicalBody.updateBodyState()` copies the body to the state the clients receive: the position (`x`, `y`), the direction (`dir`) and if it is moving (`mov`).
4. The room sends the state patch right after the step, so every patch carries the same distance.
5. The client receives the position and only stores it as the next target of that sprite (`PlayerEngine.updatePlayer()`, `SceneDynamic.interpolatePlayersPosition`) with the time it arrived.
6. On every frame `GameEngine.step()` gives an even time to the frame, and `SceneDynamic.update()` moves every sprite toward its target: it arrives 100 ms after the patch, at a constant speed. A new target arrives before the previous one is reached, so the sprite never stops between patches: 25 positions per second become 3 px on each one of the 60 frames.
7. The same update plays the walk animation, sets the sprite depth and moves the name and the sprites attached to the player.
8. The camera follows the player sprite and the map is drawn from the camera position.

The other players, the NPCs and the enemies follow the steps 3 to 7 too. Since the camera follows the current player, any uneven step of its sprite is also an uneven step of the whole map, so a background that jitters usually has its cause in one of the steps before the camera.

## Server: steps, speed and state patches

Every option is read by `WorldConfig.mapWorldConfigValues(room, config)`: the room `customData` value first, then the `server/rooms/world/*` config, then the default.

1. `timeStep` (0.04): seconds of every physics step, the player moves `movementSpeed * timeStep` pixels on each one.
2. `stepTimeCorrection` (true): `WorldTimer.scheduleNextStep()` schedules every step from the time the previous one was due, so the late timers of the operating system are recovered and the real speed is the configured `movementSpeed`. With more than one step of delay the lost time is dropped, the world never runs several steps in a row. Off, every step runs on a `setInterval` and each late call slows the world down.
3. `patchOnWorldStep` (true): the state patches are sent right after the steps (`RoomScene.createPatchCallbacks()`), one every `patchRate / timeStep` steps (rounded, one at least), so each patch carries the same distance. The Colyseus patch timer of the room is turned off (`patchRate` 0). Off, the Colyseus timer sends the patches with no relation with the steps, so a patch carries one or two of them.
4. `patchRate` (50): milliseconds between patches. With `0` the room sends no automatic patches, and with no value the Colyseus default (50) is used.
5. `stopOnWallSurface` (true): a player walking by keys toward a wall ends the step on its surface (`WallsStepLimiter`), so the position never goes back while the key is held: the wall contact begins once and, when the key is released, the player rests on the last whole pixel outside the wall and the contact ends. Off, the step enters the wall and the physics engine pushes the player out, over and over. It applies to the static walls and the world limits of the rooms without gravity; the paths (pointer movement, enemies), the bullets and the bodies pushed into a wall are always resolved by the physics engine.
6. `worldPositionPrecision` (2): decimals of the state position of a body on the axis it is moving on. With `0` every step is rounded to a whole pixel (7 px, then 8), and the sprites change their speed on every patch. A stopped body, or one in contact with a wall, is always on a whole pixel. The default is `0` in the rooms with gravity.

With `patchOnWorldStep`, `stepTimeCorrection` and the fixed steps on, the time between two patches is always the same: `createPatchCallbacks()` sets it in `worldConfig.patchTime` (40 ms with the default values) and the client receives it with the room data.

The steps options 2 and 3 keep working while the world steps are paused: the patches are still sent.

## Client: sprites interpolation

With `client/general/engine/clientInterpolation` on, the received positions are stored and `SceneDynamic.interpolatePositions()` moves the sprites on every frame. Off, every sprite is placed directly on each received position, so it moves 25 times per second.

1. `client/general/engine/interpolationTime` (100): milliseconds a player or object sprite takes to reach every received position. The speed is constant and does not depend on the frame rate. It must be longer than the time between patches, if not the sprite arrives and waits for the next one; every extra millisecond is delay on the screen.
2. `client/general/engine/interpolationMaxDistance` (128): pixels from which the sprite is placed directly on the position (teleports, revives).
3. `client/general/engine/interpolationSpeed` (seeded 0.4, code default 0.1): share of the pending distance covered on every frame. It is used only with `interpolationTime` 0 and for the bullets.

On every frame `fetchInterpolationShare()` returns the part of the pending distance to cover: the frame time divided by the time left to arrive. A new target takes the arrival time of its patch plus the `interpolationTime`.

The patches are sent every `worldConfig.patchTime`, but they arrive some milliseconds before or after. `SteadyPatchesTime` replaces the received time (`SceneDynamic.lastPositionsTime`) with an even one on the next frame, so the sprites keep the same speed between patches. A late patch is not counted as two (`GameConst.STEADY_TIME.PATCHES_EARLY_SHARE`) and its delay is limited (`PATCHES_LATE_SHARE`). Without `patchTime` the received time is used.

## Client: walk animations

Every player skin has one animation per direction, `{avatarKey}_left`, `_right`, `_up` and `_down`, created by `ScenePreloader.createPlayerAnimations()` and repeated while it plays. The sprite size and the frames of each direction are described in `.claude/player-animations-configuration.md`, and the objects animations in `.claude/object-animations-engine.md`.

`PlayerEngine.processPlayerPositionAnimationUpdate()` runs on every frame while the sprite has a pending position:

1. `playPlayerAnimation()` plays the animation of the direction. Phaser ignores the call when that animation is already playing, so it is never restarted in the middle of a walk.
   1.1. With `client/players/animations/basedOnPress` on (seeded) the direction is the `dir` of the state, set by the server from the pressed key or the path, and nothing is played when the sprite is already on its position.
   1.2. With it off the direction is the side the sprite has to move to, and on a diagonal the vertical one is played last.
2. `stopPlayerAnimation()` stops it on its current frame when the server says the player is not moving and the sprite has reached its last position. Both are required: the sprite is about 100 ms behind the server, and stopping the animation with the server stop leaves the player sliding without moving the legs.
3. `updateSpritePosition()` moves the sprite, and `updatePlayerState()` sets its depth, emits `reldens.runPlayerAnimation` (the life bars and the chat messages follow the player with it) and moves the name and the attached sprites.

The options:

1. `client/general/animations/frameRate` (10): animation frames per second, one every 100 ms. It does not depend on the screen frame rate or on the movement speed, so a faster player needs a higher value or it seems to slide.
2. `client/players/animations/diagonalHorizontal` (seeded on): on a diagonal walk the server keeps the left or right direction. Off, it keeps up or down.

A dead or disabled player is not moved or animated, and its pending position is dropped.

The NPCs and the enemies go through `ObjectAnimationFactory.updateObjectsAnimations()`, with the same rule: the animation of the direction is played while the sprite is moving or has not arrived, then it stops, or the `autoStart` animation of the object starts again. The bullets only use `interpolationSpeed` and whole pixels.

## Client: camera and map

The map moves with the main camera, which follows the player sprite and covers a share of the pending distance on every frame (`client/general/engine/cameraInterpolationX` and `cameraInterpolationY`, 0.02), so it speeds up after the player starts and keeps moving for a moment after the player stops. Phaser scales that share by the frame time:

1. `client/gameEngine/fps/smoothStep` (false, `GameConst.ENGINE.SMOOTH_STEP`): with false the engine uses the real time of every frame, so the camera keeps an even speed when some frames are late. With true Phaser uses the average of the last frames: the camera moves about the same distance on a 16 ms frame and on a 33 ms one, and the whole map jitters on any device that can not draw every frame in time.
2. With `smoothStep` off, `GameEngine.step()` gives every frame an even time (`SteadyTime`, kept in `GameEngine.frameTime`): the browser time of a frame is some tenths of a millisecond off, or more on a busy device, and the camera turned it into uneven steps of the map. The skipped frames still count as real time, and the period is learned again when the screen rate changes. The sprites interpolation uses the same time.
3. `client/general/engine/cameraRoundPixels` (false): with false the map and the sprites are drawn on the exact camera position. With true they are drawn on whole pixels: the camera speed is almost never a whole number of pixels per frame, so the map moves 2 px, then 3, and the player 1 px, then 0, and the whole game jitters.

## What causes a jitter and what prevents it

1. The position is rounded to whole pixels, so the speed changes on every patch: `worldPositionPrecision` 2.
2. Some patches carry one step and others two: `patchOnWorldStep`.
3. The late timers of the server make the steps uneven: `stepTimeCorrection`.
4. The patches arrive before or after their time: `SteadyPatchesTime` with `worldConfig.patchTime`.
5. The sprite covers a share of the distance per frame, fast first and slow later: `interpolationTime` over 0.
6. The sprite arrives and waits for the next patch: `interpolationTime` longer than the time between patches.
7. The time of the frames is uneven: `smoothStep` off and `SteadyTime`.
8. The map is drawn on whole pixels: `cameraRoundPixels` off.
9. The player enters a wall and is pushed back: `stopOnWallSurface`.
10. The player slides with the legs stopped: the animation stops when the sprite arrives.

## How to check a change

1. Record the camera scroll and the player sprite position on every `postrender` event of the game engine while a key is held, in every direction, from the start of the walk until the camera stops.
2. Compare each step with the previous one, not only the average speed or the time of the frames. An even walk changes some hundredths of a pixel from one step to the next.
3. Steps like 2, 3, 2, 3 are a jitter, they are not the normal rounding of a speed of 2.5.
4. With `cameraRoundPixels` on the camera scroll stays even and only the drawing is rounded, so the scroll is not enough: round it, or compare the drawn pixels.
5. Use a visible browser window with nothing else loading the computer: a test run next to the game makes frames late.
