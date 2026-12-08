/**
 * GetAds  (Empty -> CSGetAdvertRes)
 * reference: handle_GetAds @ htpp.py:6064 (empty stub). No dedicated "Ads"
 * message exists in 1.70 protos; resolved best-effort to CSGetAdvertRes (the
 * closest advert-list response). Returns an empty advert list. Ported from
 * ported_3.js.
 */

'use strict';

const { requireAccount } = require('./_shared');
const assets = require('./_adminAssets');
const kallix = require('./_kallixLobbyBanner');

function handleGetAds(reqObj, ctx) {
  if (!requireAccount(ctx)) return {};
  try {
    const baseUrl = assets.publicBaseUrl();
    const items = kallix.adverts(require('../services/visual114').adverts(assets.buildAdverts(baseUrl)), reqObj);
    if (ctx && ctx.logger) ctx.logger.info(`[assets] GetAds -> ${items.length} advert(s)`);
    return { advert_items: items };
  } catch (error) {
    if (ctx && ctx.logger) ctx.logger.warn(`[assets] GetAds: ${error.message}`);
    return { advert_items: kallix.adverts([], reqObj) };
  }
}

module.exports = {
  endpoint: 'GetAds',
  reqType: 'Empty',
  resType: 'CSGetAdvertRes',
  handler: handleGetAds
};
