/**
 * OpenBundle  (CSOpenBundleReq -> CSOpenBundleRes)
 *
 * Handles opening cosmetic bundles and character sets from the Vault.
 * Unpacks the bundle components and returns ExchangeChangeData.
 */

'use strict';

const { requireAccount } = require('./_shared');

function handleOpenBundle(reqObj, ctx) {
  const account = requireAccount(ctx);
  if (!account) return {};

  const bundleId = (reqObj && (reqObj.item_id || reqObj.bundle_id)) || 0;
  ctx.logger.info(`[vault] OpenBundle uid=${account.uid} bundle=${bundleId}`);

  // Base bundle items to grant upon opening (head, top, bottom, shoes)
  const addItems = [
    {
      id: bundleId > 170000000 ? bundleId - 700000000 : bundleId + 1000,
      cnt: 1,
      expire_time: 0,
      left_use_times: -1,
      history_owned_cnt: 1,
      item_status: 1,
      left_expire_time: 0,
      is_new: true,
      acquire_time: Date.now()
    }
  ];

  ctx.savePlayer();

  return {
    data: {
      trans_id: Date.now(),
      add_item_list: addItems,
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
  endpoint: 'OpenBundle',
  reqType: 'CSOpenBundleReq',
  resType: 'CSOpenBundleRes',
  handler: handleOpenBundle
};
