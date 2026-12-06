/**
 *
 * Reldens - ScoresUpdater
 *
 * Updates player scores in the database including total score, kill counts, and kill details. An existing score row
 * is updated only while it still holds the read values (its id and counters), so a row deleted by a scores reset or
 * changed by another server is never written back with stale totals; the caller reads it again and retries. Only a
 * total not saved gives false: a kill detail row not created after the total was saved is logged and the saved total
 * is returned, so the caller never retries a kill already added to the total. With the scores period reset enabled, an
 * updated row is kept only while no pending reset claims it (created up to the claimed scores id) and it still exists,
 * so an update read before a reset claim and saved after it, whose points that reset deletes, is not saved and the
 * caller retries it on a new row.
 *
 */

const { RepositoriesExtension } = require('./repositories-extension');
const { ScoresResetClaim } = require('./scores-reset-claim');
const { Logger, sc } = require('@reldens/utils');

/**
 * @typedef {import('../../users/server/player').Player} Player
 */
class ScoresUpdater extends RepositoriesExtension
{

    /**
     * @param {Object} props
     */
    constructor(props)
    {
        super();
        /** @type {boolean} */
        this.isReady = this.assignRepositories(props);
    }

    /**
     * @param {Object} scoreData
     * @param {Object|boolean} previousScore
     * @param {Player} attacker
     * @param {number} obtainedScore
     * @param {Object} props
     * @param {boolean} isResetEnabled
     * @returns {Promise<Object|boolean>}
     */
    async updatePlayerScores(scoreData, previousScore, attacker, obtainedScore, props, isResetEnabled)
    {
        if(!this.scoresRepository || !this.scoresDetailRepository){
            return false;
        }
        let savedScore = await this.saveScore(scoreData, previousScore, isResetEnabled);
        if(!savedScore){
            return false;
        }
        let scoreDetail = await this.scoresDetailRepository.create({
            player_id: attacker.player_id,
            obtained_score: obtainedScore,
            kill_time: sc.formatDate(new Date()),
            kill_player_id: props.killPlayerId || null,
            kill_npc_id: props.killNpcId || null,
        });
        if(!scoreDetail){
            Logger.error('Score detail not saved, the saved score total is kept.', attacker.player_id, obtainedScore);
        }
        return scoreDetail || savedScore;
    }

    /**
     * @param {Object} scoreData
     * @param {Object|boolean} previousScore
     * @param {boolean} isResetEnabled
     * @returns {Promise<Object|boolean>}
     */
    async saveScore(scoreData, previousScore, isResetEnabled)
    {
        if(!previousScore){
            return await this.scoresRepository.create(scoreData);
        }
        let isUpdated = 0 < Number(await this.scoresRepository.update(
            {
                id: previousScore.id,
                total_score: previousScore.total_score,
                players_kills_count: previousScore.players_kills_count,
                npcs_kills_count: previousScore.npcs_kills_count
            },
            scoreData
        ));
        if(!isUpdated || !isResetEnabled){
            return isUpdated;
        }
        let pendingClaim = await ScoresResetClaim.loadPending(this.dataServer.getEntity('config'));
        if(Number.isInteger(pendingClaim.scoresMaxId) && Number(previousScore.id) <= pendingClaim.scoresMaxId){
            return false;
        }
        return Boolean(await this.scoresRepository.loadOneBy('id', previousScore.id));
    }
}

module.exports.ScoresUpdater = ScoresUpdater;
