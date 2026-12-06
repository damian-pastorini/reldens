/**
 *
 * Reldens - Test Ui Init Shown Events
 *
 * Tests that a dialog shown by a server UI message (RoomEvents.initUi) tells it once through
 * reldens.initUiShown (GameManager.notifyInitUiShown, recorded by ClientEventsRecorder, ISSUE #613): the town NPC
 * dialog shown by its interaction emits it once with its box, container, message and UI scene and no reldens.openUI
 * (it has no open button), and a second interaction while it is open (a content update, synced on
 * reldens.initUiAfter) emits it no more; a keepCurrentDisplay message on the closed dialog and a message for an unknown
 * box emit nothing, a keepCurrentDisplay message on a dialog never shown shows it and emits it once, and the closed
 * dialog shown again by the server emits it once more (the page calls initUi with those messages, no lib message sends
 * keepCurrentDisplay); the team invite, clan invite and trade request boxes of the invited player and the trade box of
 * the starter emit it once each, and the trade opened in the shown request box emits nothing.
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { ClientEventsRecorder } = require('./helpers/client-events-recorder');
const { TeamSteps } = require('./helpers/team-steps');
const { ClanSteps } = require('./helpers/clan-steps');
const { TradeSteps } = require('./helpers/trade-steps');
const { NpcDialogSteps } = require('./helpers/npc-dialog-steps');
const { Phaser } = require('./helpers/phaser');
const { TimeConstants } = require('./helpers/time-constants');
const { TeamsConst } = require('../../lib/teams/constants');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestUiInitShownEvents
{

    static INIT_UI_SHOWN_EVENT = 'reldens.initUiShown';
    static INIT_UI_AFTER_EVENT = 'reldens.initUiAfter';
    static RECORDED_EVENTS = ['reldens.openUI', 'reldens.initUiShown', 'reldens.initUiAfter'];
    static MISSING_UI_ID = 'e2e-missing-ui';
    static INIT_UI_KEYS = ['dialogContainer', 'props', 'uiBox', 'uiScene'];

    static async fetchInitUiShown(page)
    {
        return (await ClientEventsRecorder.fetchRecorded(page, TestUiInitShownEvents.INIT_UI_SHOWN_EVENT)).map(
            eventArguments => [
                eventArguments.length,
                ...eventArguments.map(
                    uiEventData => [Object.keys(uiEventData).sort(), uiEventData.dialogContainer, uiEventData.props]
                )
            ]
        );
    }

    static async expectInitUiShown(page, uiIds, message)
    {
        await expect.poll(
            async () => TestUiInitShownEvents.fetchInitUiShown(page),
            {message, timeout: TimeConstants.UI_OPEN}
        ).toEqual(uiIds.map(uiId => [1, [TestUiInitShownEvents.INIT_UI_KEYS, 'id:box-'+uiId, 'id:'+uiId]]));
    }

    static async runObjectDialogShownTest(context)
    {
        let dialogOpen = await NpcDialogSteps.openDialogRecording(context, TestUiInitShownEvents.RECORDED_EVENTS);
        let page = dialogOpen.player.page;
        let dialogId = (await dialogOpen.npc.dialog.getAttribute('id')).replace('box-', '');
        await TestUiInitShownEvents.expectInitUiShown(
            page,
            [dialogId],
            'The object dialog shown by the server tells it once with its box, container, message and UI scene'
        );
        expect(
            await ClientEventsRecorder.fetchRecorded(page, 'reldens.openUI'),
            'The object dialog shown by the server tells no open, it has no open button'
        ).toEqual([]);
        expect(
            await Phaser.triggerObjectInteraction(page, dialogOpen.npc.npcKey),
            'The interaction is sent again'
        ).toBe(true);
        await expect.poll(
            async () => (
                await ClientEventsRecorder.fetchRecorded(page, TestUiInitShownEvents.INIT_UI_AFTER_EVENT)
            ).length,
            {message: 'The second interaction updates the open object dialog', timeout: TimeConstants.SERVER_RESPONSE}
        ).toBe(2);
        await TestUiInitShownEvents.expectInitUiShown(
            page,
            [dialogId],
            'The content update of the open object dialog tells no new show'
        );
    }

    static async fetchNeverShownDialogId(page)
    {
        return await page.evaluate(() => Object.keys(window.reldens.gameEngine.uiScene.elementsUi).filter(
            (uiId) => window.reldens.activeRoomEvents.objectsUi[uiId]
                && '' === window.reldens.gameDom.getElement('#box-'+uiId)?.style.display
        ).shift() || '');
    }

    static async runKeepCurrentDisplayTest(context)
    {
        let dialogOpen = await NpcDialogSteps.openDialogRecording(context, TestUiInitShownEvents.RECORDED_EVENTS);
        let page = dialogOpen.player.page;
        let npc = dialogOpen.npc;
        let dialogId = (await npc.dialog.getAttribute('id')).replace('box-', '');
        await npc.dialog.locator('.box-close').click();
        await expect(npc.dialog, 'The close button hides the object dialog').toHaveCount(0);
        await page.evaluate(
            (propsList) => propsList.map(props => window.reldens.activeRoomEvents.initUi(props)),
            [{id: dialogId, keepCurrentDisplay: true}, {id: TestUiInitShownEvents.MISSING_UI_ID}]
        );
        await expect(npc.dialog, 'A keepCurrentDisplay message keeps the closed dialog hidden').toHaveCount(0);
        await TestUiInitShownEvents.expectInitUiShown(
            page,
            [dialogId],
            'A keepCurrentDisplay message on the closed dialog and a message for an unknown box tell no show'
        );
        let neverShownId = await TestUiInitShownEvents.fetchNeverShownDialogId(page);
        expect(neverShownId, 'The town has an object dialog never shown').not.toBe('');
        await page.evaluate(
            (props) => window.reldens.activeRoomEvents.initUi(props),
            {id: neverShownId, keepCurrentDisplay: true}
        );
        await expect(page.locator('#box-'+neverShownId), 'A keepCurrentDisplay message shows a never shown dialog')
            .toBeVisible({timeout: TimeConstants.UI_OPEN});
        expect(await Phaser.triggerObjectInteraction(page, npc.npcKey), 'The interaction is sent again').toBe(true);
        await expect(page.locator('#box-'+dialogId), 'The closed object dialog opens again')
            .toBeVisible({timeout: TimeConstants.UI_OPEN});
        await TestUiInitShownEvents.expectInitUiShown(
            page,
            [dialogId, neverShownId, dialogId],
            'The never shown dialog and the closed dialog shown again tell their show once each'
        );
    }

    static async runFeatureDialogsShownTest(context)
    {
        let players = await TradeSteps.enterPlayers(context, 2);
        let owner = players.shift();
        let member = players.shift();
        await ClientEventsRecorder.start(owner.page, [TestUiInitShownEvents.INIT_UI_SHOWN_EVENT]);
        await ClientEventsRecorder.start(member.page, [TestUiInitShownEvents.INIT_UI_SHOWN_EVENT]);
        let memberUiIds = [TeamsConst.KEY+owner.playerId];
        await TeamSteps.invite(owner, member);
        await TestUiInitShownEvents.expectInitUiShown(member.page, memberUiIds, 'The team invite box is shown once');
        await ClanSteps.preserveClanRows(context.gameConfig, context.e2eGroup, [owner, member]);
        await ClanSteps.createClan(owner, 'E2eUiClan'+Date.now());
        await ClanSteps.invite(owner, member);
        memberUiIds.push(TeamsConst.CLAN_KEY);
        await TestUiInitShownEvents.expectInitUiShown(member.page, memberUiIds, 'The clan invite box is shown once');
        await TradeSteps.open(owner, member);
        memberUiIds.push('trade'+owner.sessionId);
        await TestUiInitShownEvents.expectInitUiShown(
            member.page,
            memberUiIds,
            'The trade request box is shown once and the trade opened in it tells no new show'
        );
        await TestUiInitShownEvents.expectInitUiShown(
            owner.page,
            ['trade'+member.sessionId],
            'The trade box of the starter is shown once, the clan creation shows nothing through initUi'
        );
    }

    static run()
    {
        test.describe('UI Init Shown Events', () => {
            test('an object dialog shown by the server tells it once through initUiShown, never through openUI, and its content update tells nothing (ISSUE #613)', async ({ page, gameConfig, e2eGroup, longRun }) => {
                await TestUiInitShownEvents.runObjectDialogShownTest({page, gameConfig, e2eGroup, longRun});
            });
            test('a keepCurrentDisplay UI message keeps a closed dialog hidden and shows a never shown one, an unknown box shows nothing (ISSUE #613)', async ({ page, gameConfig, e2eGroup, longRun }) => {
                await TestUiInitShownEvents.runKeepCurrentDisplayTest({page, gameConfig, e2eGroup, longRun});
            });
            test('the team invite, clan invite and trade boxes shown by initUi tell it once each and the trade update tells nothing (ISSUE #613)', async ({ page, secondPage, gameConfig, e2eGroup, longRun }) => {
                await TestUiInitShownEvents.runFeatureDialogsShownTest(
                    {page, secondPage, gameConfig, e2eGroup, longRun}
                );
            });
        });
    }

}

TestUiInitShownEvents.run();
