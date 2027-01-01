/**
 *
 * Reldens - Users Client Plugin.
 *
 * Handles user-related client features including lifebars, player stats UI, and player selection.
 *
 */

const { LifebarUi } = require('./lifebar-ui');
const { PlayerStatsUi } = require('./player-stats-ui');
const { PlayerStatsBarsUi } = require('./player-stats-bars-ui');
const { SkinsSpritesPreloader } = require('./skins-sprites-preloader');
const { SkinAdMessagesListener } = require('./skin-ad-messages-listener');
const { PlayersSkinSwitcher } = require('./players-skin-switcher');
const { ActionsConst } = require('../../actions/constants');
const { GameConst } = require('../../game/constants');
const Translations = require('./snippets/en_US');
const { TranslationsMapper } = require('../../snippets/client/translations-mapper');
const { UsersConst } = require('../constants');
const { ClientCorePlugin } = require('../../features/client/client-core-plugin');
const { Logger, sc } = require('@reldens/utils');

/**
 * @typedef {import('@reldens/utils').EventsManager} EventsManager
 * @typedef {import('../../game/client/game-manager').GameManager} GameManager
 */
class UsersPlugin extends ClientCorePlugin
{

    /**
     * @param {Object} props
     * @return {Promise<void>}
     */
    async setup(props)
    {
        this.initialGameData = {};
        if(this.setupCoreProperties(props)){
            this.setTranslations();
            this.listenEvents();
            this.listenSkinsEvents();
            this.setupPlayerStatsUi();
            this.setupPlayerStatsBarsUi();
        }
    }

    /**
     * @returns {void}
     */
    setupPlayerStatsUi()
    {
        this.playerStatsUi = new PlayerStatsUi({events: this.events});
        this.playerStatsUi.createPlayerStatsUi();
    }

    /**
     * @returns {boolean}
     */
    setupPlayerStatsBarsUi()
    {
        if(!this.gameManager.config.get('client/players/barsProperties')){
            return false;
        }
        this.playerStatsBarsUi = new PlayerStatsBarsUi({
            events: this.events,
            gameManager: this.gameManager
        });
        this.playerStatsBarsUi.setupListeners();
        return true;
    }

    listenEvents()
    {
        this.events.on('reldens.beforeCreateEngine', (initialGameData, gameManager) => {
            this.initialGameData = initialGameData;
            this.selectPlayerOrShowSelection(initialGameData, gameManager);
            if(!this.lifeBarUi){
                this.lifeBarUi = new LifebarUi({events: this.events});
                this.lifeBarUi.createLifeBarUi(gameManager);
            }
        });
    }

    listenSkinsEvents()
    {
        this.skinsSpritesPreloader = new SkinsSpritesPreloader({gameManager: this.gameManager});
        this.skinAdMessagesListener = new SkinAdMessagesListener({events: this.events});
        this.playersSkinSwitcher = new PlayersSkinSwitcher({gameManager: this.gameManager});
        this.events.on('reldens.preloadUiScene', (uiScene) => {
            this.skinsSpritesPreloader.preloadSkins(uiScene);
        });
        this.events.on('reldens.createPreload', (preloadScene) => {
            this.skinsSpritesPreloader.createSkinsAnimations(preloadScene);
        });
        this.events.on('reldens.joinedRoom', (room) => {
            this.skinAdMessagesListener.listenRoomMessages(room);
        });
        this.events.on('reldens.playersOnAdd', (player, playerKey, previousScene, roomEvents) => {
            this.playersSkinSwitcher.listenPlayerSkin(player, playerKey, roomEvents);
        });
        this.events.on('reldens.playerEngineAddPlayer', (playerEngine, playerKey) => {
            this.playersSkinSwitcher.syncAddedPlayer(playerEngine, playerKey);
        });
    }

    /**
     * @returns {boolean}
     */
    setTranslations()
    {
        if(!this.events || !this.gameManager){
            return false;
        }
        TranslationsMapper.forConfig(this.gameManager.config.client, Translations, UsersConst.MESSAGE.DATA_VALUES);
    }

