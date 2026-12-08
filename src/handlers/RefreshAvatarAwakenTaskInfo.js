/**
 * RefreshAvatarAwakenTaskInfo  (CSRefreshAvatarAwakenTaskInfoReq -> CSRefreshAvatarAwakenTaskInfoRes)
 *
 * Handles refreshing character awakening daily missions.
 */

'use strict';

const { requireAccount } = require('./_shared');

function handleRefreshAvatarAwakenTaskInfo(reqObj, ctx) {
  const account = requireAccount(ctx);
  if (!account) return { awaken_task_info: [], refresh_count: 0 };

  const avatarId = (reqObj && reqObj.original_avatar_id) || 102000005;

  return {
    awaken_task_info: [
      {
        account_id: account.uid,
        avatar_id: avatarId,
        task_type: 1,
        data: 100,
        state: 2 // Finished
      }
    ],
    refresh_count: 1
  };
}

module.exports = {
  endpoint: 'RefreshAvatarAwakenTaskInfo',
  reqType: 'CSRefreshAvatarAwakenTaskInfoReq',
  resType: 'CSRefreshAvatarAwakenTaskInfoRes',
  handler: handleRefreshAvatarAwakenTaskInfo
};
