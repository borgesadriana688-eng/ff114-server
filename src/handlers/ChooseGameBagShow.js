/**
 * ChooseGameBagShow  (CSChooseGameBagShowReq -> CSGetSelectedItemsRes)
 *
 * Handles equipping a backpack / bag skin in the Vault / Collection.
 */

'use strict';

const { requireAccount, buildSelectedItems } = require('./_shared');

function handleChooseGameBagShow(reqObj, ctx) {
  const account = requireAccount(ctx);
  if (!account) return {};

  const bagId = (reqObj && (reqObj.game_bag_id || reqObj.bag_id)) || 0;
  if (!account.selected_items) account.selected_items = {};
  account.selected_items.game_bag_show = bagId;
  ctx.savePlayer();

  ctx.logger.info(`[vault] ChooseGameBagShow uid=${account.uid} bag=${bagId}`);

  return {
    items: buildSelectedItems(account)
  };
}

module.exports = {
  endpoint: 'ChooseGameBagShow',
  reqType: 'CSChooseGameBagShowReq',
  resType: 'CSGetSelectedItemsRes',
  handler: handleChooseGameBagShow
};
