## Project Overview

Reldens is an MMORPG Platform (v4.0.0-rc.1) built on Node.js for developers to create multiplayer games.

- **Server**: Colyseus 0.18 (authoritative game server, WebSockets via `@colyseus/ws-transport`)
- **Client**: Phaser 4 (game engine), Parcel 2 (bundler)
- **Database**: `@reldens/storage` with Knex as the default driver (bundled), plus the optional Kysely, Drizzle, ObjectionJS, MikroORM and Prisma drivers when their packages are installed in the project
- **Node Version**: >= 24.12.0

## @reldens Packages

### `@reldens/utils`

Provides the core utilities used throughout the entire codebase on both client and server:

- **`sc` (Shortcuts)**: imported as `sc` from `@reldens/utils`. Used everywhere for safe operations: `sc.get(obj, 'key', default)`, `sc.hasOwn(obj, 'key')`, `sc.isArray(v)`, `sc.deepMergeProperties(target, source)`.
- **`EventsManagerSingleton`**: global event bus shared across all modules. Plugins and features hook into lifecycle events via `events.on('reldens.eventName', callback)`. Events fire with `events.emit()` (async) or `events.emitSync()` (sync).
- **`Logger`**: structured logging with levels (critical, error, warning, notice, info, debug). Configured via `RELDENS_LOG_LEVEL`.
- **`ErrorManager`**: standardized error throwing used in server-side validation.

### `@reldens/server-utils`

Server-only utilities:

- **`FileHandler`**: the file I/O helper used by the server code: path resolution, read and write, existence checks and validation.
- **`AppServerFactory`**: creates the Express app and HTTP/HTTPS server. Used in `ServerManager` to set up the web server before Colyseus attaches to it.
- **Express 5** (server-utils 0.68.0): the framework instance is exposed as `appServerFactory.applicationFramework` and `adminManager.applicationFramework` (`Router()`, and `static()`, which sets `dotfiles: 'ignore'` by itself through the server-utils `createStaticMiddleware()` when the options do not set it); `req.body` is undefined when nothing was parsed, so it is read with `sc.get(req.body, ...)`; a catch-all route is `'/{*name}'` (a bare `*` throws at registration); the query keys like `filters[key]` arrive flat (`simple` query parser); rejected async handlers reach the error middleware registered by `appServerFactory.enableErrorResponse(app)`.

### `@reldens/storage`

Abstracts the database behind one driver interface. Knex (MySQL/MariaDB through mysql2) is the default driver and the only one bundled with the package; Kysely, Drizzle, ObjectionJS, MikroORM and Prisma are optional and can be used only when their npm packages are installed in the project. The key interface is `BaseDriver`, returned by `dataServer.getEntity('entityName')`:

```javascript
/** @type {import('@reldens/storage').BaseDriver} */
let repo = this.dataServer.getEntity('stats');
await repo.create({key: 'hp', label: 'Health Points'});
await repo.loadAll();
await repo.loadOneBy('key', 'hp');
await repo.loadBy('scope', 'server');
await repo.updateById(1, {label: 'HP'});
```

Entity names map to database tables. All 79 entities are listed in `.claude/entities-reference.md`.

### `@reldens/cms`

Provides the admin panel UI. Wired into Reldens via `lib/admin/server/plugin.js`, which registers routes, entity editors, and wizard subscribers on the Express app. The panel is accessible at `/reldens-admin`. See `.claude/admin-panel-guide.md` for its sections and usage.

### `@reldens/items-system`

Manages items, equipment slots, and consumables. Integrated via `lib/inventory/server/plugin.js` and `lib/inventory/client/plugin.js`. The server-side plugin loads player inventories on scene join and handles item use/equip messages.

### `@reldens/modifiers`

Applies stat modifiers to players and NPCs. Used in `lib/actions/server/storage/modifiers-generator.js` and `lib/inventory/server/items-factory.js` to calculate changes to HP, attack, defense, and other stats during combat or skill activation.

### `@reldens/skills`

Manages class paths, skill trees, and skill casting. Integrated in `lib/actions/server/plugin.js` - when a player joins a scene, their skills are loaded via `lib/actions/server/models-manager.js` (which uses `lib/actions/server/skills-class-path-loader.js`) and attached to the player object. Skills fire events before and after casting that other modules can hook into.

## Architecture

### Module Structure

Each feature lives under `lib/{feature}/` and contains:

- `client/` - Phaser UI, client-side logic
- `server/` - Colyseus room logic, database access
- `constants.js` - shared constants between client and server
- `schemas/` - Colyseus state schemas (where applicable)

The 24 modules: Game, Rooms, World, Config, Features, Actions, Inventory, Respawn, Rewards, Scores, Teams, Users, Chat, Audio, Prediction, Admin, Firebase, Ads, Import, Objects, Snippets, Bundlers, Quests, Sync.