    /**
     * @param {Object} initialGameData
     * @param {Object} gameManager
     * @returns {void}
     */
    selectPlayerOrShowSelection(initialGameData, gameManager)
    {
        let isMultiplayerEnabled = gameManager.config.get('client/players/multiplePlayers/enabled', false);
        let isRoomSelectionDisabled = gameManager.config.get('client/rooms/selection/allowOnLogin', false);
        // @TODO - BETA - If the player selection container doesn't exist we should create one.
        let playersCount = sc.isTrue(initialGameData, 'players') ? Object.keys(initialGameData.players).length : 0;
        // if multiplayer is disabled and the user already has a player then just allow the engine to be executed:
        if(0 < playersCount && !isMultiplayerEnabled && !isRoomSelectionDisabled){
            // before return set the only player available:
            initialGameData.player = initialGameData.players[0];
            return;
        }
        // for every other case we will stop the normal execution of the engine and show the selection/creation block:
        gameManager.canInitEngine = false;
        let playerSelection = gameManager.gameDom.getElement(GameConst.SELECTORS.PLAYER_SELECTION);
        playerSelection.classList.remove('hidden');
        // if multiplayer is enabled, the user already has a player it can only select the room:
        if(!isMultiplayerEnabled && 1 === playersCount){
            this.prepareSinglePlayerInput(playerSelection, initialGameData, gameManager);
            return;
        }
        if(0 < playersCount){
            this.preparePlayerSelector(playerSelection, initialGameData, gameManager);
        }
        this.preparePlayerCreator(playerSelection, initialGameData, gameManager);
    }

    /**
     * @param {HTMLElement} playerSelection
     * @param {Object} initialGameData
     * @param {Object} gameManager
     * @returns {boolean|void}
     */
    prepareSinglePlayerInput(playerSelection, initialGameData, gameManager)
    {
        // @TODO - BETA - Extract all this.
        let form = gameManager.gameDom.getElement(GameConst.SELECTORS.PLAYER_SELECTION_FORM);
        let player = initialGameData.player;
        if(!form || !player){
            Logger.error('Form or player not defined in prepareSinglePlayerInput.');
            return false;
        }
        gameManager.gameDom.getElement(GameConst.SELECTORS.PLAYER_SELECT_ELEMENT)?.remove();
        let playerLabel = this.fetchPlayerOptionLabel(player, initialGameData, gameManager);
        let selectedPlayerHiddenInput = gameManager.gameDom.createElement('input');
        selectedPlayerHiddenInput.type = 'hidden';
        selectedPlayerHiddenInput.id = GameConst.SELECTORS.PLAYER_SELECT_ELEMENT;
        selectedPlayerHiddenInput.value = player.id;
        let playerLabelElement = gameManager.gameDom.createElement('div');
        playerLabelElement.innerText = playerLabel;
        form.append(selectedPlayerHiddenInput);
        let playerSelectBox = gameManager.gameDom.getElement('.player-select-box');
        playerSelectBox?.append(playerLabelElement);
        form.addEventListener('submit', (event) => {
            event.preventDefault();
            playerSelection.classList.add('hidden');
            this.submitSelectedPlayer(gameManager, form, selectedPlayerHiddenInput, player);
            return false;
        });
        this.showAvatarContainer(gameManager, initialGameData);
        form.classList.remove('hidden');
    }

    /**
     * @param {Object} gameManager
     * @param {HTMLFormElement} form
     * @param {HTMLInputElement} selectElement
     * @param {Object} player
     * @returns {Promise<void>}
     */
    async submitSelectedPlayer(gameManager, form, selectElement, player)
    {
        // @TODO - BETA - Extract all this.
        gameManager.events.emitSync('reldens.onPrepareSinglePlayerSelectorFormSubmit', {
            usersPlugin: this,
            form,
            selectElement,
            player,
            gameManager
        });
        try {
            await gameManager.initEngine();
        } catch(error) {
            Logger.error(error);
            // @TODO - BETA - Add error handling here.
        }
    }

    /**
     * @param {Object} gameManager
     * @param {Object} initialGameData
     * @returns {void}
     */
    showAvatarContainer(gameManager, initialGameData)
    {
        // @TODO - BETA - Extract all this.
        let additionalInfoContainer = gameManager.gameDom.getElement(
            GameConst.SELECTORS.PLAYER_SELECTION_ADDITIONAL_INFO
        );
        if(!additionalInfoContainer){
            return;
        }
        if(!this.gameManager.config.getWithoutLogs('client/players/multiplePlayers/showAvatar', true)){
            return;
        }
        let avatarContainer = gameManager.gameDom.createElement('div');
        avatarContainer.className = 'avatar-container';
        // @TODO - BETA - Refactor, extract all the styles and replace the avatar background by an element.
        let avatar = gameManager.gameDom.createElement('div');
        let avatarKey = initialGameData.player.avatarKey;
        avatar.classList.add('class-path-select-avatar');
        avatar.style.backgroundImage = `url('/assets/custom/sprites/${avatarKey}${GameConst.FILES.EXTENSIONS.PNG}')`;
        let widthInPx = this.gameManager.config.getWithoutLogs('client/players/size/width', '0')+'px';
        avatar.style.backgroundPositionX = '-'+widthInPx;
        avatar.style.width = widthInPx;
        avatar.style.height = this.gameManager.config.getWithoutLogs('client/players/size/height', '0')+'px';
        avatarContainer.append(avatar);
        additionalInfoContainer.append(avatarContainer);
    }

