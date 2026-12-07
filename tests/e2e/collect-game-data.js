/**
 *
 * Reldens - Collect Game Data
 *
 * Playwright globalSetup: boots the game server (server-1) with the run config (E2eInstance.loadConfig(), the
 * tests/config.json with the instance of an isolated run applied), collects player and object data, writes
 * game-data.json (tests/e2e, or the instance results folder of an isolated run),
 * registers the e2e endpoints and then starts every next numbered instance (E2eServerInstances, server-2) sharing its
 * database. A numbered instance reuses startServer() and registerEndpoints() from its own process. The servers boot
 * with the mailer off, so the app .env mailer service and its optional package never matter: the specs that send an
 * email turn on the recording test sender (SecurityState.setMailerEnabled). The admin tileset analyzer runs with
 * skipAi, so an upload only runs the pixel analysis and never calls a local or remote AI provider.
 *
 */

const { createRequire } = require('module');
const { FileHandler } = require('@reldens/server-utils');
const { Logger, sc } = require('@reldens/utils');
const { GameDataSkills } = require('./helpers/game-data-skills');
const { PlayerStateReset } = require('./helpers/player-state-reset');
const { SecurityState } = require('./helpers/security-state');
const { RoomObjectsState } = require('./helpers/room-objects-state');
const { RoomMovementState } = require('./helpers/room-movement-state');
const { RoomMovementStepsRecorder } = require('./helpers/room-movement-steps-recorder');
const { RoomEnemyPlacement } = require('./helpers/room-enemy-placement');
const { RoomAnchoredPlacement } = require('./helpers/room-anchored-placement');
const { RoomAggressionPlacement } = require('./helpers/room-aggression-placement');
const { RoomBorderPlacement } = require('./helpers/room-border-placement');
const { RoomSideStepTiles } = require('./helpers/room-side-step-tiles');
const { RoomLinePlacement } = require('./helpers/room-line-placement');
const { RoomChangePointPlacement } = require('./helpers/room-change-point-placement');
const { RoomPlayerPlacement } = require('./helpers/room-player-placement');
const { WorldE2eStateProbe } = require('./helpers/world-e2e-state-probe');
const { E2eSeedAndRestoreEndpoints } = require('./helpers/e2e-seed-and-restore-endpoints');
const { GameplayE2eStateProbe } = require('./helpers/gameplay-e2e-state-probe');
const { LiveObjectsOverrides } = require('./helpers/live-objects-overrides');
const { LiveObjectsMethodEndpoints } = require('./helpers/live-objects-method-endpoints');
const { LiveObjectProperties } = require('./helpers/live-object-properties');
const { FeaturePropertiesOverrides } = require('./helpers/feature-properties-overrides');
const { TimingObjectsProbe } = require('./helpers/timing-objects-probe');
const { TeamsProbe } = require('./helpers/teams-probe');
const { TradesProbe } = require('./helpers/trades-probe');
const { SignedSyncRequestProbe } = require('./helpers/signed-sync-request-probe');
const { SilentStatusServersProbe } = require('./helpers/silent-status-servers-probe');
const { DropsProbe } = require('./helpers/drops-probe');
const { KillScoreSubscriberOverrides } = require('./helpers/kill-score-subscriber-overrides');
const { E2eConsoleFileRedirect } = require('./helpers/e2e-console-file-redirect');
const { InventoryGrowthProbe } = require('./helpers/inventory-growth-probe');
const { CombatE2eState } = require('./helpers/combat-e2e-state');
const { E2eAssetsEndpoints } = require('./helpers/e2e-assets-endpoints');
const { ClassPathsImportEndpoints } = require('./helpers/class-paths-import-endpoints');
const { ServerEventsRecorder } = require('./helpers/server-events-recorder');
const { TestDataSetup } = require('./helpers/test-data-setup');
const { StartupGuard } = require('./helpers/startup-guard');
const { ClientBundleCheck } = require('./helpers/client-bundle-check');
const { Login } = require('./helpers/login');
const { E2eServerInstances } = require('./helpers/e2e-server-instances');
const { E2eInstance } = require('./helpers/e2e-instance');
const { DatabaseEnvVarsExporter } = require('../database-env-vars-exporter');
const { ServerPathResolver } = require('../server-path-resolver');
const { GameConst } = require('../../lib/game/constants');

