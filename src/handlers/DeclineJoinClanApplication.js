'use strict';

const { requireAccount } = require('./_shared');
const {
  idOf,
  resolveClanById,
  applicationsOf,
  memberEntry,
  isManager,
  persistAccounts,
  syncCurrentAccount
} = require('./_clanStore');

async function handler(reqObj, ctx) {
  const account = requireAccount(ctx);
  if (!account) return {};
  const req = reqObj || {};
  const clanId = idOf(req.clan_id || account.clan_id);
  const applicantId = idOf(req.applicant_id);
  const resolved = await resolveClanById(clanId);
  const uid = idOf(account.uid || account.account_id);
  if (!resolved || !applicantId || !memberEntry(resolved, uid) || !isManager(resolved, uid)) return {};
  resolved.clan.applications = applicationsOf(resolved.clan)
    .filter((entry) => idOf(entry.account_id || entry.uid) !== applicantId);
  await persistAccounts([resolved.owner]);
  syncCurrentAccount(account, resolved);
  ctx.savePlayer();
  ctx.logger.info(`[guild] DeclineJoinClanApplication clan_id=${clanId} applicant=${applicantId}`);
  return {};
}

module.exports = {
  endpoint: 'DeclineJoinClanApplication',
  reqType: 'CSProcessJoinClanReq',
  resType: 'Empty',
  handler
};