See `.claude/feature-modules.md` for details on each module.

### Entry Points

- `server.js` - exports `ServerManager` from `lib/game/server/manager.js`
- `client.js` - exports `GameManager` from `lib/game/client/game-manager.js`
- `theme/default/index.js` - bundled client entry: instantiates `GameManager`, registers custom plugins, starts on `DOMContentLoaded`

## Server Startup Flow

1. `theme/index.js.dist` (copied into the project as `index.js`) instantiates `ServerManager` with a config object, passing `theme/plugins/server-plugin.js` as `customPlugin`.
2. `ServerManager` constructor loads `.env` via the Node.js `process.loadEnvFile` (when the file exists), creates `ThemeManager` and `AppServerFactory`, sets up the `Installer`.
3. `createServers()` creates the Express/HTTP app server. If not yet installed, it launches the web installer and halts.
4. Once installed, `start()` runs in sequence:
   - `setupCustomServerPlugin()` - instantiates the `customPlugin` passed in the config and calls its `setup()`
   - `initializeStorage()` - connects to database, generates entities via the configured driver
   - `initializeConfigManager()` - loads all config from the `config` table into `ConfigManager`
   - `enableServeStaticsAndHomePage()` and `enableRoutesRateLimit()` - Express statics, home page and route limiters
   - `themeManager.validateOrCreateTheme()` - copies assets to the dist folder
   - `startGameServerInstance()` - loads maps, creates Colyseus `GameServer`, initializes all managers
5. Manager initialization order: `Mailer` -> `FeaturesManager` -> `UsersManager` -> `RoomsManager` -> `LoginManager` -> `ServerHealthMonitor` -> `defineServerRooms()`
6. `FeaturesManager.loadFeatures()` queries the `features` table for `is_enabled=1`, instantiates each feature package, and calls `setup()` on it. After all features load, fires `reldens.serverConfigFeaturesReady`; a listener that sets the event `continueProcess` to false stops the server start (the ads required SDK check does it when an SDK is not reachable).
7. `RoomsManager` registers the login room and all scene rooms on the Colyseus game server.
8. When `RELDENS_CREATE_CONFIG_FILE` is unset or `1`, the theme `config.js` is written and `ThemeManager.createClientBundle()` runs Parcel to build the client bundle if `RELDENS_ALLOW_RUN_BUNDLER=1`.
9. After `reldens.serverBeforeListen` (the last point where plugins and the admin add their routes) `appServerFactory.enableErrorResponse(this.app)` registers the final Express error middleware (`manager.js`), routes added later skip it.
10. `gameServer.listen(port)` opens the WebSocket server and fires `reldens.serverReady`.

## Client Startup Flow

1. `theme/default/index.js` instantiates `GameManager`, registers any custom client plugin, and calls `clientStart()` on `DOMContentLoaded`.
2. `clientStart()` renders the login/register UI in the DOM.
3. On form submit, `startGame(formData)` -> `joinGame()` connects to the `ROOM_GAME` login room via WebSocket.
4. The server `RoomLogin.onAuth()` validates credentials and loads the user with its players from the database, then `RoomGame.onJoin()` (`lib/rooms/server/game.js`) sends back a `START_GAME` message containing the game config, features list, and player data.
5. The client receives `START_GAME`, merges the game config into `ConfigManager`, loads client-side features via `FeaturesManager.loadFeatures()`, and calls `initEngine()`.
6. `initEngine()` creates the `GameEngine` (Phaser instance), joins any feature-specific rooms (chat, teams, etc.), then joins the player's scene room.
7. A `RoomEvents` instance is created for the scene and `activateRoom()` begins listening to Colyseus state changes, setting up physics body callbacks and player rendering.

## Scene Room Flow

Each scene room extends `RoomScene extends RoomLogin` (`lib/rooms/server/scene.js`):

- `onCreate` - initializes physics world (`lib/world/server/p2world.js`), collision handlers (`lib/world/server/collisions-manager.js`), loads objects via `lib/objects/server/manager.js`
- `onAuth` - validates the joining player (inherited from `RoomLogin`)
- `onJoin` - creates the server-side player object, loads stats/skills/inventory, adds body to physics world
- `handleReceivedMessage` - routes incoming messages to registered action handlers (bound to `onMessage('*')` in `RoomLogin.onCreate`)
- `onLeave` - removes player body from world, persists state
- `onDispose` - cleans up the physics world and all object instances

## Multiple Servers Flow

A game can run on several servers sharing one database. Servers with their own database are not fully supported yet:
only the usernames, emails and player names check between them is implemented, every other flow (players moving
between servers, clans, private messages, deleted rooms) expects the shared database. A room belongs to the server of
its `server_url`, and the other servers are the distinct addresses of those values (`client/rooms/servers`). Every
server needs the same `RELDENS_SIGNED_TOKENS_SECRET` and its own reachable `RELDENS_PUBLIC_URL`, since the servers
talk through signed one-use requests:

