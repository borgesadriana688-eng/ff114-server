'use strict';

const { getRepo } = require('../db/repo');
const { requireAccount, nowSecs } = require('./_shared');
const {
  idOf,
  resolveClanById,
  accountFor,
  memberEntry,
  isManager,
  invitationsOf,
  persistAccounts
} = require('./_clanStore');

async function handler(reqObj, ctx) {
  const inviter = requireAccount(ctx);
  if (!inviter) return {};
  const clanId = idOf(inviter.clan_id);
  const inviteeId = idOf(reqObj && reqObj.invitee_id);
  const resolved = await resolveClanById(clanId);
  const inviterId = idOf(inviter.uid || inviter.account_id);
  if (!resolved || !inviteeId || !memberEntry(resolved, inviterId) || !isManager(resolved, inviterId)) return {};
  if (resolved.memberEntries.some((entry) => idOf(entry.account_id || entry.uid) === inviteeId)) return {};
  if (resolved.memberEntries.length >= Number(resolved.clan.capacity || 50)) return {};

  const invitee = accountFor(resolved, inviteeId) || await getRepo().getById(inviteeId);
  if (!invitee || idOf(invitee.clan_id) > 0) return {};
  const invitations = invitationsOf(invitee).filter((entry) => idOf(entry.clan_id) !== clanId);
  invitations.push({ clan_id: clanId, inviter_id: inviterId, invited_at: nowSecs(), status: 0 });
  invitee.clan_invitations = invitations;
  await persistAccounts([invitee]);
  ctx.savePlayer();
  ctx.logger.info(`[guild] InviteToClan inviter=${inviterId} invitee=${inviteeId} clan_id=${clanId}`);
  return {};
}

module.exports = {
  endpoint: 'InviteToClan',
  reqType: 'CSInviteToClanReq',
  resType: 'Empty',
  handler
};