class CollectGameData
{
    static ITEM_EQUIPPABLE_TYPES = [1, 4];
    static ITEM_CONSUMABLE_TYPES = [2, 5];
    static OBJECT_TYPE_ENEMY = 4;
    static OBJECT_TYPE_NPC = 3;
    static OBJECT_TYPE_TRADER = 5;
    static OBJECT_TYPE_MULTIPLE = 7;
    static SPECS_ROOMS_NAMES = [Login.TOWN_ROOM_NAME, Login.FOREST_ROOM_NAME];
    static serverManager = null;

    static loadServerModules(serverPath)
    {
        let serverRequire = createRequire(serverPath+'/package.json');
        let { ServerManager } = serverRequire('reldens/server');
        let { ObjectsManager } = serverRequire('reldens/lib/objects/server/manager');
        let pluginPath = serverPath+'/theme/plugins/server-plugin';
        let ServerPlugin = null;
        if(FileHandler.exists(pluginPath+'.js')) {
            ServerPlugin = serverRequire(pluginPath).ServerPlugin;
        }
        return { ServerManager, ServerPlugin, ObjectsManager };
    }

    static extractItemsData(configManager)
    {
        let items = configManager.inventory && configManager.inventory.items;
        if(!items) {
            return { firstEquippable: null, firstConsumable: null };
        }
        let firstEquippable = null;
        let firstConsumable = null;
        for(let key of Object.keys(items)) {
            let itemType = items[key].data.type;
            if(!firstEquippable && CollectGameData.ITEM_EQUIPPABLE_TYPES.includes(itemType)) {
                firstEquippable = key;
            }
            if(!firstConsumable && CollectGameData.ITEM_CONSUMABLE_TYPES.includes(itemType)) {
                firstConsumable = key;
            }
        }
        return { firstEquippable, firstConsumable };
    }

    static async fetchPlayerForUser(dataServer, userConfig)
    {
        let user = await dataServer.getEntity('users').loadOneBy('username', userConfig.username);
        if(!user) {
            Logger.warning('[collect-game-data] User not found: '+userConfig.username);
            return null;
        }
        let players = await dataServer.getEntity('players').loadBy('user_id', user.id);
        if(!players || !players.length) {
            Logger.warning('[collect-game-data] No players for user: '+userConfig.username);
            return null;
        }
        return {
            player: players.find(p => p.name === userConfig.playerName) || players[0],
            playerState: await dataServer.getEntity('playersState').loadOneBy(
                'player_id',
                (players.find(p => p.name === userConfig.playerName) || players[0]).id
            )
        };
    }

    static async collectPlayerInfo(dataServer, configManager, userConfig)
    {
        let playerData = await CollectGameData.fetchPlayerForUser(dataServer, userConfig);
        if(!playerData) {
            return null;
        }
        let classPath = await dataServer.getEntity('skillsOwnersClassPath').loadOneBy('owner_id', playerData.player.id);
        let classPathId = classPath ? classPath.class_path_id : null;
        let currentLevel = classPath ? classPath.currentLevel : 0;
        let currentExp = classPath ? classPath.currentExp : 0;
        return {
            name: playerData.player.name,
            roomId: playerData.playerState ? playerData.playerState.room_id : null,
            classPathId: classPathId,
            currentLevel: currentLevel,
            currentExp: currentExp,
            skills: classPathId
                ? GameDataSkills.resolvePlayerSkillsForClassPath(configManager, classPathId, currentLevel)
                : [],
            skillsByType: GameDataSkills.classifySkillEntries(classPathId
                ? GameDataSkills.resolvePlayerSkillsForClassPath(configManager, classPathId, currentLevel)
                : [])
        };
    }

