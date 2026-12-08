'use strict';

const { requireAccount } = require('./_shared');
const {
  idOf,
  resolveClanById,
  accountFor,
  memberEntry,
  isManager,
  emptyClan,
  persistAccounts
} = require('./_clanStore');

async function handler(reqObj, ctx) {
  const account = requireAccount(ctx);
  if (!account) return {};
  const clanId = idOf(reqObj && reqObj.clan_id || account.clan_id);
  const resolved = await resolveClanById(clanId);
  const uid = idOf(account.uid || account.account_id);
  if (!resolved || !memberEntry(resolved, uid) || uid !== idOf(resolved.clan.captain_id) || !isManager(resolved, uid)) return {};

  const affected = [];
  for (const member of resolved.clan.members) {
    const memberAccount = accountFor(resolved, member.account_id);
    if (!memberAccount) continue;
    memberAccount.clan = emptyClan();
    memberAccount.clan_id = 0;
    affected.push(memberAccount);
  }
  await persistAccounts(affected);
  account.clan = emptyClan();
  account.clan_id = 0;
  ctx.savePlayer();
  ctx.logger.info(`[guild] DismissClan captain=${uid} clan_id=${clanId} members=${affected.length}`);
  return {};
}

module.exports = {
  endpoint: 'DismissClan',
  reqType: 'CSClanIDReq',
  resType: 'Empty',
  handler
};
