# Game Content Setup Guide

How to add rooms, monsters, attacks, teleports and players stats to a game, with a SQL script or with the generators
and importers, and what each way does NOT do for you. The details of a single piece live in its own document, linked
from every section.

## Order Of The Work

Every step needs the previous ones:

1. Map files: the JSON and its tileset image, in the theme and in `dist`
2. Spawn layer inside the map JSON, for the rooms with monsters
3. `rooms` row and its default return point
4. Skills: `skills_skill`, `skills_skill_attack` and, for the physical ones, `skills_skill_physical_data`
5. Objects: monsters and NPCs, with their assets, animations, stats, respawn and rewards
6. `objects_skills`, the attacks of every monster
7. `skills_class_path_level_skills`, the attacks of the players, and the image of every attack button
8. Restart the server, and rebuild the client when theme files changed
   (see `.claude/server-client-build-and-assets.md`)

With the importers run the objects one before the skills one, since `objectsRelations` looks for objects that exist
already, and start the server only after both.

A SQL script or an importer can create:

- The room: SQL, or the maps import
- The default return point: SQL, the maps import only reads the `return-point-for-` properties of the map
- The monster with its assets, animations, stats, respawn and experience: SQL, or the objects import
- The attack of a monster: SQL, or the skills import with `objectsRelations`
- The attack of a class: SQL, or the skills import with `classPathLevelRelations`
- The level 1 stats of the players: only SQL or the admin panel, in `stats.base_value`

None of them creates these, they are files:

- The map JSON and its tileset image: `reldens-generate maps` or the maps wizard, the maps import only copies them
- The spawn layer (`respawn-area`): add it to the map JSON
- The image of an attack button: `assets/custom/actions/controls/<skill key>.png`

## Game SQL Scripts

- The installer runs only the three `reldens` package scripts (`reldens-install`, `reldens-basic-config` and
  `reldens-sample-data`). The scripts of the game project are never run by it: run them by hand after the
  installation, in order.
- Keep one script per game version (`update-<version>.sql`), never change a script that already ran somewhere.
- Read the ids by their key (`SELECT id FROM objects_types WHERE key = 'enemy'`), never write them: the ids of the
  rooms, objects, skills and levels change between installations.
- Make it possible to run it twice: skip a row when its natural key already exists (`rooms.name`,
  `objects.object_class_key`, `skills_skill.key`).
- Try it twice on a copy of the database before the real one, and compare the rows count of both runs.

## Maps From The Command Line

```bash
# inside generate-data, the output goes to generate-data/generated
npx reldens-generate maps map-generator-config.json MultipleWithAssociationsByLoaderGenerator
# in the project root
npx reldens-import maps <theme name> generate-data/import-maps.json
```

- The loader depends on the config: `mapsInformation` (list of `mapName` and `mapTitle`) needs
  `MultipleWithAssociationsByLoaderGenerator`, `mapNames` needs `MultipleByLoaderGenerator`.
- A config without `associationsProperties` logs the critical `Missing associated maps config for associated maps.`
  for every map. It only means that no inner map was generated, the main map is complete.
- The maps importer file:

```json
{
  "maps": {"Forest - Level 1": "forest-level-1"},
  "relativeGeneratedDataPath": "generate-data/generated",
  "automaticallyExtrudeMaps": 1,
  "verifyTilesetImage": 1,
  "importAssociationsForChangePoints": 0,
  "importAssociationsRecursively": 0,
  "roomData": {"allRooms": {"customData": {"enabled": true}}}
}
```

- `maps` is `{"<room title>": "<map file name without extension>"}`, the file name is also the room name.
- The rooms are created disabled (`customData` `{"enabled":false}`) unless `roomData` enables them
  (see `.claude/tileset-to-map-generator-technical.md`).
- The import stops when a room with that name already exists, nothing after it is imported.
- `automaticallyExtrudeMaps` changes the generated files in place: the original image is copied to
  `generated/original-map-images/` and the extruded one replaces it. Deleting the rooms and importing the same files
  again extrudes the extruded image AND overwrites the original copy: generate the maps again first.
- **The layers are not merged.** The merge (`PublishedMapMerger`, `server/rooms/maps/autoMergeLayersByKeys`) runs only
  when `generated/<map>-room-map-elements.json` exists, and only the admin panel maps wizard writes that file. A map
  generated from the command line keeps one group of layers per element, hundreds of them in a big forest, all sent to
  the browser. Use the wizard for the maps with many elements.
- The `reldens-import` commands connect to the database but do not load the `config` table, so the
  `server/rooms/maps/*` rows are ignored there and the code defaults are used.
- `reldens-import` always ends with `Done.`, failed imports included. Read the log above it.

## Rooms And Arrival Points