- A login disconnects the user on the other servers; a scene join to another server is sent as a server change, so the
  old server closes the user rooms with the close code 4100 the moving client ignores
  (`server/players/disconnectUsersOnServerChange` set to `0` keeps the user on the login server instead).
- Teams, clans, private chat messages and deleted rooms are synced through their own signed routes; usernames, emails
  and player names are checked on the servers with their own database (`server/rooms/databases`).
- The status reports feed the rooms availability and the admin counts, which count a user present on several servers
  once.

See `.claude/multi-server/overview.md` and the documents it links.

## Admin Flow

The admin panel is mounted by `lib/admin/server/plugin.js` during server startup. It uses `@reldens/cms` to expose entity editors over HTTP at `/reldens-admin`.

Entity changes go through the same `dataServer.getEntity()` pattern. Hot plug is enabled by default (`RELDENS_HOT_PLUG` unset or `1`), but the feature is NOT fully implemented: most changes have to be applied manually, and in some cases a server reboot is required.

See `.claude/admin-panel-guide.md` for which entities are managed through admin vs SQL.

## Installation

On first launch (no lock file), the server starts the web installer at `http://localhost:8080`. The wizard:

1. Collects database connection settings
2. Runs migrations and seeds sample data
3. Generates storage entities for the selected driver
4. Writes `.env` and creates the installation lock file

```bash
node .
# Navigate to http://localhost:8080 to run the installer
```

The storage driver selector lists every driver with Knex selected by default. Knex is bundled with `@reldens/storage`; the optional drivers (Kysely, Drizzle, ObjectionJS, MikroORM, Prisma) are marked "(will be installed)" when their packages do not resolve from the project `node_modules`, and the installer installs the selected one when "Allow installer to run npm install for missing packages" is checked.

See `.claude/installer-guide.md` for the storage drivers packages and manual setup options.

**Sample data sync:** `migrations/reldens-test-sample-data-v4.0.0.sql` of `@reldens/test-suite` (unit and self-hosted tests) is a copy of `migrations/production/reldens-sample-data-v4.0.0.sql` (installer and e2e `--db-reset`) plus the test-only rows (ids 100+ and 1001+). Every sample data change, including the rows seeded by a new `migrations/development/*-sql-update.sql`, must be applied to BOTH files in the same change (see the `@reldens/test-suite` `.claude/e2e-testing-guide.md`, "Sample data files sync").

## Configuration

1. **Database** (`config` table): path-based keys (e.g. `server/players/guestsUser/emailDomain`) scoped by `scope` field (`server` or `client`)
2. **Environment** (`.env`): `RELDENS_*` prefix for all settings, loaded via the Node.js `process.loadEnvFile` at startup
3. **Custom Classes**: passed via `customClasses` in the `ServerManager` config object to override default implementations

Key variables: `RELDENS_STORAGE_DRIVER`, `RELDENS_DB_*`, `RELDENS_HOT_PLUG`, `RELDENS_LOG_LEVEL`.

See `.claude/environment-variables.md` for the full list.

## Theme & Client Bundling

`ThemeManager` (`lib/game/server/theme-manager.js`) resolves all paths between the project root, `theme/`, and `dist/`, and drives Parcel bundling.

- `theme/default/` - default HTML, CSS, sprites, audio
- `theme/plugins/` - custom server and client plugins
- `theme/admin/` - admin panel CSS and template overrides

`themeManager.createClientBundle()` runs the bundling and checks `RELDENS_ALLOW_RUN_BUNDLER`; `buildClient()` and `buildCss()` are its internals.

## Essential Commands

Every test (unit, integration, e2e), the test sample data and the load test bot live in the `@reldens/test-suite` devDependency (`node_modules/@reldens/test-suite`, the `npm-packages/reldens-test-suite` folder); the `tests/...` paths in the `.claude` documents are paths of that package. The checkout only keeps its own `tests/config.json` (`npx reldens-test-suite createTestsConfig` creates it from the suite `tests/config.json.dist`), the tests run from the checkout folder and load `lib/`, `migrations/production/`, `theme/` and the project packages from it.

**ALL TESTS (UNIT, INTEGRATION, E2E) MUST ALWAYS RUN IN THEIR OWN SELF-HOSTED ENVIRONMENT.** Never run `npm test` in a checkout: it targets an external server on the `tests/config.json` port that nothing starts, so every admin integration test fails with an empty `Error:` (connection refused). Every checkout uses its own `tests/config.json` test database and ports. The only exception is the unit-only mode (`npm run test:unit`): the unit tests need neither the database nor a server, so it skips the database reset, the server boot and every test class marked `isIntegration`, and it can run while another run uses the test database.

