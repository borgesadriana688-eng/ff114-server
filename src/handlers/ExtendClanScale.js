'use strict';

const { requireAccount } = require('./_shared');
const {
  idOf,
  resolveClanById,
  accountFor,
  memberEntry,
  isManager,
  syncAccountToClan,
  syncCurrentAccount,
  persistAccounts
} = require('./_clanStore');

async function handler(reqObj, ctx) {
  const account = requireAccount(ctx);
  if (!account) return {};
  const clanId = idOf(reqObj && reqObj.clan_id || account.clan_id);
  const uid = idOf(account.uid || account.account_id);
  const resolved = await resolveClanById(clanId);
  if (!resolved || !memberEntry(resolved, uid) || !isManager(resolved, uid)) return {};

  const clan = resolved.clan;
  const currentCapacity = Math.max(Number(clan.capacity) || 50, resolved.memberEntries.length);
  const extendedTimes = Math.max(0, Number(clan.extended_times) || 0) + 1;
  clan.capacity = currentCapacity + 10;
  clan.extended_times = extendedTimes;
  const affected = [];
  for (const member of clan.members || []) {
    const memberAccount = accountFor(resolved, member.account_id || member.uid);
    if (!memberAccount) continue;
    syncAccountToClan(memberAccount, clan, member.member_type);
    affected.push(memberAccount);
  }
  await persistAccounts(affected);
  syncCurrentAccount(account, resolved);
  ctx.savePlayer();
  ctx.logger.info(`[guild] ExtendClanScale clan_id=${clanId} capacity=${clan.capacity} times=${extendedTimes}`);
  return { clan_id: clanId, capacity: clan.capacity, extended_times: extendedTimes };
}

module.exports = {
  endpoint: 'ExtendClanScale',
  reqType: 'CSClanIDReq',
  resType: 'CSExtendClanScaleRes',
  handler
};
