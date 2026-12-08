'use strict';

const { requireAccount } = require('./_shared');
const {
  idOf,
  resolveClanById,
  accountFor,
  memberEntry,
  isManager,
  syncAccountToClan,
  emptyClan,
  syncCurrentAccount,
  persistAccounts
} = require('./_clanStore');

async function handleRemoveClanMember(reqObj, ctx) {
  const account = requireAccount(ctx);
  if (!account) return {};
  const req = reqObj || {};
  const clanId = idOf(req.clan_id || account.clan_id);
  const removee = idOf(req.removee_id);
  const resolved = await resolveClanById(clanId);
  if (!resolved || !removee || removee === idOf(resolved.clan.captain_id) || !isManager(resolved, account.uid)) return {};
  if (!memberEntry(resolved, removee)) return {};

  resolved.clan.members = resolved.memberEntries.filter((member) => idOf(member.account_id || member.uid) !== removee);
  resolved.clan.member_num = resolved.clan.members.length;
  const affected = [];
  for (const member of resolved.clan.members) {
    const memberAccount = accountFor(resolved, member.account_id);
    if (!memberAccount) continue;
    syncAccountToClan(memberAccount, resolved.clan, member.member_type);
    affected.push(memberAccount);
  }
  const removed = accountFor(resolved, removee);
  if (removed) {
    removed.clan = emptyClan();
    removed.clan_id = 0;
    affected.push(removed);
  }
  await persistAccounts(affected);
  syncCurrentAccount(account, resolved);
  ctx.savePlayer();
  ctx.logger.info(`[guild] RemoveClanMember clan_id=${clanId} removee=${removee} members=${resolved.clan.member_num}`);
  return {};
}

module.exports = {
  endpoint: 'RemoveClanMember',
  reqType: 'CSRemoveClanMemberReq',
  resType: 'Empty',
  handler: handleRemoveClanMember
};