```bash
# Unit and integration tests, self-hosted: resets the tests/config.json database and boots its own server from the
# serverPath app on the tests/config.json port + 100 (RELDENS_TESTS_CONFIRMED=1 skips the confirmation)
npm run test:default
# Unit tests only: no database reset, no server, the integration tests (isIntegration) are skipped
npm run test:unit
# E2E tests, self-hosted: the Playwright globalSetup boots its own server (see the @reldens/test-suite
# .claude/e2e-testing-guide.md)
npm run test:e2e -- --db-reset=<tests/config.json dbName>
# Build styles and client
npm exec -- reldens buildSkeleton
# Full rebuild from scratch
npm exec -- reldens fullRebuild
# Regenerate DB entities
npm exec -- reldens generateEntities [--override]
# Create admin user
npm exec -- reldens createAdmin --user=u --pass=p --email=e
# Reset password
npm exec -- reldens resetPassword --user=u --pass=p
```

### Refresh Entities After Database Changes

Required when tables were created or modified in the database. Run from the project root:

```bash
# Regenerate the reldens entities (output: generated-entities/)
npm exec -- reldens generateEntities --override
```

The command reads the `.env` credentials and regenerates `generated-entities/` for the driver set in `RELDENS_STORAGE_DRIVER` (Knex by default). Only the models of the active driver are refreshed, the entities, config and translations files are shared by every driver.

With the optional Prisma driver, refresh the Prisma client first (`npx prisma db pull` then `npx prisma generate`, both reading the URL from `prisma.config.js`) and run the same command afterwards.

If the generated entities are stale, `dataServer.getEntity()` returns undefined for the missing entities at runtime, which crashes server flows that use them (e.g. a TypeError on every scene join).

See `.claude/commands-reference.md` for the full command reference.

## Reference Documentation

- `.claude/commands-reference.md` - All CLI commands
- `.claude/server-client-build-and-assets.md` - Theme vs dist copies, what the server and the browser read, client build and asset sync
- `@reldens/test-suite` `.claude/e2e-testing-guide.md` - E2E suite: commands, running the whole suite, isolated instances, adding specs to a parallel group, its own database, app bundle and browser requirements (the test game is `serverPath`, a project made only for the tests: the suite writes in it and cannot run from the folder of a game, it reads `lib/`, `migrations/production/` and `theme/` from the checkout)
- `.claude/environment-variables.md` - All `RELDENS_*` variables
- `.claude/feature-modules.md` - All feature modules
- `.claude/gameplay-features.md` - Auto recovery, teleport NPC, points per kill, item growth, death teleport, scores reset per period and ad skins
- `.claude/game-content-setup-guide.md` - Adding rooms, monsters, attacks, teleports and players stats with SQL or the importers, what each one does not create
- `.claude/enemy-respawn-flow.md` - Respawning objects: every database record, the map spawn layer, server and client flow
- `.claude/storage-architecture.md` - Entity management deep dive
- `.claude/entities-reference.md` - All 79 entity types
- `.claude/entities-generation-guide.md` - Generated entities output and the Prisma steps
- `.claude/admin-panel-guide.md` - Admin panel sections and entity overrides
- `.claude/installer-guide.md` - Web-based installation wizard
- `.claude/ip-lists-and-login-blocks.md` - Address allow and deny lists, the stored login blocks and the login limiters
- `.claude/server-health-monitor.md` - Server usage limits, rooms availability between servers, every overload case, admin usage block
- `.claude/multi-server/overview.md` - Multiple servers: how the servers find each other, the required settings, the routes between servers and the links to the signed requests, login and server change, names check, teams and clans sync, chat and rooms sync, counts and periods docs
- `.claude/movement-smoothness.md` - Players movement from the pressed key to the drawn map: steps time, state patches, walls contact, client interpolation, walk animations, camera, their options and what prevents the jitter
- `.claude/player-animations-configuration.md` - Players sprites: size, walk frames, class path and skins overrides, how to add idle, attack or any other animation
- `.claude/object-animations-engine.md` - NPCs, enemies and any other object: sheets, walk, idle and extra animations, position, events
- `.claude/skills-items-and-drops-animations.md` - Attack, effect, hit, bullet, cast, death, revive, level up, used items and drops animations
- `.claude/loading-screen-configuration.md` - Rooms loading screen: background image, bar, texts and colors
- `.claude/tileset-to-map-generator-technical.md` - Data contract between the tileset and map generator packages
- `.claude/tile-ids-and-annotations-pipeline.md` - Tile id spaces, the tileset-ref parking invariant, adding a tile option

## Community & Support

- **Documentation**: https://www.reldens.com/documentation/installation
- **Discord**: https://discord.gg/HuJMxUY
- **Issues**: https://github.com/damian-pastorini/reldens/issues
