/**
 * LoginGetDesc  (CSLoginDescReq -> LoginDescRes)  [public, LoginGet* handshake]
 *
 * Returns the login-description blob the client needs to finish loading into the
 * lobby (adverts, switches, activity/gacha/ranking/store configs, ...).
 *
 * Previously this shipped the pre-serialized protocol/LoginDescRes.bin verbatim
 * (~130 KB, generated from original_to_read/gen_logindescres.py). That gave no
 * control over events. It now returns an editable plain object from
 * _loginDescData.js — trimmed to one representative entry per repeated field —
 * and lets the router encode it against LoginDescRes. Add/remove entries in the
 * data module to control adverts, activities, gacha banners, store tabs, etc.
 */

'use strict';

const loginDesc = require('./_loginDescData');
const kallix = require('./_kallixLobbyBanner');

function handler(reqObj, ctx) {
  if (ctx && ctx.logger) ctx.logger.info('[login] LoginGetDesc -> LoginDescRes (Kallix LobbyAds)');
  const visual = require('../services/visual114');
  const assets = require('./_adminAssets');
  return { ...loginDesc,
    gacha_res: require('../services/commerce114').desc(),
    advert_res: { advert_items: kallix.adverts(visual.adverts(assets.buildAdverts(assets.publicBaseUrl())), reqObj) },
    activity_res: { ...loginDesc.activity_res, activity_descs: kallix.activities(loginDesc.activity_res && loginDesc.activity_res.activity_descs, reqObj) },
    ranking_res: visual.season(require('./GetCurOrRecentRankingConfig').handler({}, ctx)),
    cs_ranking_res: visual.season(require('./GetCurOrRecentCSRankingConfig').handler({}, ctx)) };
}

module.exports = {
  endpoint: 'LoginGetDesc',
  reqType: 'CSLoginDescReq',
  resType: 'wing114.proto_LoginDescRes',
  handler
};
