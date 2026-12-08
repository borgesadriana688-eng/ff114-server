/**
 * LoginGetAccountInfo (CSLoginGetAccountInfoReq -> CSLoginGetAccountInfoRes) [public]
 *
 * New in OB50 (1.114.1). Returns account-specific login info including championship
 * blacklist status, activity/advert descriptors, ranking tips AB test config,
 * and gameplay feedback questions.
 */

'use strict';
const kallix = require('./_kallixLobbyBanner');

function handler(reqObj, ctx) {
  ctx.logger.info(`[login] LoginGetAccountInfo lang=${reqObj.language || ''} platform=${reqObj.platform || 0}`);
  const assets = require('./_adminAssets');
  const visual = require('../services/visual114');
  return {
    championship_is_in_blacklist: false,
    activity_res: { activity_descs: kallix.activities([], reqObj) },
    // APK callback @28F0334/+0x10 -> ProcessCDNAd @28F0358 replaces
    // the whole CDN dictionary, including adverts previously sent at login.
    advert_res: { advert_items: kallix.adverts(visual.adverts(assets.buildAdverts(assets.publicBaseUrl())), reqObj) },
    ranking_tips_ab_test_desc: {
      region: 'BR',
      start_timestamp: 0,
      end_timestamp: 0,
      category_ids: [],
      show_rules_id: 0,
      group_id: 0
    },
    gameplay_feedback_descs: []
  };
}

module.exports = {
  endpoint: 'LoginGetAccountInfo',
  reqType: 'CSLoginGetAccountInfoReq',
  resType: 'CSLoginGetAccountInfoRes',
  handler
};
