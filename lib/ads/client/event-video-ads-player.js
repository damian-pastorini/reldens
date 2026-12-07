/**
 *
 * Reldens - EventVideoAdsPlayer
 *
 * Plays the event video ads of one ads provider the same way for every provider: each ad listens its event key, a new
 * ad is refused while another one is requested or plays (the request reserves the player until its end, failure or a
 * refused or rejected request, which is logged), the play waits for the played ads list of the joined room (retried
 * every awaitAdsTime) and an ad already played is not played again unless it is a replay ad. Every request is its own
 * copy of the ad, given to the provider, which only requests the video from its SDK (requestVideoAd) and reports here
 * its start and its end or failure: the game audio is muted on the start and restored on the end, and the AD_STARTED,
 * AD_ENDED and AD_FAILED messages are sent to the active room. A provider whose SDK callbacks belong to one request
 * (CrazyGames) reports that request, and a callback of a request that is not the requested one (already ended) changes
 * nothing and is logged. A start or end the SDK reports without a request (an ad the SDK plays by itself) still mutes
 * or restores the audio and marks the ad playing or ended, but sends no message, it is only logged.
 *
 */

const { AdsConst } = require('../constants');
const { Logger, sc } = require('@reldens/utils');

/**
 * @typedef {import('../../game/client/game-manager').GameManager} GameManager
 *
 * @typedef {Object} EventVideoAdsPlayerProps
 * @property {GameManager} [gameManager] - The game manager instance
 * @property {string} [providerLabel] - The provider name used in the logs
 * @property {number} [awaitAdsTime] - The wait in milliseconds between the tries while the played ads list is missing
 * @property {Function} [requestVideoAd] - The provider SDK video request, resolves false when nothing was requested
 */
class EventVideoAdsPlayer
{

    /**
     * @param {EventVideoAdsPlayerProps} props
     */
    constructor(props)
    {
        /** @type {GameManager|false} */
        this.gameManager = sc.get(props, 'gameManager', false);
        /** @type {string} */
        this.providerLabel = sc.get(props, 'providerLabel', '');
        /** @type {number} */
        this.awaitAdsTime = sc.get(props, 'awaitAdsTime', AdsConst.AWAIT_ADS_TIME);
        /** @type {Function|false} */
        this.requestVideoAd = sc.get(props, 'requestVideoAd', false);
        /** @type {boolean} */
        this.isPlayingAd = false;
        /** @type {Object|false} */
        this.requestedAd = false;
    }

    /**
     * @param {Object} activeAd
     * @returns {boolean}
     */
    listenAdEvent(activeAd)
    {
        let eventKey = sc.get(activeAd, 'eventKey', false);
        if(!eventKey){
            Logger.warning(this.providerLabel+' - Missing event key.', activeAd);
            return false;
        }
        this.gameManager.events.on(eventKey, async () => await this.play(activeAd));
        return true;
    }

    /**
     * @param {Object} activeAd
     * @returns {Promise<boolean>}
     */
    async play(activeAd)
    {
        if(this.isPlayingAd || this.requestedAd){
            Logger.info(this.providerLabel+' - Another ad is been played.');
            return false;
        }
        let playedAds = this.gameManager.getFeature('ads').playedAds;
        if(null === playedAds){
            setTimeout(() => this.play(activeAd), this.awaitAdsTime);
            return false;
        }
        if(sc.get(playedAds, activeAd.id, false) && !activeAd.replay){
            Logger.info(this.providerLabel+' - Ad already played.', activeAd);
            return false;
        }
        let adRequest = Object.assign({}, activeAd);
        this.requestedAd = adRequest;
        let isRequested = false;
        try {
            isRequested = await this.requestVideoAd(adRequest);
        } catch(error){
            Logger.error(this.providerLabel+' - Video ad request failed.', error);
        }
        if(!isRequested && adRequest === this.requestedAd){
            this.requestedAd = false;
        }
        return isRequested;
    }

    /**
     * @param {Object|boolean} [reportedAd]
     * @returns {Promise<boolean>}
     */
    async startRequestedAd(reportedAd = false)
    {
        if(reportedAd && reportedAd !== this.requestedAd){
            Logger.info(this.providerLabel+' - Ad-started callback of an ad request already ended.', reportedAd.id);
            return false;
        }
        this.isPlayingAd = true;
        await this.gameManager.audioManager.changeMuteState(true, true);
        if(!this.requestedAd){
            Logger.info(this.providerLabel+' - Ad started without a requested ad.');
            return false;
        }
        Logger.info(this.providerLabel+' - Ad-started callback.', (new Date()).getTime());
        return this.sendAdMessage({act: AdsConst.ACTIONS.AD_STARTED, ads_id: this.requestedAd.id});
    }

    /**
     * @param {Object} adMessage
     * @param {Object|boolean} [reportedAd]
     * @returns {Promise<boolean>}
     */
    async endRequestedAd(adMessage, reportedAd = false)
    {
        if(reportedAd && reportedAd !== this.requestedAd){
            Logger.info(this.providerLabel+' - Ad-ended callback of an ad request already ended.', reportedAd.id);
            return false;
        }
        this.isPlayingAd = false;
        let endedAd = this.requestedAd;
        this.requestedAd = false;
        await this.gameManager.audioManager.changeMuteState(false, false);
        if(!endedAd){
            Logger.info(this.providerLabel+' - Ad ended without a requested ad.', adMessage);
            return false;
        }
        Logger.info(this.providerLabel+' - Ad-ended callback.', adMessage, (new Date()).getTime());
        adMessage.ads_id = endedAd.id;
        return this.sendAdMessage(adMessage);
    }

    /**
     * @param {Object} adMessage
     * @returns {boolean}
     */
    sendAdMessage(adMessage)
    {
        let roomEvents = this.gameManager.activeRoomEvents;
        if(!roomEvents){
            Logger.warning(this.providerLabel+' - RoomEvents undefined to send an Ad Video message.');
            return false;
        }
        return roomEvents.send(adMessage);
    }

}

module.exports.EventVideoAdsPlayer = EventVideoAdsPlayer;
