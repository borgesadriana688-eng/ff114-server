/**
 * GetAvatarAwakenTaskInfo  (-> CSGetAvatarAwakenTaskInfoRes)
 *
 * Provides character awakening mission progress and refresh count.
 */

'use strict';

const { requireAccount } = require('./_shared');
const { AWAKENING_PAIRS } = require('../services/characterRoster');

function handleGetAvatarAwakenTaskInfo(reqObj, ctx) {
  const account = requireAccount(ctx);
  if (!account) return { awaken_task_info: [], refresh_count: [] };

  const tasks = [];
  const refreshCounts = [];

  for (const pair of AWAKENING_PAIRS) {
    refreshCounts.push({
      original_avatar_id: pair.original_id,
      refresh_count: 0
    });
    // Add completed awaken tasks (state 2 = finished)
    for (let t = 1; t <= 3; t++) {
      tasks.push({
        account_id: account.uid,
        avatar_id: pair.original_id,
        task_type: t,
        data: 100,
        state: 2 // Finished / Claimed
      });
    }
  }

  return {
    awaken_task_info: tasks,
    refresh_count: refreshCounts
  };
}

module.exports = {
  endpoint: 'GetAvatarAwakenTaskInfo',
  reqType: null,
  resType: 'CSGetAvatarAwakenTaskInfoRes',
  handler: handleGetAvatarAwakenTaskInfo
};