    static async collectRoomObjects(dataServer, events, configManager, ObjectsManager, roomId)
    {
        let objManager = new ObjectsManager({
            config: configManager,
            events: events,
            dataServer: dataServer,
            roomId: roomId,
            roomName: ''
        });
        await objManager.loadObjectsByRoomId(roomId);
        if(!objManager.roomObjectsData) {
            return { enemies: [], npcs: [], traders: [], respawnAreas: [] };
        }
        let enemies = [];
        let npcs = [];
        let traders = [];
        let respawnAreas = [];
        for(let roomObject of objManager.roomObjectsData) {
            let assets = roomObject.related_objects_assets;
            let assetKey = assets && assets[0] ? assets[0].asset_key : null;
            let privateParams = sc.toJson(roomObject.private_params, {});
            let entry = {
                assetKey,
                objectId: roomObject.id,
                objectClassKey: roomObject.object_class_key,
                clientKey: roomObject.client_key,
                layerName: roomObject.layer_name,
                tileIndex: roomObject.tile_index,
                childObjectType: sc.get(privateParams, 'childObjectType', 0),
                isAggressive: sc.get(privateParams, 'isAggressive', false),
                interactionRadio: sc.get(privateParams, 'interactionRadio', 0),
                randomMovementTiles: sc.get(sc.get(privateParams, 'randomMovement', {}), 'maxTiles', 0)
            };
            if(CollectGameData.OBJECT_TYPE_MULTIPLE === roomObject.class_type) {
                respawnAreas.push(entry);
            }
            if(CollectGameData.OBJECT_TYPE_ENEMY === roomObject.class_type) {
                enemies.push(entry);
            }
            if(CollectGameData.OBJECT_TYPE_NPC === roomObject.class_type) {
                npcs.push(entry);
            }
            if(CollectGameData.OBJECT_TYPE_TRADER === roomObject.class_type) {
                traders.push(entry);
            }
        }
        return { enemies, npcs, traders, respawnAreas };
    }

    static async buildPlayersData(dataServer, configManager, config)
    {
        let testUsers = [
            { username: config.e2eUsername || 'root', playerName: config.e2ePlayerName || 'ImRoot', key: 'root' },
            { username: config.e2eUsername2 || 'root2', playerName: config.e2ePlayerName2 || 'ImRoot2', key: 'root2' },
            { username: config.e2eUsername3 || 'root3', playerName: config.e2ePlayerName3 || 'ImRoot3', key: 'root3' }
        ];
        let players = {};
        for(let userConfig of testUsers) {
            let playerInfo = await CollectGameData.collectPlayerInfo(dataServer, configManager, userConfig);
            if(!playerInfo) {
                continue;
            }
            players[userConfig.key] = playerInfo;
        }
        return players;
    }

    static async buildRoomsData(dataServer, events, configManager, ObjectsManager)
    {
        let rooms = {};
        for(let roomName of CollectGameData.SPECS_ROOMS_NAMES) {
            let room = await dataServer.getEntity('rooms').loadOneBy('name', roomName);
            if(!room) {
                Logger.warning('[collect-game-data] Room not found: '+roomName);
                continue;
            }
            rooms[roomName] = await CollectGameData.collectRoomObjects(
                dataServer,
                events,
                configManager,
                ObjectsManager,
                room.id
            );
        }
        return rooms;
    }

    static attachEventListeners(serverManager)
    {
        let eventsFilePath = E2eInstance.generatedFilePath('server-events.jsonl');
        if(FileHandler.exists(eventsFilePath)) {
            FileHandler.writeFile(eventsFilePath, '');
        }
        let eventNames = [
            'reldens.roomCreated',
            'reldens.playerJoined',
            'reldens.playerLeft',
            'reldens.startGameAfter'
        ];
        for(let eventName of eventNames) {
            serverManager.events.on(eventName, (data) => {
                let record = JSON.stringify({ ts: Date.now(), event: eventName, data: data || {} });
                FileHandler.appendToFile(eventsFilePath, record+'\n');
            });
        }
    }

    static async runDataCollection(serverManager, ObjectsManager, config)
    {
        let itemsData = CollectGameData.extractItemsData(serverManager.configManager);
        let players = await CollectGameData.buildPlayersData(
            serverManager.dataServer,
            serverManager.configManager,
            config
        );
        let rooms = await CollectGameData.buildRoomsData(
            serverManager.dataServer,
            serverManager.events,
            serverManager.configManager,
            ObjectsManager
        );
        let gameData = { players, rooms, items: itemsData };
        let outputPath = E2eInstance.generatedFilePath('game-data.json');
        FileHandler.writeFile(outputPath, JSON.stringify(gameData, null, 4));
        Logger.info('[collect-game-data] Written: '+outputPath);
        CollectGameData.attachEventListeners(serverManager);
        await TestDataSetup.createGroupsUsers(serverManager.dataServer, config);
        await TestDataSetup.ensureRequiredItems(serverManager.dataServer, config);
        await CollectGameData.registerEndpoints(serverManager, config);
    }

