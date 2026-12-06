/**
 *
 * Reldens - Selectors
 *
 * Single source of truth for all CSS/DOM selectors used by the e2e test suite. Other developers
 * who change their game layout can override this file (or replace it before running the suite)
 * without touching any spec or helper.
 *
 * Selectors are grouped by feature module. Functions are used when a selector is parameterized
 * (e.g. by item id, session id, player id, skill key, chat tab id).
 *
 */

class Selectors
{
    constructor()
    {
        this.gameOver = {};
        this.trade = {};
        this.initBaseSelectors();
        this.initHudAndChatSelectors();
        this.initInventoryAndStatsSelectors();
        this.initInteractionSelectors();
        this.initSecuritySelectors();
    }

    initSecuritySelectors()
    {
        this.guest = {
            error: '#guest-form .response-error'
        };
        this.registerResponse = {
            error: '#register-form .response-error'
        };
        this.forgot = {
            form: '#forgot-form',
            email: '#forgot-email',
            submit: '#forgot-form [type="submit"]',
            error: '#forgot-form .response-error'
        };
        this.admin = {
            loginForm: '.login-form',
            loginEmail: '.login-form #email',
            loginPassword: '.login-form #password',
            loginSubmit: '.login-form .button-login',
            loginError: '.login-form .response-error',
            dashboard: '.admin-dashboard',
            notificationSuccess: '.notification.success',
            editForm: '#edit-form',
            saveButton: 'button[form="edit-form"][value="save"]',
            deleteTopButton: '.actions .form-delete [type="submit"]',
            dialogConfirm: '.confirm-dialog .dialog-confirm',
            accountMenu: '.user-area .side-bar-item-header',
            logoutLink: '.logout-link',
            shuttingDownTime: '.shutting-down-time'
        };
    }

    initBaseSelectors()
    {
        this.canvas = 'canvas';
        this.body = {
            gameStarted: 'body.game-started',
            gameEngineStarted: 'body.game-engine-started'
        };
        this.login = {
            form: '#login-form',
            username: '#username',
            password: '#password',
            submit: '#login-form [type="submit"]',
            error: '#login-form .response-error',
            guestForm: '#guest-form',
            guestSubmit: '#guest-form [type="submit"]',
            formsContainer: '.forms-container',
            adsSdkError: '.ads-sdk-error'
        };
        this.reloadModal = {
            container: '.reload-modal',
            message: '.reload-modal-message',
            button: '.reload-modal-button'
        };
        this.register = {
            form: '#register-form',
            username: '#reg-username',
            email: '#reg-email',
            password: '#reg-password',
            rePassword: '#reg-re-password',
            submit: '#register-form [type="submit"]',
            termsLinkContainer: '.terms-and-conditions-link-container',
            termsLink: '.terms-and-conditions-link',
            termsBox: '#terms-and-conditions',
            termsCheckbox: '#accept-terms-and-conditions',
            termsAcceptClose: '.terms-and-conditions-accept-close'
        };
        this.characterSelect = {
            container: '#player-selection',
            select: '#player-select-element',
            option: '#player-select-element option',
            newPlayerName: '#new-player-name',
            selectorForm: '#player-selector-form',
            selectorSubmit: '#player-selector-form [type="submit"]',
            createSubmit: '.player-create-submit [type="submit"]',
            sceneSelect: '#player-selector-form .scene-select'
        };
    }

    initHudAndChatSelectors()
    {
        this.hud = {
            chatOpen: '#chat-open',
            chatClose: '#chat-close',
            logout: '#logout',
            playerBoxName: '.ui-box-player .player-name',
            up: '#up',
            settingsOpen: '#settings-open',
            settingsClose: '#settings-close',
            settingsUi: '#settings-ui',
            settingsDynamic: '#settings-dynamic .settings-container',
            instructionsOpen: '#instructions-open',
            instructionsClose: '#instructions-close',
            instructions: '#instructions',
            instructionsContent: '.instructions-content',
            playerStatsOpen: '#player-stats-open',
            playerStatsClose: '#player-stats-close',
            playerStatsUi: '#player-stats-ui',
            fullScreen: '#full-screen-btn',
            inventoryOpen: '#inventory-open',
            inventoryClose: '#inventory-close',
            equipmentOpen: '#equipment-open',
            equipmentClose: '#equipment-close',
            minimapOpen: '#minimap-open',
            minimapUi: '#minimap-ui',
            minimapClose: '#minimap-close',
            rewardsOpen: '.rewards-open',
            scoresOpen: '.scores-open',
            scoresClose: '#box-close-scores',
            teamsOpen: '.teams-open',
            clanOpen: '.clan-open',
            localeSelector: '.snippets-setting',
            localeSaveError: '.snippets-save-error',
            localeSettingsTitle: '.settings-container:has(.snippets-setting) h3'
        };
        this.chat = {
            input: '#chat-input',
            send: '#chat-send',
            tabContent: (tabId) => '.tab-content-'+tabId,
            tabContentGeneral: '.tab-content-1',
            tabContentPrivate: '.tab-content-4',
            tabContentTeams: '.tab-content-8',
            tabContentGlobal: '.tab-content-9',
            tabLabel: '.tab-label',
            tabLabelById: (tabId) => '.tab-label-'+tabId,
            tabLabelActive: '.tab-label.active',
            tabContentActive: '.chat-tab-content-active'
        };
        this.gameOver = {
            box: '#game-over',
            title: '#game-over .game-over-title',
            wait: '#game-over .game-over-wait',
            reviveMessage: '#game-over .game-over-revive-message',
            reviveButton: '#game-over .game-over-revive',
            restorationItemUseButton: '#game-over .game-over-restoration-item-use',
            restorationItemKeepButton: '#game-over .game-over-restoration-item-keep',
            resurrectionAdButton: '#game-over .game-over-resurrection-ad'
        };
    }

