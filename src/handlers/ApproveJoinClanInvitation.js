'use strict';

const { getRepo } = require('../db/repo');
const { requireAccount, nowSecs } = require('./_shared');
const {
  MEMBER_NORMAL,
  idOf,
  resolveClanById,
  accountFor,
  invitationsOf,
  syncAccountToClan,
  persistAccounts
} = require('./_clanStore');

async function handler(reqObj, ctx) {
  const account = requireAccount(ctx);
  if (!account) return { clan_channel_secret: '' };
  if (idOf(account.clan_id) > 0) return { clan_channel_secret: '' };
  const req = reqObj || {};
  const clanId = idOf(req.clan_id);
  const inviterId = idOf(req.inviter_id);
  const pending = invitationsOf(account);
  const invitation = pending.find((entry) => idOf(entry.clan_id) === clanId
    && (!inviterId || idOf(entry.inviter_id) === inviterId));
  const resolved = await resolveClanById(clanId);
  if (!resolved || !invitation) return { clan_channel_secret: '' };
  if (resolved.memberEntries.length >= Number(resolved.clan.capacity || 50)) return { clan_channel_secret: '' };

  const applicantId = idOf(account.uid || account.account_id);
  resolved.clan.members = resolved.memberEntries.concat({
    account_id: applicantId,
    uid: applicantId,
    member_type: MEMBER_NORMAL,
    join_at: nowSecs(),
    honor_point: 0,
    race_point: 0,
    last_gain_rp_at: 0
  });
  resolved.clan.member_num = resolved.clan.members.length;
  account.clan_invitations = pending.filter((entry) => idOf(entry.clan_id) !== clanId);

  const affected = [account];
  for (const member of resolved.clan.members) {
    const memberAccount = accountFor(resolved, member.account_id)
      || (idOf(member.account_id) === applicantId ? account : null);
    if (!memberAccount) continue;
    syncAccountToClan(memberAccount, resolved.clan, member.member_type);
    affected.push(memberAccount);
  }
  await persistAccounts(affected);
  ctx.savePlayer();
  ctx.logger.info(`[guild] ApproveJoinClanInvitation clan_id=${clanId} invitee=${applicantId} members=${resolved.clan.member_num}`);
  return { clan_channel_secret: '' };
}

module.exports = {
  endpoint: 'ApproveJoinClanInvitation',
  reqType: 'CSProcessInviteToClanReq',
  resType: 'CSProcessInviteToClanRes',
  handler
};
