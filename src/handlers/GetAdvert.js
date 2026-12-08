/**
 * GetAdvert  (CSGetAdvertReq -> CSGetAdvertRes)  [resolved from null in manifest]
 *
 * Ported verbatim from ported_4.js (handleGetAdvert).
 * reference get_advert @ htpp.py:4449 returns empty body (no adverts).
 */

'use strict';

const assets = require('./_adminAssets');
const kallix = require('./_kallixLobbyBanner');

function handler(reqObj, ctx) {
  try {
    const baseUrl = assets.publicBaseUrl();
    const items = kallix.adverts(require('../services/visual114').adverts(assets.buildAdverts(baseUrl)), reqObj);
    if (ctx && ctx.logger) ctx.logger.info(`[assets] GetAdvert -> ${items.length} advert(s)`);
    return { advert_items: items };
  } catch (error) {
    if (ctx && ctx.logger) ctx.logger.warn(`[assets] GetAdvert: ${error.message}`);
    return { advert_items: kallix.adverts([], reqObj) };
  }
}

module.exports = {
  endpoint: 'GetAdvert',
  reqType: 'CSGetAdvertReq',
  resType: 'CSGetAdvertRes',
  handler
};
