/**
 * ChooseShow  (CSChooseShowReq -> CSGetSelectedItemsRes)
 *
 * Persist the equipped "shows" (showcase weapon / vehicle / display items) onto
 * the account's selected_items, then echo back the full SelectedItems.
 */

'use strict';

const { requireAccount, buildSelectedItems } = require('./_shared');

function handleChooseShow(reqObj, ctx) {
  const account = requireAccount(ctx);
  if (!account) return {};

  const shows = Array.isArray(reqObj && reqObj.shows) ? reqObj.shows.map(Number) : [];

  if (!account.selected_items) account.selected_items = {};
  account.selected_items.shows = shows;
  ctx.savePlayer();

  ctx.logger.info(`[vault] ChooseShow uid=${account.uid} shows=${shows.join(',')}`);

  return {
    items: buildSelectedItems(account)
  };
}

module.exports = {
  endpoint: 'ChooseShow',
  reqType: 'CSChooseShowReq',
  resType: 'CSGetSelectedItemsRes',
  handler: handleChooseShow
};