    /**
     * @param {HTMLElement} playerSelection
     * @param {Object} initialGameData
     * @param {Object} gameManager
     * @returns {boolean}
     */
    preparePlayerSelector(playerSelection, initialGameData, gameManager)
    {
        let form = gameManager.gameDom.getElement(GameConst.SELECTORS.PLAYER_SELECTION_FORM);
        let select = gameManager.gameDom.getElement(GameConst.SELECTORS.PLAYER_SELECT_ELEMENT);
        if(!form || !select){
            return false;
        }
        form.addEventListener('submit', async (event) => {
            event.preventDefault();
            let selectedOption = select.options[select.selectedIndex].value;
            let selectedPlayer = sc.fetchByProperty(initialGameData.players, 'id', Number(selectedOption));
            if(selectedPlayer){
                let loadingContainer = form.querySelector(GameConst.SELECTORS.LOADING_CONTAINER);
                if(loadingContainer){
                    loadingContainer?.classList.remove(GameConst.CLASSES.HIDDEN);
                }
                gameManager.initialGameData.player = selectedPlayer;
                gameManager.events.emitSync('reldens.onPreparePlayerSelectorFormSubmit', {
                    usersPlugin: this,
                    form,
                    select,
                    selectedPlayer,
                    gameManager
                });
                try {
                    await gameManager.initEngine();
                } catch(error) {
                    Logger.error(error);
                }
            }
            return false;
        });
        for(let i of Object.keys(initialGameData.players)){
            let player = initialGameData.players[i];
            let option = new Option(this.fetchPlayerOptionLabel(player, initialGameData, gameManager), player.id);
            option.dataset.key = player.avatarKey;
            select.append(option);
        }
        this.showAvatarContainer(gameManager, initialGameData);
        form.classList.remove('hidden');
    }

    /**
     * @param {Object} player
     * @param {Object} initialGameData
     * @param {Object} gameManager
     * @returns {string}
     */
    fetchPlayerOptionLabel(player, initialGameData, gameManager)
    {
        let playerLabel = gameManager.services.translator.t(
            UsersConst.SNIPPETS.OPTION_LABEL,
            {
                playerName: player.name,
                currentLevel: player.currentLevel,
                classPathLabel: player.currentClassPathLabel
            }
        );
        if(gameManager.config.getWithoutLogs('client/rooms/selection/allowOnLogin', false)){
            return playerLabel;
        }
        let roomAvailability = sc.get(sc.get(initialGameData, 'roomsAvailability', {}), player.state?.scene, false);
        if(!roomAvailability || roomAvailability.isAvailable){
            return playerLabel;
        }
        return playerLabel+' '+gameManager.services.translator.t(GameConst.ROOM_UNAVAILABLE.LABEL);
    }

    /**
     * @param {HTMLElement} playerSelection
     * @param {Object} initialGameData
     * @param {Object} gameManager
     * @returns {void}
     */
    preparePlayerCreator(playerSelection, initialGameData, gameManager)
    {
        let form = gameManager.gameDom.getElement(ActionsConst.SELECTORS.PLAYER_CREATE_FORM);
        if(!form){
            return;
        }
        form.addEventListener('submit', (event) => {
            event.preventDefault();
            // @TODO - BETA - Change classes by constants and make the .response-error toggle the hidden class.
            let errorElement = gameManager.gameDom.getElement('#player-create-form .response-error');
            errorElement.innerHTML = '';
            this.submitPlayerCreation(sc.serializeFormData(new FormData(form)), form, gameManager);
            return false;
        });
    }

    /**
     * @param {Object<string, any>} serializedForm
     * @param {Object} form
     * @param {GameManager} gameManager
     * @returns {boolean}
     */
    submitPlayerCreation(serializedForm, form, gameManager)
    {
        // @TODO - BETA - Make player name length configurable.
        if(3 > serializedForm['new-player-name'].toString().length || gameManager.isCreatingPlayer){
            return false;
        }
        if(true !== gameManager.gameRoom?.connection?.isOpen){
            Logger.critical('Create player error, the game room connection is closed.');
            gameManager.gameDom.alertReload(gameManager.services.translator.t('game.errors.connectionLost'));
            return false;
        }
        gameManager.isCreatingPlayer = true;
        gameManager.events.emitSync('reldens.onPreparePlayerCreationFormSubmit', {
            usersPlugin: this,
            form,
            gameManager,
            serializedForm
        });
        try {
            gameManager.gameRoom.send('*', {act: GameConst.CREATE_PLAYER, formData: serializedForm});
        } catch (error) {
            Logger.critical('Create player error.', error);
            gameManager.gameDom.alertReload(gameManager.services.translator.t('game.errors.connectionLost'));
        }
        return true;
    }

}

module.exports.UsersPlugin = UsersPlugin;
