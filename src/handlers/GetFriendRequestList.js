/**
 * GetFriendRequestList  (-> AccountInfoBasicBundleRes)
 * reference: get_friend_request_list @ htpp.py:6947 — return AccountInfoBasic
 * for every uid in the caller's pending `requests` list. Ported from ported_0.js.
 */

'use strict';

const { getRepo } = require('../db/repo');
const { requireAccount, buildAccountInfoBasic } = require('./_shared');

async function handleGetFriendRequestList(reqObj, ctx) {
  const account = requireAccount(ctx);
  if (!account) return {};

  const reqUids = await getRepo().getRequestIds(account.uid);
  const infos = (await getRepo().getByIds(reqUids)).map((other) => buildAccountInfoBasic(other));
  ctx.logger.info(`[ported_0] GetFriendRequestList uid=${account.uid} count=${infos.length}`);
  return { basic_info: { infos }, friend_request_info: { friend_request_stats: infos.map(info => ({ friend_id: info.account_id, is_read: false })) } };
}

module.exports = {
  endpoint: 'GetFriendRequestList',
  reqType: 'Empty',
  resType: 'AccountFriendRequestInfoBasicRes',
  handler: handleGetFriendRequestList
};
