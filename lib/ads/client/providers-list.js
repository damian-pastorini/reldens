/**
 *
 * Reldens - ProvidersList
 *
 */

const { CrazyGames } = require('./providers/crazy-games');
const { GameMonetize } = require('./providers/game-monetize');
const { GoogleAdSense } = require('./providers/google-ad-sense');
const { GameMonetizeSdkOptions } = require('./providers/game-monetize/sdk-options');
const { AdsConst } = require('../constants');

module.exports.ProvidersList = {
    crazyGames: {classDefinition: CrazyGames, providerConstants: AdsConst.PROVIDERS.CRAZY_GAMES},
    gameMonetize: {
        classDefinition: GameMonetize,
        sdkOptionsDefinition: GameMonetizeSdkOptions,
        providerConstants: AdsConst.PROVIDERS.GAME_MONETIZE
    },
    googleAdSense: {classDefinition: GoogleAdSense}
};
