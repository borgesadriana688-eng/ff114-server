'use strict';

const { requireAccount } = require('./_shared');
const {
  idOf,
  resolveClanById,
  searchClansByName,
  accountFor,
  memberEntry,
  syncAccountToClan,
  syncCurrentAccount,
  persistAccounts
} = require('./_clanStore');

async function handler(reqObj, ctx) {
  const account = requireAccount(ctx);
  if (!account) return {};
  const req = reqObj || {};
  const clanId = idOf(req.clan_id || account.clan_id);
  const uid = idOf(account.uid || account.account_id);
  const resolved = await resolveClanById(clanId);
  if (!resolved || !memberEntry(resolved, uid) || uid !== idOf(resolved.clan.captain_id)) return {};

  const name = String(req.clan_name || '').trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 32) return {};
  const duplicates = await searchClansByName(name);
  if (duplicates.some((entry) => idOf(entry.clan.id || entry.clan.clan_id) !== clanId
    && String(entry.clan.name || '').toLocaleLowerCase() === name.toLocaleLowerCase())) return {};

  resolved.clan.name = name;
  resolved.clan.captain_id = uid;
  resolved.clan.captain_name = String(account.nickname || '');
  resolved.clan.member_num = resolved.memberEntries.length;
  const affected = [];
  for (const member of resolved.clan.members) {
    const memberAccount = accountFor(resolved, member.account_id);
    if (!memberAccount) continue;
    syncAccountToClan(memberAccount, resolved.clan, member.member_type);
    affected.push(memberAccount);
  }
  await persistAccounts(affected);
  syncCurrentAccount(account, resolved);
  ctx.savePlayer();
  ctx.logger.info(`[guild] ModifyClanName clan_id=${clanId} name="${name}"`);
  return {};
}

module.exports = {
  endpoint: 'ModifyClanName',
  reqType: 'CSModifyClanNameReq',
  resType: 'Empty',
  handler
};
