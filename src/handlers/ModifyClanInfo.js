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

function numberOr(value, current) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : current;
}

function textOr(value, current, max) {
  if (value == null) return current;
  return String(value).trim().slice(0, max);
}

async function handler(reqObj, ctx) {
  const account = requireAccount(ctx);
  if (!account) return {};
  const req = reqObj || {};
  const clanId = idOf(req.clan_id || account.clan_id);
  const uid = idOf(account.uid || account.account_id);
  const resolved = await resolveClanById(clanId);
  if (!resolved || !memberEntry(resolved, uid) || !isManager(resolved, uid)) return {};

  const clan = resolved.clan;
  clan.announcement = textOr(req.announcement, String(clan.announcement || ''), 256);
  clan.slogan = textOr(req.slogan, String(clan.slogan || ''), 128);
  if (req.entry_type != null) clan.entry_type = numberOr(req.entry_type, clan.entry_type || 0);
  if (req.area_id != null) clan.area_id = numberOr(req.area_id, clan.area_id || 0);
  if (req.play_style != null) clan.play_style = numberOr(req.play_style, clan.play_style || 0);
  if (req.entry_level != null) clan.entry_level = numberOr(req.entry_level, clan.entry_level || 0);
  if (req.entry_rank != null) clan.entry_rank = numberOr(req.entry_rank, clan.entry_rank || 0);
  if (req.entry_cs_rank != null) clan.entry_cs_rank = numberOr(req.entry_cs_rank, clan.entry_cs_rank || 0);
  if (req.clan_badge_id != null) {
    clan.clan_badge_id = numberOr(req.clan_badge_id, clan.clan_badge_id || 0);
    clan.clan_arms = clan.clan_badge_id;
    clan.clan_logo = String(clan.clan_badge_id || '');
  }
  clan.member_num = Array.isArray(clan.members) ? clan.members.length : 0;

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
  ctx.logger.info(`[guild] ModifyClanInfo clan_id=${clan.id} name="${clan.name}"`);
  return {};
}

module.exports = {
  endpoint: 'ModifyClanInfo',
  reqType: 'CSModifyClanInfoReq',
  resType: 'Empty',
  handler
};