    static async registerEndpoints(serverManager, config)
    {
        let snapshots = await PlayerStateReset.captureSnapshots(serverManager.dataServer, config);
        SecurityState.registerEndpoints(serverManager, config);
        RoomObjectsState.registerEndpoints(serverManager);
        RoomMovementState.registerEndpoints(serverManager);
        RoomMovementStepsRecorder.registerEndpoints(serverManager);
        RoomEnemyPlacement.registerEndpoints(serverManager);
        RoomAnchoredPlacement.registerEndpoints(serverManager);
        RoomAggressionPlacement.registerEndpoints(serverManager);
        RoomBorderPlacement.registerEndpoints(serverManager);
        RoomSideStepTiles.registerEndpoints(serverManager);
        RoomLinePlacement.registerEndpoints(serverManager);
        RoomChangePointPlacement.registerEndpoints(serverManager);
        RoomPlayerPlacement.registerEndpoints(serverManager);
        WorldE2eStateProbe.registerEndpoints(serverManager);
        E2eSeedAndRestoreEndpoints.registerEndpoints(serverManager);
        GameplayE2eStateProbe.registerEndpoints(serverManager);
        LiveObjectsOverrides.registerEndpoints(serverManager);
        LiveObjectsMethodEndpoints.registerEndpoints(serverManager);
        LiveObjectProperties.registerEndpoints(serverManager);
        FeaturePropertiesOverrides.registerEndpoints(serverManager);
        TimingObjectsProbe.registerEndpoints(serverManager);
        TeamsProbe.registerEndpoints(serverManager);
        TradesProbe.registerEndpoints(serverManager);
        SignedSyncRequestProbe.registerEndpoints(serverManager);
        SilentStatusServersProbe.registerEndpoints(serverManager);
        DropsProbe.registerEndpoints(serverManager);
        KillScoreSubscriberOverrides.registerEndpoints(serverManager);
        InventoryGrowthProbe.registerEndpoints(serverManager);
        CombatE2eState.registerEndpoints(serverManager);
        E2eAssetsEndpoints.registerEndpoints(serverManager);
        ClassPathsImportEndpoints.registerEndpoints(serverManager);
        ServerEventsRecorder.registerEndpoints(serverManager);
        await PlayerStateReset.registerResetEndpoint(serverManager, snapshots, config);
        CollectGameData.serverManager = serverManager;
    }

    static async ensureRequiredFeatures(serverManager)
    {
        let required = [
            { id: 19, code: 'quests', title: 'Quests' }
        ];
        let featuresRepo = serverManager.dataServer.getEntity('features');
        for(let entry of required){
            let existing = await featuresRepo.loadOneBy('code', entry.code);
            if(existing){
                if(1 !== existing.is_enabled){
                    await featuresRepo.updateById(existing.id, { 'is_enabled': 1 });
                    Logger.info('[collect-game-data] Enabled feature: '+entry.code);
                }
                continue;
            }
            await featuresRepo.create({
                id: entry.id,
                code: entry.code,
                title: entry.title,
                'is_enabled': 1
            });
            Logger.info('[collect-game-data] Created feature row: '+entry.code);
        }
    }

    static async startServerAndCollect(serverPath)
    {
        let config = E2eInstance.loadConfig();
        if(!config) {
            Logger.warning('[collect-game-data] No tests/config.json found, skipping.');
            return;
        }
        if(!FileHandler.exists(serverPath)) {
            Logger.warning('[collect-game-data] serverPath not found: '+serverPath+', skipping.');
            return;
        }
        let server = await CollectGameData.startServer(serverPath, config);
        process.stdout.write('Server: collecting game data...\n');
        await CollectGameData.runDataCollection(server.serverManager, server.modules.ObjectsManager, config);
        process.stdout.write('Server: ready\n\n');
        await E2eServerInstances.startInstances();
    }

