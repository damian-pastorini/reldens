/**
 *
 * Reldens - Loaded Config Reloader
 *
 * Reads again the config values the running server reads only once (the config rows are never hot plugged, a server
 * restart applies them), run by the e2e endpoints after every config override and restore: the death relocator, the
 * rooms auto recovery, the revive option exchanges cancel of the death revive requests (reviveOptionCancels, of
 * server/players/exchanges/reviveOptionCancels), the kill score subscriber, the scores
 * page size and title, the player creation (the player name lengths and the rooms selection), created again with the
 * new values, the rooms server validation flag of every defined room (RoomsServerValidationFlagRefresher, the next
 * instance gets it like on a restart), the teams plugin values (the teams and clan shared properties, also on their
 * cross server syncs, and the clan name limit and starting points, read again for the next team, clan and update),
 * the game over time of the live enemy and player battles (BattlesLoadedConfig), the resurrection ad gate values
 * (ResurrectionAdLoadedConfig) and the inventory plugin values (its loadConfig: the dead player exchanges of
 * server/players/exchanges/allowWhileDead, also set on its actions guard; and the drop exchanges cancel of
 * server/players/drop/cancelsExchanges), like the restart that loads them. The reload answers its summary for the
 * caller log.
 *
 */

const { BattlesLoadedConfig } = require('./battles-loaded-config');
const { ResurrectionAdLoadedConfig } = require('./resurrection-ad-loaded-config');
const { RoomsServerValidationFlagRefresher } = require('./rooms-server-validation-flag-refresher');
const { IncreaseScoreOnKill } = require('../../../lib/scores/server/subscriber/increase-score-on-kill');
const { TeamsConst } = require('../../../lib/teams/constants');
const { InventoryConst } = require('../../../lib/inventory/constants');
const { sc } = require('@reldens/utils');

class LoadedConfigReloader
{

    static async reload(serverManager)
    {
        let actionsPlugin = serverManager.featuresManager.featuresList.actions.package;
        await actionsPlugin.playerDeathRelocator.loadTownRoom(serverManager.roomsManager);
        actionsPlugin.playerDeathRelocator.loadConfig();
        actionsPlugin.roomAutoRecovery.loadConfig();
        actionsPlugin.deathReviveRequests.reviveOptionCancels = serverManager.configManager.getWithoutLogs(
            InventoryConst.EXCHANGES.CONFIG_PATHS.REVIVE_OPTION_CANCELS,
            InventoryConst.EXCHANGES.DEFAULTS.REVIVE_OPTION_CANCELS
        );
        let scoresPlugin = serverManager.featuresManager.featuresList.scores.package;
        scoresPlugin.increaseScoreOnKill = new IncreaseScoreOnKill({
            config: scoresPlugin.config,
            dataServer: scoresPlugin.dataServer
        });
        scoresPlugin.createScoresRoute.loadConfig();
        serverManager.loginManager.playerCreation = serverManager.loginManager.createPlayerCreation();
        let updatedBattles = BattlesLoadedConfig.applyGameOverTimeOut(serverManager);
        let isGateUpdated = ResurrectionAdLoadedConfig.applyGateValues(serverManager);
        RoomsServerValidationFlagRefresher.apply(serverManager);
        LoadedConfigReloader.applyClanSettings(serverManager);
        LoadedConfigReloader.applyInventoryValues(serverManager);
        return 'E2e loaded config reload: '+updatedBattles+' live battles, resurrection ad gate: '+isGateUpdated;
    }

    static applyInventoryValues(serverManager)
    {
        let inventoryPlugin = sc.getByPath(serverManager.featuresManager.featuresList, ['inventory', 'package'], false);
        if(!inventoryPlugin){
            return;
        }
        inventoryPlugin.loadConfig();
        let actionsGuard = inventoryPlugin.inventoryMessageActions.actionsGuard;
        actionsGuard.exchangesAllowedWhileDead = inventoryPlugin.exchangesAllowedWhileDead;
        inventoryPlugin.playerDeathSubscriber.dropCancelsExchanges = serverManager.configManager.getWithoutLogs(
            InventoryConst.DROP.CONFIG_PATHS.CANCELS_EXCHANGES,
            InventoryConst.DROP.DEFAULTS.CANCELS_EXCHANGES
        );
    }

    static applyClanSettings(serverManager)
    {
        let teamsPlugin = sc.getByPath(serverManager.featuresManager.featuresList, ['teams', 'package'], false);
        if(!teamsPlugin){
            return;
        }
        let configManager = serverManager.configManager;
        teamsPlugin.teamsSharedProperties = configManager.getWithoutLogs('client/ui/teams/sharedProperties', {});
        teamsPlugin.teamCrossServerStateSync.sharedProperties = teamsPlugin.teamsSharedProperties;
        teamsPlugin.clanSharedProperties = configManager.getWithoutLogs('client/ui/clan/sharedProperties', {});
        teamsPlugin.clanCrossServerStateSync.sharedProperties = teamsPlugin.clanSharedProperties;
        teamsPlugin.clanNameLimit = configManager.getWithoutLogs('server/clan/settings/nameLimit', TeamsConst.NAME_LIMIT);
        teamsPlugin.clanStartingPoints = configManager.getWithoutLogs(
            'server/clan/settings/startingPoints',
            TeamsConst.CLAN_STARTING_POINTS
        );
    }

}

module.exports.LoadedConfigReloader = LoadedConfigReloader;
