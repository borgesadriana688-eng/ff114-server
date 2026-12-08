/**
 * OpenOptionalBundle  (CSOpenOptionalBundleReq -> CSOpenBundleRes)
 *
 * Handles picking an item from an optional bundle (box where user picks 1 of N items).
 */

'use strict';

const { requireAccount } = require('./_shared');

function handleOpenOptionalBundle(reqObj, ctx) {
  const account = requireAccount(ctx);
  if (!account) return {};

  const bundleId = (reqObj && reqObj.item_id) || 0;
  const optionOrder = (reqObj && reqObj.option_order) || 1;
  ctx.logger.info(`[vault] OpenOptionalBundle uid=${account.uid} bundle=${bundleId} option=${optionOrder}`);

  return {
    data: {
      trans_id: Date.now(),
      add_item_list: [
        {
          id: bundleId + optionOrder,
          cnt: 1,
          expire_time: 0,
          left_use_times: -1,
          history_owned_cnt: 1,
          item_status: 1,
          left_expire_time: 0,
          is_new: true,
          acquire_time: Date.now()
        }
      ],
      del_item_list: [
        {
          id: bundleId,
          cnt: 1,
          expire_time: 0,
          left_use_times: 0,
          history_owned_cnt: 1,
          item_status: 0
        }
      ],
      coins_delta: 0,
      gems_delta: 0,
      gop_gems_delta: 0,
      reason: 1,
      sub_reason: 0,
      gop_gems: 0,
      gop_total_topup: 0,
      gop_total_free: 0,
      exchangeAward: [],
      check_bundle: true
    },
    transfer_to_items: []
  };
}

module.exports = {
  endpoint: 'OpenOptionalBundle',
  reqType: 'CSOpenOptionalBundleReq',
  resType: 'CSOpenBundleRes',
  handler: handleOpenOptionalBundle
};