    static async startServer(serverPath, config)
    {
        let modules = CollectGameData.loadServerModules(serverPath);
        let serverConfig = { projectRoot: serverPath };
        if(config.themeName) {
            serverConfig.projectThemeName = config.themeName;
        }
        if(modules.ServerPlugin) {
            serverConfig.customPlugin = modules.ServerPlugin;
        }
        let themeName = sc.get(serverConfig, 'projectThemeName', GameConst.STRUCTURE.DEFAULT);
        let syncedThemeFiles = ClientBundleCheck.syncTestedTheme(process.cwd(), serverPath, themeName);
        if(0 < syncedThemeFiles.length){
            Logger.info('[collect-game-data] Tested theme "'+themeName+'" synced from the checkout default theme.', syncedThemeFiles);
        }
        let bundleRequired = 0 < syncedThemeFiles.length
            || ClientBundleCheck.isMissing(serverPath)
            || ClientBundleCheck.isOutdated(serverPath, process.cwd(), themeName);
        if(bundleRequired){
            Logger.warning(
                '[collect-game-data] Client bundle missing or older than the client sources, running the bundler.'
            );
        }
        process.env.RELDENS_ALLOW_RUN_BUNDLER = bundleRequired ? '1' : '0';
        process.env.RELDENS_ALLOW_BUILD_CLIENT = bundleRequired ? '1' : '0';
        process.env.RELDENS_ALLOW_BUILD_CSS = bundleRequired ? '1' : '0';
        process.env.RELDENS_MAILER_ENABLE = '0';
        process.env.RELDENS_ROOMS_DATABASES = true === sc.get(config, 'crossServerNamesCheck', false)
            ? E2eServerInstances.fetchAllServersUrls().join(',')
            : '';
        DatabaseEnvVarsExporter.apply(config);
        let effectivePort = process.env.RELDENS_E2E_PORT || config.port;
        if(effectivePort) {
            let portStr = String(effectivePort);
            let publicUrl = process.env.RELDENS_E2E_PORT ? 'http://localhost:'+portStr : (config.baseUrl || 'http://localhost:'+portStr);
            process.env.PORT = portStr;
            process.env.RELDENS_APP_PORT = portStr;
            process.env.RELDENS_PUBLIC_URL = publicUrl;
        }
        TestDataSetup.writeDisposableRoomsMaps(serverPath, themeName);
        let serverManager = new modules.ServerManager(serverConfig);
        ServerEventsRecorder.start(
            serverManager.events,
            ServerEventsRecorder.STARTUP_GROUP,
            ServerEventsRecorder.STARTUP_EVENTS
        );
        serverManager.events.on('reldens.beforeInitializeManagers', async (event) => {
            await CollectGameData.ensureRequiredFeatures(event.serverManager);
            await TestDataSetup.createDisposableRooms(event.serverManager.dataServer);
            await TestDataSetup.separateRoomArrival(
                event.serverManager.dataServer,
                TestDataSetup.SEPARATED_ARRIVAL.roomName,
                TestDataSetup.SEPARATED_ARRIVAL.fromRoomName
            );
            event.serverManager.configManager.server.health.blockingEnabled = false;
            event.serverManager.configManager.server.tilesetAnalyzer = Object.assign(
                {},
                event.serverManager.configManager.server.tilesetAnalyzer,
                {skipAi: true}
            );
        });
        process.stdout.write('Server: creating HTTP server...\n');
        await StartupGuard.runStep(serverManager.createServers(), 'HTTP server creation');
        process.stdout.write('Server: starting game server (this may take a moment)...\n');
        await StartupGuard.runStep(serverManager.start(), 'Game server start');
        return {serverManager, modules};
    }

    static setupLogCapture(logFileName)
    {
        let writeLog = E2eConsoleFileRedirect.redirect(logFileName, true);
        process.on('uncaughtException', (error) => {
            let errorDetails = error && error.stack ? error.stack : String(error);
            writeLog('Uncaught exception, the game server shuts down and ends the run: '+errorDetails);
            process.stderr.write('\nServer: uncaught exception, the run ends - '+errorDetails+'\n');
        });
    }

    static async run()
    {
        let config = E2eInstance.loadConfig();
        if(!config || !config.serverPath) {
            Logger.warning('[collect-game-data] serverPath not configured, skipping server startup.');
            return;
        }
        process.stdout.write('Server: setting up log capture...\n');
        CollectGameData.setupLogCapture('server.log');
        await CollectGameData.startServerAndCollect(ServerPathResolver.resolve(config.serverPath));
    }
}

module.exports = async function()
{
    await CollectGameData.run();
};

module.exports.CollectGameData = CollectGameData;
