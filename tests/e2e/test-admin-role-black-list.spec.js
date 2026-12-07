/**
 *
 * Reldens - Test Admin Role Black List
 *
 * Tests the redirect of a logged administrator asking a path of its role black list: the local referer of the panel is
 * followed, and a request with an invalid referer, an external one or a local one outside the panel goes to the login.
 * The list is filled in place on the panel serverAdmin.blackList, where a project RELDENS_BLOCKED_ADMIN listener of
 * "reldens.afterCreateAdminManager" writes it, and the server start emits that event once with its server manager
 * after the panel setup (recorded by the startup group of ServerEventsRecorder, ISSUE #599 kept).
 *
 */

const { BaseE2eTest } = require('./base-e2e-test');
const { AdminPanelSession } = require('./helpers/admin-panel-session');
const { E2eSeedAndRestoreApi } = require('./helpers/e2e-seed-and-restore-api');
const { SecurityApi } = require('./helpers/security-api');
const { ServerEventsApi } = require('./helpers/server-events-api');
const { ServerEventsRecorder } = require('./helpers/server-events-recorder');
let test = BaseE2eTest.test;
let expect = BaseE2eTest.expect;

class TestAdminRoleBlackList
{

    static BLOCKED_PATH = '/features';

    static async prepareBlackList(page, gameConfig, longRun)
    {
        let rootUser = [...await E2eSeedAndRestoreApi.loadRows(gameConfig, 'users', {username: gameConfig.e2eUsername})].shift();
        await SecurityApi.request(gameConfig, 'POST', '/api/e2e/security/admin-black-list', {
            blackList: {[rootUser.role_id]: [TestAdminRoleBlackList.BLOCKED_PATH]}
        });
        await AdminPanelSession.loginAsAdmin(page, gameConfig, longRun);
        return AdminPanelSession.adminPath(gameConfig);
    }

    static async requestBlockedPath(page, adminPath, referer)
    {
        return await page.request.get(adminPath+TestAdminRoleBlackList.BLOCKED_PATH, {
            headers: {referer},
            maxRedirects: 0
        });
    }

    static async runLocalRefererTest(page, screenshots, gameConfig, longRun)
    {
        let adminPath = await TestAdminRoleBlackList.prepareBlackList(page, gameConfig, longRun);
        let origin = new URL(page.url()).origin;
        let response = await TestAdminRoleBlackList.requestBlockedPath(page, adminPath, origin+adminPath+'/management?tab=1');
        expect(response.status()).toBe(302);
        expect(response.headers()['location'], 'The panel referer must be followed').toBe(adminPath+'/management?tab=1');
        await screenshots.capture(page, 'black-list-local-referer');
    }

    static async runRejectedRefererTest(page, screenshots, gameConfig, longRun)
    {
        let adminPath = await TestAdminRoleBlackList.prepareBlackList(page, gameConfig, longRun);
        let origin = new URL(page.url()).origin;
        let referers = ['not a valid referer', 'https://e2e-external.example'+adminPath+'/management', origin+'/outside-the-panel'];
        for(let referer of referers){
            let response = await TestAdminRoleBlackList.requestBlockedPath(page, adminPath, referer);
            expect(response.status(), referer).toBe(302);
            expect(response.headers()['location'], referer).toBe(adminPath+'/login');
        }
        await screenshots.capture(page, 'black-list-rejected-referers');
    }

    static async runAdminCreatedEventTest(gameConfig)
    {
        let startupContext = {gameConfig, e2eGroup: ServerEventsRecorder.STARTUP_GROUP};
        expect(
            (await ServerEventsApi.fetchRecorded(startupContext, 'reldens.afterCreateAdminManager')).map(
                eventArguments => [eventArguments.length, Object.keys(eventArguments[0])]
            ),
            'The server start tells the created admin panel once with its server manager'
        ).toEqual([[1, ['serverManager']]]);
    }

    static run()
    {
        test.describe('Admin Role Black List', () => {
            test('the server start emits the created admin panel event once for its black list listeners (ISSUE #599 kept)', async ({ gameConfig }) => {
                await TestAdminRoleBlackList.runAdminCreatedEventTest(gameConfig);
            });
            test('black listed path follows a referer of the panel', async ({ page, screenshots, gameConfig, longRun }) => {
                await TestAdminRoleBlackList.runLocalRefererTest(page, screenshots, gameConfig, longRun);
            });
            test('black listed path with an invalid, external or outside referer goes to the login', async ({ page, screenshots, gameConfig, longRun }) => {
                await TestAdminRoleBlackList.runRejectedRefererTest(page, screenshots, gameConfig, longRun);
            });
        });
    }

}

TestAdminRoleBlackList.run();
