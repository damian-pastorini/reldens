/**
 *
 * Reldens - Test Ui Open Close Events
 *
 * Tests that every UI box opened and closed by its buttons tells it once: the chat, settings, instructions and player
 * stats boxes, the UiFactory inventory, the UserInterface scores and the minimap each emit reldens.openUI and
 * reldens.closeUI themselves once per click, with one argument holding their own data keys and buttons (recorded by
 * ClientEventsRecorder, ISSUES #597 and #598 reverted to HEAD); the same for the UserInterface teams box of a formed team
 * (on its owner page) and the clan box; the town NPC dialog (an object dialog, opened by the server with no open
 * button) emits reldens.closeUI once with its data (a null open button) when closed by its button and once when the
 * server close message of an interaction sent out of reach closes it (its server show is in
 * test-ui-init-shown-events.spec.js, ISSUE #613).
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { ClientEventsRecorder } = require('./helpers/client-events-recorder');
const { TeamSteps } = require('./helpers/team-steps');
const { NpcDialogSteps } = require('./helpers/npc-dialog-steps');
const { MovementScenario } = require('./helpers/movement-scenario');
const { Phaser } = require('./helpers/phaser');
const { Login } = require('./helpers/login');
const { TimeConstants } = require('./helpers/time-constants');
const { Selectors } = require('./selectors');
const { TeamsConst } = require('../../lib/teams/constants');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestUiOpenCloseEvents
{

    static UI_EVENTS = ['reldens.openUI', 'reldens.closeUI'];
    static DIALOG_KEYS = ['dialogBox', 'dialogContainer', 'openButton', 'ui', 'uiScene'];
    static UI_BOXES = [
        {
            openSelector: Selectors.hud.chatOpen,
            closeSelector: Selectors.hud.chatClose,
            openId: 'chat-open',
            closeId: 'chat-close'
        },
        {
            openSelector: Selectors.hud.settingsOpen,
            closeSelector: Selectors.hud.settingsClose,
            openId: 'settings-open',
            closeId: 'settings-close'
        },
        {
            openSelector: Selectors.hud.instructionsOpen,
            closeSelector: Selectors.hud.instructionsClose,
            openId: 'instructions-open',
            closeId: 'instructions-close'
        },
        {
            openSelector: Selectors.hud.playerStatsOpen,
            closeSelector: Selectors.hud.playerStatsClose,
            openId: 'player-stats-open',
            closeId: 'player-stats-close'
        },
        {
            openSelector: Selectors.hud.inventoryOpen,
            closeSelector: Selectors.hud.inventoryClose,
            openId: 'inventory-open',
            closeId: 'inventory-close'
        },
        {
            openSelector: Selectors.hud.scoresOpen,
            closeSelector: Selectors.hud.scoresClose,
            openId: 'box-open-scores',
            closeId: 'box-close-scores'
        },
        {
            openSelector: Selectors.hud.minimapOpen,
            closeSelector: Selectors.hud.minimapClose,
            openId: 'minimap-open',
            closeId: 'minimap-close',
            openKeys: ['box', 'minimap', 'openButton', 'ui'],
            closeKeys: ['box', 'closeButton', 'minimap', 'ui'],
            closeButtons: ['id:minimap-close']
        }
    ].map(uiBox => TestUiOpenCloseEvents.withDefaultKeys(uiBox));

    static withDefaultKeys(uiBox)
    {
        return Object.assign({
            openKeys: TestUiOpenCloseEvents.DIALOG_KEYS,
            closeKeys: ['closeButton', ...TestUiOpenCloseEvents.DIALOG_KEYS],
            closeButtons: ['id:'+uiBox.openId, 'id:'+uiBox.closeId]
        }, uiBox);
    }

    static featureBox(uiKey, openSelector)
    {
        return TestUiOpenCloseEvents.withDefaultKeys({
            openSelector,
            closeSelector: '#box-close-'+uiKey,
            openId: 'box-open-'+uiKey,
            closeId: 'box-close-'+uiKey
        });
    }

    static async fetchUiEvents(page)
    {
        let uiEvents = [];
        for(let eventName of TestUiOpenCloseEvents.UI_EVENTS){
            uiEvents.push((await ClientEventsRecorder.fetchRecorded(page, eventName)).map(eventArguments => [
                eventArguments.length,
                Object.keys(eventArguments[0]).sort(),
                ['openButton', 'closeButton'].filter(buttonKey => buttonKey in eventArguments[0]).map(
                    buttonKey => eventArguments[0][buttonKey]
                )
            ]));
        }
        return uiEvents;
    }

    static async openAndClose(page, uiBox)
    {
        for(let buttonSelector of [uiBox.openSelector, uiBox.closeSelector]){
            await page.locator(buttonSelector).waitFor({state: 'visible', timeout: TimeConstants.UI_OPEN});
            await page.click(buttonSelector);
        }
    }

    static async runUiEventsTest(page, gameConfig, longRun)
    {
        await Login.loginRootPlayer(page, gameConfig, longRun);
        await page.waitForFunction(
            () => Boolean(window.reldens.getActiveScene().minimap?.minimapCamera),
            null,
            {timeout: TimeConstants.SCENE_LOAD}
        );
        await ClientEventsRecorder.start(page, TestUiOpenCloseEvents.UI_EVENTS);
        for(let uiBox of TestUiOpenCloseEvents.UI_BOXES){
            await TestUiOpenCloseEvents.expectBoxEvents(page, uiBox);
        }
    }

    static async expectBoxEvents(page, uiBox)
    {
        await ClientEventsRecorder.clear(page);
        await TestUiOpenCloseEvents.openAndClose(page, uiBox);
        await TestUiOpenCloseEvents.expectUiEvents(
            page,
            [[[1, uiBox.openKeys, ['id:'+uiBox.openId]]], [[1, uiBox.closeKeys, uiBox.closeButtons]]],
            'The '+uiBox.openId+' box tells its open and its close once each with its data keys and buttons'
        );
    }

    static async expectUiEvents(page, expectedUiEvents, message)
    {
        await expect.poll(
            async () => TestUiOpenCloseEvents.fetchUiEvents(page),
            {message, timeout: TimeConstants.UI_OPEN}
        ).toEqual(expectedUiEvents);
    }

    static async runTeamAndClanBoxesTest(context)
    {
        let players = await TeamSteps.enterPlayers(context, 2);
        let owner = players.shift();
        await TeamSteps.formTeam(context.gameConfig, owner, players);
        await ClientEventsRecorder.start(owner.page, TestUiOpenCloseEvents.UI_EVENTS);
        await TestUiOpenCloseEvents.expectBoxEvents(
            owner.page,
            TestUiOpenCloseEvents.featureBox(TeamsConst.KEY+owner.playerId, Selectors.hud.teamsOpen)
        );
        await TestUiOpenCloseEvents.expectBoxEvents(
            owner.page,
            TestUiOpenCloseEvents.featureBox(TeamsConst.CLAN_KEY, Selectors.hud.clanOpen)
        );
    }

    static async runObjectDialogCloseTest(context)
    {
        let dialogOpen = await NpcDialogSteps.openDialogRecording(context, TestUiOpenCloseEvents.UI_EVENTS);
        let page = dialogOpen.player.page;
        let npc = dialogOpen.npc;
        let closeId = (await npc.dialog.getAttribute('id')).replace('box-', 'box-close-');
        let closeEvents = [[], [[1, ['closeButton', ...TestUiOpenCloseEvents.DIALOG_KEYS], [null, 'id:'+closeId]]]];
        await ClientEventsRecorder.clear(page);
        await npc.dialog.locator('.box-close').click();
        await TestUiOpenCloseEvents.expectUiEvents(
            page,
            closeEvents,
            'The object dialog closed by its button tells its close once with its data and no open button'
        );
        expect(await Phaser.triggerObjectInteraction(page, npc.npcKey), 'The interaction is sent again').toBe(true);
        await expect(npc.dialog, 'The object dialog opens again').toBeVisible({timeout: TimeConstants.UI_OPEN});
        await ClientEventsRecorder.clear(page);
        await MovementScenario.placePlayerOnReturnPoint(page, MovementScenario.createWalkContext(
            context.gameConfig,
            Login.TOWN_ROOM_NAME,
            dialogOpen.player.playerName,
            context.longRun
        ));
        expect(await Phaser.triggerObjectInteraction(page, npc.npcKey), 'The far interaction is sent').toBe(true);
        await expect(npc.dialog, 'The server close message closes the object dialog')
            .toHaveCount(0, {timeout: TimeConstants.SERVER_RESPONSE});
        await TestUiOpenCloseEvents.expectUiEvents(
            page,
            closeEvents,
            'The object dialog closed by the server close message tells its close once with its data'
        );
    }

    static run()
    {
        test.describe('UI Open Close Events', () => {
            test('every UI box opened and closed by its buttons tells its open and its close once each (ISSUES #597 and #598)', async ({ page, gameConfig, longRun }) => {
                await TestUiOpenCloseEvents.runUiEventsTest(page, gameConfig, longRun);
            });
            test('the teams and clan boxes opened and closed by their buttons tell their open and their close once each (ISSUES #597 and #598)', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestUiOpenCloseEvents.runTeamAndClanBoxesTest({page, secondPage, gameConfig, e2eGroup, longRun});
            });
            test('an object dialog closed by its button and by the server close message tells its close once each (ISSUE #598)', async ({ page, gameConfig, e2eGroup, longRun }) => {
                await TestUiOpenCloseEvents.runObjectDialogCloseTest({page, gameConfig, e2eGroup, longRun});
            });
        });
    }

}

TestUiOpenCloseEvents.run();
