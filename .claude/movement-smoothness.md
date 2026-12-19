# Movement Smoothness

How a walking player goes from the physics steps of the server to the sprite drawn on the client, and the options of every part.

## Server: steps, speed and state patches

Every option is read by `WorldConfig.mapWorldConfigValues(room, config)`: the room `customData` value first, then the `server/rooms/world/*` config, then the default.

1. `timeStep` (0.04): seconds of every physics step, the player moves `movementSpeed * timeStep` pixels on each one.
2. `stepTimeCorrection` (true): `WorldTimer.scheduleNextStep()` schedules every step from the time the previous one was due, so the late timers of the operating system are recovered and the real speed is the configured `movementSpeed`. With more than one step of delay the lost time is dropped, the world never runs several steps in a row. Off, every step runs on a `setInterval` and each late call slows the world down.
3. `patchOnWorldStep` (true): the state patches are sent right after the steps (`RoomScene.createPatchCallbacks()`), one every `patchRate / timeStep` steps (rounded, one at least), so each patch carries the same distance. The Colyseus patch timer of the room is turned off (`patchRate` 0). Off, the Colyseus timer sends the patches with no relation with the steps, so a patch carries one or two of them.
4. `patchRate` (50): milliseconds between patches. With `0` the room sends no automatic patches, and with no value the Colyseus default (50) is used.
5. `stopOnWallSurface` (true): a player walking by keys toward a wall ends the step on its surface (`WallsStepLimiter`), so the position never goes back while the key is held: the wall contact begins once and, when the key is released, the player rests on the last whole pixel outside the wall and the contact ends. Off, the step enters the wall and the physics engine pushes the player out, over and over. It applies to the static walls and the world limits of the rooms without gravity; the paths (pointer movement, enemies), the bullets and the bodies pushed into a wall are always resolved by the physics engine.

The steps options 2 and 3 keep working while the world steps are paused: the patches are still sent.

## Client: sprites interpolation

With `client/general/engine/clientInterpolation` on, the received positions are stored and `SceneDynamic.interpolatePositions()` moves the sprites on every frame:

1. `client/general/engine/interpolationTime` (100): milliseconds a player or object sprite takes to reach every received position. The speed is constant and does not depend on the frame rate. It must be longer than the time between patches, if not the sprite arrives and waits for the next one; every extra millisecond is delay on the screen.
2. `client/general/engine/interpolationMaxDistance` (128): pixels from which the sprite is placed directly on the position (teleports, revives).
3. `client/general/engine/interpolationSpeed` (0.1): share of the pending distance covered on every frame. It is used only with `interpolationTime` 0 and for the bullets.

The walk animation stops when the sprite reaches the last position, not when the server reports the stop.