- `rooms`: `name` (used by every destination), `title`, `map_filename` (`<map>.json`) and `scene_images` (the tileset
  images, separated by commas). Without `customData` the room is enabled.
- A player who arrives without a position (a teleport, a relocation, the first scene) appears in the default return
  point of the room: the `rooms_return_points` row with `is_default` `1` and `from_room_id` `NULL`. Without a default
  one the first return point of the room is used, usually the door of another room, and without any return point the
  players initial position, which can be inside a wall of the new map.
- `x` and `y` are pixels, the center of a tile is `column * tile width + tile width / 2`. Choose a tile without
  collisions in any layer.

```sql
INSERT INTO `rooms_return_points` (`room_id`, `direction`, `x`, `y`, `is_default`, `from_room_id`)
SELECT `id`, 'down', 400, 345, 1, NULL FROM `rooms` WHERE `name` = 'forest-level-1';
```

## Monsters

`.claude/enemy-respawn-flow.md` has every record with its SQL, the spawn layer rules and the server and client flow.

With the objects importer (`npx reldens-import objects <theme name> generate-data/objects.json`, or Objects Import in
the admin panel, which shows a sample):

```json
{
  "attributesPerLevelFile": "generated/attributes-per-level-enemies.json",
  "experiencePerLevelFile": "monsters-experience-per-level.json",
  "defaults": {
    "classType": "multiple",
    "enabled": 1,
    "privateParams": {"shouldRespawn": true, "childObjectType": "enemy", "isAggressive": true, "interactionRadio": 120},
    "clientParams": {},
    "respawn": {"respawnTime": 2000, "instancesLimit": 4}
  },
  "objects": [
    {
      "clientKey": "spider",
      "title": "Spider",
      "level": 2,
      "layer": "ground-respawn-area-monsters",
      "roomsNames": ["forest-level-2"],
      "attributesKey": "monster",
      "attributesSubTypeKey": "monster",
      "experienceKey": "monster",
      "assets": [
        {"assetKey": "spider", "assetFile": "spider.png", "extraParams": {"frameWidth": 42, "frameHeight": 30}}
      ],
      "animations": {
        "down": {"start": 0, "end": 4},
        "left": {"start": 5, "end": 9},
        "right": {"start": 10, "end": 14},
        "up": {"start": 15, "end": 19}
      }
    }
  ]
}
```

- `defaults` is merged into every object. Both files are read from `generate-data/`.
- **An object without rooms is skipped without any log**: `roomsNames` (or `roomsId`) is empty or names a room that
  does not exist yet. Import the rooms first.
- The stats come from `attributesPerLevelFile`, `statsByVariation` -> `attributesKey` -> level ->
  `attributesSubTypeKey`. Without the `statsByVariation` key, or with any key not found, no stats are created (only a
  debug log) and the monster uses the `server/enemies/initialStats/*` config. `stats` in the object sets them by hand.
- The experience comes from `experiencePerLevelFile`, level -> `experienceKey` -> `exp`.
- `classType` and `childObjectType` accept the `objects_types` key instead of the id.
- `object_class_key` is always `<room name>_<clientKey>`, the key the skills importer needs to find the object.
- It never updates an object. `object_class_key` is unique, so the ones already created only log the warning
  `Create object for room error.` and keep their old data.
- It does not create the attacks nor the spawn layer.

## Attacks

- `skills_skill`: the skill, with its `key`, `type` (2 attack, 3 effect, 4 physical attack, 5 physical effect),
  `skillDelay`, `range` and critical values
- `skills_skill_attack`: the damage, required by the types 2 and 4
- `skills_skill_physical_data`: `magnitude` (speed), `objectWidth` and `objectHeight`, required by the types 4 and 5
- `objects_skills`: the attacks of a monster
- `skills_class_path_level_skills`: the attacks of a class, from a level

Without the physical data a physical skill logs `Missing magnitude property.` and never runs. The position properties
are `rangePropertyX` `state/x` and `rangePropertyY` `state/y`.

The pictures of the attacks (the hit, the bullet, the cast, the death) are in
`.claude/skills-items-and-drops-animations.md`. The attack and idle animations of the characters are in
`.claude/player-animations-configuration.md` and `.claude/object-animations-engine.md`.

### Attack and defense properties

`attackProperties`, `defenseProperties`, `aimProperties` and `dodgeProperties` are lists of stats separated by commas
(`stats/atk,stats/speed`), read from the attacker (attack and aim) and from the target (defense and dodge) on every
hit (`@reldens/skills` `lib/types/attack.js`). The sample skills also use `speed`, `aim` and `dodge`, so they need
those stats on both sides.

