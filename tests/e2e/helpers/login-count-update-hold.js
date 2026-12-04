/**
 *
 * Reldens - Login Count Update Hold
 *
 * Server side e2e endpoints that hold the first login count update of a spec group until the release (restored by the
 * group reset through LiveObjectsOverrides): before the update (the user loaded, its count not raised yet), after it
 * (the count stored, the rest of the game room join not run yet) or at the conditional stored update of the count raise
 * (the count read, not written yet), so a second login of the same user runs in that window.
 *
 */

const { EventEmitter, once } = require('events');
const { LiveObjectsOverrides } = require('./live-objects-overrides');
const { sc } = require('@reldens/utils');

class LoginCountUpdateHold
{

    static AFTER_COUNT_UPDATE_HOLD = 'after';
    static STORED_COUNT_UPDATE_HOLD = 'stored';
    static PATH = '/api/e2e/login-server/held-login-count-update';
    static heldUpdate = {calls: 0};
    static release = new EventEmitter();

    static hold(serverManager, groupKey, holdPoint)
    {
        let usersManager = serverManager.loginManager.usersManager;
        let isStoredUpdateHold = LoginCountUpdateHold.STORED_COUNT_UPDATE_HOLD === holdPoint;
        let target = isStoredUpdateHold ? usersManager.usersRepository : usersManager;
        let methodKey = isStoredUpdateHold ? 'update' : 'updateUserLastLogin';
        let heldMethod = target[methodKey];
        let heldUpdate = {calls: 0};
        LoginCountUpdateHold.heldUpdate = heldUpdate;
        LiveObjectsOverrides.changeProperty(groupKey, target, methodKey, async (...methodArguments) => {
            heldUpdate.calls++;
            let isHeldCall = 1 === heldUpdate.calls;
            if(isHeldCall && LoginCountUpdateHold.AFTER_COUNT_UPDATE_HOLD !== holdPoint){
                await once(LoginCountUpdateHold.release, 'release');
            }
            let result = await heldMethod.apply(target, methodArguments);
            if(isHeldCall && LoginCountUpdateHold.AFTER_COUNT_UPDATE_HOLD === holdPoint){
                await once(LoginCountUpdateHold.release, 'release');
            }
            return result;
        }, false);
        return heldUpdate;
    }

    static registerEndpoints(serverManager)
    {
        let app = serverManager.app;
        app.post(LoginCountUpdateHold.PATH, (request, response) => {
            response.json(LoginCountUpdateHold.hold(
                serverManager,
                sc.get(request.body, 'group', ''),
                String(sc.get(request.body, 'holdPoint', ''))
            ));
        });
        app.get(LoginCountUpdateHold.PATH, (request, response) => {
            response.json(LoginCountUpdateHold.heldUpdate);
        });
        app.post(LoginCountUpdateHold.PATH+'/release', (request, response) => {
            LoginCountUpdateHold.release.emit('release');
            response.json(LoginCountUpdateHold.heldUpdate);
        });
    }

}

module.exports.LoginCountUpdateHold = LoginCountUpdateHold;