    initInventoryAndStatsSelectors()
    {
        this.inventory = {
            ui: '#inventory-ui',
            items: '#inventory-items',
            item: (itemKey) => '.item-box:has(img[src$="/' + itemKey + '.png"])',
            itemImage: (itemKey) => '#inventory-items img[src$="/' + itemKey + '.png"]',
            itemQty: (itemKey) => '.item-box:has(img[src$="/' + itemKey + '.png"]) [id^="item-qty-"]',
            itemEquip: (itemKey) => '.item-box:has(img[src$="/' + itemKey + '.png"]) [id^="item-equip-"]',
            itemUse: (itemKey) => '.item-box:has(img[src$="/' + itemKey + '.png"]) [id^="item-use-"]',
            itemDetails: (itemKey) => '#inventory-items .item-box:has(img[src$="/'+itemKey+'.png"]) .item-data-container',
            boxImage: (itemId) => '#item-'+itemId+' .image-container img',
            boxDetails: (itemId) => '#item-'+itemId+' .item-data-container'
        };
        this.equipment = {
            ui: '#equipment-ui',
            items: '#equipment-items',
            groupSlot: '.group-item-block',
            slotById: (groupKey) => '#group-item-'+groupKey,
            slotImage: '.group-item-block .equipped-item .item-box .image-container img',
            equippedItemImage: (itemKey) => '.group-item-block .equipped-item img[src$="/'+itemKey+'.png"]',
            itemBoxVisible: '#equipment-items .item-box',
            itemImage: (itemKey) => '#equipment-items img[src$="/' + itemKey + '.png"]',
            itemEquip: (itemKey) => '#equipment-items .item-box:has(img[src$="/' + itemKey + '.png"]) [id^="item-equip-"]',
            itemDetails: (itemKey) => '#equipment-items .item-box:has(img[src$="/'+itemKey+'.png"]) .item-data-container'
        };
        this.stats = {
            container: '.stat-container',
            value: '.stat-value',
            valueByKey: (statKey) => '.stat-container.stat-'+statKey+' .stat-value',
            labelByKey: (statKey) => '.stat-container.stat-'+statKey+' .stat-label',
            firstValue: '.stat-container .stat-value',
            levelContainer: '.level-container',
            experienceContainer: '.experience-container',
            levelLabel: '.level-label'
        };
        this.scores = {
            dialog: '.scores-dialog-box',
            dialogTitle: '.scores-dialog-box .box-title',
            dialogContent: '.scores-dialog-box .box-content',
            dialogRows: '.scores-dialog-box .score-container',
            tableRows: '.scores-table .score-container',
            rowPlayerName: '.score-player-name',
            rowValue: '.score-value',
            myScore: '.scores-dialog-box .current-player-score-data',
            pagerLink: '.pager-page a',
            currentPage: '.pager-page-current',
            pageTitle: '.scores-content h3'
        };
    }

    initInteractionSelectors()
    {
        this.rewards = {
            dialog: '.rewards-dialog-box',
            dialogTitle: '.rewards-dialog-box .box-title',
            dialogClose: '.rewards-dialog-box .box-close',
            content: '.rewards-content',
            container: '.reward-container',
            reward: (rewardId) => '.reward-'+rewardId,
            rewardName: (rewardId) => '.reward-'+rewardId+' .reward-name',
            rewardDescription: (rewardId) => '.reward-'+rewardId+' .reward-description',
            rewardImage: (rewardId) => '.reward-'+rewardId+' .reward-image',
            active: '.reward-active',
            inactive: '.reward-inactive',
            accepted: '.accepted-reward',
            image: '.reward-image',
            notificationBalloon: '#rewards-notification-balloon'
        };
        this.trade = {
            sessionBoxes: '[id^="box-trade"]:not(#box-trade)'
        };
        this.teams = {
            dialog: '.teams-dialog-box',
            dialogContent: '.teams-dialog-box .box-content',
            container: '.team-container',
            invite: (playerId) => '.team-invite-'+playerId+' button',
            acceptOption: '[id^="opt-accept-teams"]',
            playerProperty: (playerId, propertyKey) => '.team-player-'+playerId+' .property-key-'+propertyKey+' .value'
        };
        this.clans = {
            dialog: '.clan-dialog-box',
            dialogContent: '.clan-dialog-box .box-content',
            container: '.clan-container',
            disbandAction: '.clan-disband-action',
            nameInput: '.clan-name-input',
            submitCreate: '.submit-clan-create',
            playerProperty: (playerId, propertyKey) => '.clan-player-'+playerId+' .property-key-'+propertyKey+' .value'
        };
        this.npc = {
            dialogue: '.type-npc'
        };
        this.trader = {
            buyTab: '.trade-container-buy',
            sellTab: '.trade-container-sell',
            sellOption: '.trade-option-sell',
            buyButton: '.trade-container-buy .trade-action-buy button',
            sellButton: '.trade-container-sell .trade-action-sell button',
            confirmBuy: '.confirm-buy',
            confirmSell: '.confirm-sell'
        };
        this.playerTrade = {
            startTrade: (sessionId) => '.start-trade-'+sessionId+' button',
            acceptYes: '[id^="opt-accept-trade"]',
            container: '.trade-container',
            offerButton: '.trade-action-trade button',
            confirmAttr: '[class*="confirm-"]',
            cancelButton: '.cancel-action'
        };
        this.combat = {
            targetBox: '#box-target',
            skillButton: (skillKey) => '#'+skillKey
        };
    }
}

module.exports.Selectors = new Selectors();