- An aim or dodge stat missing on its side cancels the attack: no damage, no error, only a debug log.
- An attack or defense stat missing on its side makes the whole list count as 0, so the damage is wrong.
- For "no aim and no dodge" use `NULL`, NEVER an empty string: `''` becomes a list with one stat without name, which is
  never found, and the attack never hits.

### Damage

`diff` is the attack total minus the defense total, `hitDamage` the base:

- `diff > 0`: adds `ceil(hitDamage * p / 100)`, `p` is `diff * 100 / defense`, 99 at most
- `diff < 0`: removes `floor(hitDamage * p / 100)`, `p` is `-diff * 100 / attack`, 99 at most
- the critical is added to the result, and `applyDirectDamage` skips the proportion and uses `hitDamage`

Two sides with similar stats hit for about `hitDamage`, and twice the stats of the other side almost doubles it. The
players and the monsters of the same level need stats of the same size, see "Players Stats".

### Skills importer

`npx reldens-import skills <theme name> generate-data/skills.json`, or Skills Import in the admin panel.

- `objectsRelations`: `{"<object_class_key>": "player"}`, the attack of those monsters. The objects must exist, a
  missing one only logs `Object not found by key`. A skill without it is never given to any monster.
- `classPathLevelRelations`: `{"<class key>": N}` or `{"all": N}`. **N is the position in the levels list of the
  class, starting at 0, not the level number**: with levels starting at 1, `0` is the level 1 and `1` is the level 2.
- `typeData.properties` fills `skills_skill_attack` only when `typeData.key` is `attack`. A physical attack needs its
  own complete `attack` object inside `properties` (the `attack` defaults are not merged into it), without it no attack
  row is created and the skill has no damage data.
- `options`: existent skills are skipped unless `update` or `override` is on, `removeAll` deletes every skill first.

## Players Attacks

- `skills_class_path_level_skills.level_id` is the `skills_levels.id`, NOT the level number. Every class has its own
  levels set, so the level 1 of two classes has two different ids:

```sql
INSERT INTO `skills_class_path_level_skills` (`class_path_id`, `level_id`, `skill_id`)
SELECT `skills_class_path`.`id`, `skills_levels`.`id`, `skills_skill`.`id`
FROM `skills_class_path`
INNER JOIN `skills_levels` ON `skills_levels`.`level_set_id` = `skills_class_path`.`levels_set_id`
INNER JOIN `skills_skill` ON `skills_skill`.`key` = 'punch'
WHERE `skills_levels`.`key` = 1;
```

- Every attack of the player has a button with the image `/assets/custom/actions/controls/<skill key>.png` from the
  theme assets. Without the file the button is a broken image.
- `client/ui/controls/defaultActionKey` is empty in the basic config. With a skill key, that skill gets its own action
  button and is not repeated in the skills box.
- `client/ui/controls/tabTarget` (on by default) lets Tab select the closest target, or the closest of the others when
  there is one selected already. A click on a monster standing on the player can select the player instead, Tab never
  does.

## Players Stats

- A new player gets every row of `stats` with its `base_value` (`UsersManager.generatePlayerStats()`), the same for
  every class.
- The `skills_levels_modifiers` of the level 1 are never applied: the modifiers run only on a level up
  (`LevelsSet.levelUp()`), so the generated attributes of the level 1 have to be copied to `stats.base_value`.
- Changing `stats.base_value` does not change the players already created, their values are in `players_stats`.

## Teleports

A teleport NPC is one `objects` row and its `objects_assets` row, see "Teleport NPC" in `.claude/gameplay-features.md`.
A change point in the map (a door) is the other way to move between rooms, see
`.claude/town-with-inner-houses-admin-example.md`.

## When Something Does Not Work

- No monster in the room and nothing in the log: the map has no `respawn-area` layer, or `respawn.layer` does not have
  its name
- No monster in the room and the warning `Layer "<name>" objects not found.`: `objects.layer_name` does not have the
  layer name; with `missing property "shouldRespawn"`: it is not in the `private_params`
- `Cannot read properties of undefined (reading 'attackShort')`: there are no rows in `skills_skill`
- `Maximum call stack size exceeded` in the respawn: the spawn layer has no free tile left for an instance
- The monster slides without walking: the `animationKey` is not `<layer_name>_<objects.id>_<direction>`
- The attack runs and never hits: an aim or dodge stat is missing on one side, or `''` was saved instead of `NULL`
- Every hit is too strong or too weak: the players and the monsters stats have different sizes, or an attack or defense
  stat is missing on one side
- The objects import ends and creates nothing: `roomsNames` is empty or the room does not exist
- The player arrives inside a wall: the room has no default return point
- The class gets the attack one level late: `classPathLevelRelations` starts at 0
- The room is slow with a generated map: the map layers were never merged
