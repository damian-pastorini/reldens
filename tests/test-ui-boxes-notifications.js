/**
 *
 * Reldens - Test UI Boxes Notifications
 *
 * Tests that every UI box emits its own reldens.openUI and reldens.closeUI on the game manager events, once each and
 * with its data (ISSUES #597 and #598 reverted to HEAD, each box emits the events itself): the instructions, settings,
 * UiFactory, UserInterface and player stats boxes emit the box, the open button, the dialog box and container and the
 * UI scene on open, plus the close button on close; the minimap emits the box, its open or close button, the minimap
 * and its box, and emits nothing when the active scene has no minimap. The chat box loads Phaser, so it is not covered
 * here.
 *
 */

const { BaseTest } = require('./base-test');
const { UiBoxesBuilder } = require('./fixtures/ui-boxes-builder');
const { InstructionsUi } = require('../lib/game/client/instructions-ui');
const { SettingsUi } = require('../lib/game/client/settings-ui');
const { UiFactory } = require('../lib/game/client/ui-factory');
const { UserInterface } = require('../lib/game/client/user-interface');
const { MinimapUi } = require('../lib/game/client/minimap-ui');
const { PlayerStatsUi } = require('../lib/users/client/player-stats-ui');
const { GameConst } = require('../lib/game/constants');

class TestUiBoxesNotifications extends BaseTest
{

    constructor(config)
    {
        super(config);
        this.openKeys = ['ui', 'openButton', 'dialogBox', 'dialogContainer', 'uiScene'];
        this.closeKeys = ['ui', 'closeButton', 'openButton', 'dialogBox', 'dialogContainer', 'uiScene'];
        this.openEvent = 'reldens.openUI';
        this.closeEvent = 'reldens.closeUI';
        this.dialogNotifications = [[[this.openEvent, this.openKeys], [this.closeEvent, this.closeKeys]], true];
    }

    clickInstructions()
    {
        let builder = new UiBoxesBuilder();
        let box = new InstructionsUi();
        box.createInstructions({uiX: 0, uiY: 0}, builder.createUiScene());
        return builder.clickOpenAndClose(box, 'instructions-open', '#instructions-close');
    }

    clickSettings()
    {
        let builder = new UiBoxesBuilder();
        let box = new SettingsUi();
        box.createSettings({uiX: 0, uiY: 0}, builder.createUiScene());
        return builder.clickOpenAndClose(box, 'settings-open', '#settings-close');
    }

    clickFactoryBox()
    {
        let builder = new UiBoxesBuilder();
        let box = new UiFactory(builder.createUiScene());
        box.create('equipment', 3, true, true);
        return builder.clickOpenAndClose(box, 'equipment'+GameConst.UI_OPEN, 'equipment'+GameConst.UI_CLOSE);
    }

    clickUserInterface()
    {
        let builder = new UiBoxesBuilder();
        let uiScene = builder.createUiScene();
        let box = new UserInterface(uiScene.gameManager, {id: 'npc'});
        let dialogBox = builder.fetchElement('npc');
        let dialogContainer = builder.fetchElement('npc-ui');
        box.activateOpenButton(dialogBox, dialogContainer, uiScene);
        box.activateCloseButton(dialogBox, dialogContainer, uiScene);
        return builder.clickOpenAndClose(
            box,
            '.'+GameConst.UI_BOX+GameConst.UI_OPEN,
            '.'+GameConst.UI_BOX+GameConst.UI_CLOSE
        );
    }

    clickPlayerStats()
    {
        let builder = new UiBoxesBuilder();
        let listeners = {};
        let uiScene = builder.createUiScene();
        let box = new PlayerStatsUi({
            events: {
                on: (eventName, listener) => Object.assign(listeners, {[eventName]: listener}),
                emit: uiScene.gameManager.events.emit
            }
        });
        box.createPlayerStatsUi();
        listeners['reldens.beforeCreateUiScene'](uiScene);
        return builder.clickOpenAndClose(box, 'player-stats-open', 'player-stats-close');
    }

    clickMinimap(hasMinimap)
    {
        let builder = new UiBoxesBuilder();
        if(!hasMinimap){
            builder.minimap = false;
        }
        let box = new MinimapUi();
        box.createMinimap({uiX: 0, uiY: 0}, builder.createUiScene());
        return builder.clickOpenAndClose(box, 'minimap-open', 'minimap-close');
    }

    async testEveryDialogBoxEmitsItsOpenAndClose()
    {
        await this.test('the instructions, settings, UiFactory, UserInterface and player stats boxes emit their reldens.openUI and reldens.closeUI once each with their data (ISSUES #597 and #598 reverted)', async () => {
            this.assert.deepStrictEqual(
                [
                    this.clickInstructions(),
                    this.clickSettings(),
                    this.clickFactoryBox(),
                    this.clickUserInterface(),
                    this.clickPlayerStats()
                ],
                new Array(5).fill(this.dialogNotifications)
            );
        });
    }

    async testTheMinimapEmitsItsOpenAndClose()
    {
        await this.test('the minimap emits its reldens.openUI and reldens.closeUI once each with its data, and nothing without a minimap (ISSUES #597 and #598 reverted)', async () => {
            this.assert.deepStrictEqual(
                [this.clickMinimap(true), this.clickMinimap(false)],
                [
                    [
                        [
                            [this.openEvent, ['ui', 'openButton', 'minimap', 'box']],
                            [this.closeEvent, ['ui', 'closeButton', 'minimap', 'box']]
                        ],
                        true
                    ],
                    [[], true]
                ]
            );
        });
    }

}

module.exports.TestUiBoxesNotifications = TestUiBoxesNotifications;
