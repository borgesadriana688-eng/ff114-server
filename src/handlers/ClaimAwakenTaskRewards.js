/**
 * ClaimAwakenTaskRewards  (CSClaimAwakenTaskRewardsReq -> CSClaimAwakenTaskRewardsRes)
 *
 * Handles claiming rewards from completed character awakening tasks.
 */

'use strict';

const { requireAccount } = require('./_shared');

function handleClaimAwakenTaskRewards(reqObj, ctx) {
  const account = requireAccount(ctx);
  if (!account) return { awards: { items: [], coins: 0, gems: 0 } };

  return {
    awards: {
      items: [
        {
          id: 801039059, // Awakening fragment / debris
          cnt: 5,
          expire_time: 0,
          left_use_times: -1,
          history_owned_cnt: 5,
          item_status: 1,
          left_expire_time: 0,
          is_new: true,
          acquire_time: Date.now()
        }
      ],
      coins: 500,
      gems: 0,
      exps: 100,
      activeness: 10,
      accelerators: 0
    }
  };
}

module.exports = {
  endpoint: 'ClaimAwakenTaskRewards',
  reqType: 'CSClaimAwakenTaskRewardsReq',
  resType: 'CSClaimAwakenTaskRewardsRes',
  handler: handleClaimAwakenTaskRewards
};
