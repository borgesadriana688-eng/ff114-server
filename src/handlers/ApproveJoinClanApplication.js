'use strict';

const { getRepo } = require('../db/repo');
const { requireAccount } = require('./_shared');
const {
  MEMBER_NORMAL,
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
  const req = reqObj || {};
  const clanId = idOf(req.clan_id || account.clan_id);
  const applicantId = idOf(req.applicant_id);
  const resolved = await resolveClanById(clanId);
  if (!resolved || !applicantId || !isManager(resolved, account.uid)) return {};

  const applicant = accountFor(resolved, applicantId) || await getRepo().getById(applicantId);
  if (!applicant || (applicant.clan_id && idOf(applicant.clan_id) !== clanId)) return {};
  if (memberEntry(resolved, applicantId)) return {};
  if (resolved.memberEntries.length >= Number(resolved.clan.capacity || 50)) return {};

  const now = Math.floor(Date.now() / 1000);
  resolved.clan.members = resolved.memberEntries.concat({
    account_id: applicantId,
    uid: applicantId,
    member_type: MEMBER_NORMAL,
    join_at: now,
    honor_point: 0,
    race_point: 0,
    last_gain_rp_at: 0
  });
  resolved.clan.applications = Array.isArray(resolved.clan.applications)
    ? resolved.clan.applications.filter((entry) => idOf(entry.account_id || entry.uid) !== applicantId)
    : [];
  resolved.clan.member_num = resolved.clan.members.length;

  const affected = [];
  for (const member of resolved.clan.members) {
    const memberAccount = accountFor(resolved, member.account_id)
      || (Number(member.account_id) === applicantId ? applicant : null);
    if (!memberAccount) continue;
    syncAccountToClan(memberAccount, resolved.clan, member.member_type);
    affected.push(memberAccount);
  }
  await persistAccounts(affected);
  syncCurrentAccount(account, resolved);
  ctx.savePlayer();
  ctx.logger.info(`[guild] ApproveJoinClanApplication clan_id=${clanId} applicant=${applicantId} members=${resolved.clan.member_num}`);
  return {};
}

module.exports = {
  endpoint: 'ApproveJoinClanApplication',
  reqType: 'CSProcessJoinClanReq',
  resType: 'Empty',
  handler
};
