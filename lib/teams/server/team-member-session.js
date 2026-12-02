/**
 *
 * Reldens - TeamMemberSession
 *
 * Reads the session of a team member as a server knows it (the stored login count and the membership ID of a member
 * playing here, of its live changing room record for this team: a pending arrival or a scene change whose membership the
 * team still holds, or of its entry on another server, in that order; the team owner for an empty player ID, like a
 * disband) and tells when a received
 * leave belongs to an older one: a leave of another membership than the one known here (the member left and joined the
 * team again meanwhile) or of an older login, so a late leave never removes a newer membership or login of the player.
 * The membership a received leave ends here is the one it names, unless it is the membership held here for that player:
 * that one ends only when the leave is applied (an ignored older login keeps it), and for an unknown team it ends too.
 *
 */

const { sc } = require('@reldens/utils');

/**
 * @typedef {import('./team').Team} Team
 *
 * @typedef {Object} MemberSession
 * @property {number} loginCount
 * @property {string} membershipId
 */
class TeamMemberSession
{

    /**
     * @param {Team} team
     * @param {string} playerId
     * @param {Object} payload
     * @param {Object<string, Object>} changingRoomPlayers
     * @returns {string}
     */
    static fetchStaleLeaveReason(team, playerId, payload, changingRoomPlayers)
    {
        let session = this.fetchSession(team, playerId, changingRoomPlayers);
        let sentMembershipId = String(sc.get(payload, 'membershipId', ''));
        let reason = '';
        if(sc.isValidInteger(Number(sc.get(payload, 'loginCount', 0)), 1, session.loginCount - 1)){
            reason = 'Team leave of an older login than the one known here, ignored.';
        }
        if('' !== sentMembershipId && -1 === ['', sentMembershipId].indexOf(session.membershipId)){
            reason = 'Team leave of a membership already ended here, ignored.';
        }
        return reason;
    }

    /**
     * @param {Team|boolean} team
     * @param {string} playerId
     * @param {Object} payload
     * @param {Object<string, Object>} changingRoomPlayers
     * @returns {string}
     */
    static fetchEndedMembershipId(team, playerId, payload, changingRoomPlayers)
    {
        let sentMembershipId = String(sc.get(payload, 'membershipId', ''));
        let endedMembershipId = '';
        if(!team || sentMembershipId !== this.fetchSession(team, playerId, changingRoomPlayers).membershipId){
            endedMembershipId = sentMembershipId;
        }
        return endedMembershipId;
    }

    /**
     * @param {Team} team
     * @param {string} playerId
     * @param {Object<string, Object>} [changingRoomPlayers]
     * @returns {MemberSession}
     */
    static fetchSession(team, playerId, changingRoomPlayers = {})
    {
        let memberId = '' === String(playerId) ? String(team.owner.player_id) : String(playerId);
        let session = {
            loginCount: sc.get(sc.get(team.remotePlayers, memberId, {}), 'loginCount', 0),
            membershipId: sc.get(sc.get(team.remotePlayers, memberId, {}), 'membershipId', '')
        };
        let changingRoomRecord = sc.get(changingRoomPlayers, memberId, false);
        if(this.isLiveChangingRoomRecord(team, memberId, changingRoomRecord)){
            session = {
                loginCount: sc.get(changingRoomRecord, 'loginCount', 0),
                membershipId: sc.get(changingRoomRecord, 'membershipId', '')
            };
        }
        if(sc.hasOwn(team.players, memberId)){
            session = {
                loginCount: sc.get(team.players[memberId], 'loginCount', 0),
                membershipId: sc.get(team.membershipIds, memberId, '')
            };
        }
        return {loginCount: Number(session.loginCount), membershipId: String(session.membershipId)};
    }

    /**
     * @param {Team} team
     * @param {string} playerId
     * @param {Object|boolean} changingRoomRecord
     * @returns {boolean}
     */
    static isLiveChangingRoomRecord(team, playerId, changingRoomRecord)
    {
        return Boolean(changingRoomRecord)
            && team.owner.player_id === changingRoomRecord.teamId
            && sc.get(team.membershipIds, playerId, '') === sc.get(changingRoomRecord, 'membershipId', '');
    }

}

module.exports.TeamMemberSession = TeamMemberSession;
