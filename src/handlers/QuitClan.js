'use strict';

const { requireAccount } = require('./_shared');
const {
  idOf,
  resolveClanById,
  accountFor,
  memberEntry,
  syncAccountToClan,
  emptyClan,
  persistAccounts
} = require('./_clanStore');

async function handler(reqObj, ctx) {
  const account = requireAccount(ctx);
  if (!account) return {};
  const req = reqObj || {};
  const clanId = idOf(req.clan_id || account.clan_id);
  const resolved = await resolveClanById(clanId);
  const uid = idOf(account.uid || account.account_id);
  if (!resolved || !memberEntry(resolved, uid)) return {};

  const isCaptain = uid === idOf(resolved.clan.captain_id);
  const affected = [];
  if (isCaptain) {
    for (const member of resolved.clan.members) {
      const memberAccount = accountFor(resolved, member.account_id);
      if (!memberAccount) continue;
      memberAccount.clan = emptyClan();
      memberAccount.clan_id = 0;
      affected.push(memberAccount);
    }
    account.clan = emptyClan();
    account.clan_id = 0;
    affected.push(account);
    ctx.logger.info(`[guild] QuitClan captain dissolved clan_id=${clanId}`);
  } else {
    resolved.clan.members = resolved.memberEntries.filter((member) => idOf(member.account_id || member.uid) !== uid);
    resolved.clan.member_num = resolved.clan.members.length;
    for (const member of resolved.clan.members) {
      const memberAccount = accountFor(resolved, member.account_id);
      if (!memberAccount) continue;
      syncAccountToClan(memberAccount, resolved.clan, member.member_type);
      affected.push(memberAccount);
    }
    account.clan = emptyClan();
    account.clan_id = 0;
    affected.push(account);
    ctx.logger.info(`[guild] QuitClan uid=${uid} clan_id=${clanId} members=${resolved.clan.member_num}`);
  }
  await persistAccounts(affected);
  ctx.savePlayer();
  return {};
}

module.exports = {
  endpoint: 'QuitClan',
  reqType: 'CSQuitClanReq',
  resType: 'Empty',
  handler
};
