'use strict';

const { requireAccount, nowSecs } = require('./_shared');
const {
  idOf,
  resolveClanById,
  applicationsOf,
  persistAccounts
} = require('./_clanStore');

async function handler(reqObj, ctx) {
  const account = requireAccount(ctx);
  if (!account) return {};
  if (idOf(account.clan_id) > 0) return {};
  const clanId = idOf(reqObj && reqObj.clan_id);
  const resolved = await resolveClanById(clanId);
  if (!resolved) return {};
  if (resolved.memberEntries.length >= Number(resolved.clan.capacity || 50)) return {};

  const applicantId = idOf(account.uid || account.account_id);
  const applications = applicationsOf(resolved.clan).filter((entry) => idOf(entry.account_id || entry.uid) !== applicantId);
  applications.push({ account_id: applicantId, uid: applicantId, requested_at: nowSecs(), status: 0 });
  resolved.clan.applications = applications;
  resolved.owner.clan = resolved.clan;
  await persistAccounts([resolved.owner]);
  ctx.savePlayer();
  ctx.logger.info(`[guild] RequestJoinClan applicant=${applicantId} clan_id=${clanId}`);
  return {};
}

module.exports = {
  endpoint: 'RequestJoinClan',
  reqType: 'CSJoinClanReq',
  resType: 'Empty',
  handler
};
