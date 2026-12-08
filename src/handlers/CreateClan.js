'use strict';
const { requireAccount, nowSecs } = require('./_shared');
const { MEMBER_CAPTAIN, searchClansByName } = require('./_clanStore');

function asString(value, fallback = '') {
  return value == null ? fallback : String(value);
}
function asUint(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : fallback;
}
function normalizedName(value) {
  return String(value || '').trim().replace(/\s+/g, ' ');
}

async function handler(reqObj, ctx) {
  const account = requireAccount(ctx);
  if (!account) return {};
  const req = reqObj || {};
  if (Number(account.clan_id || 0) > 0 || Number(account.clan && (account.clan.id || account.clan.clan_id) || 0) > 0) {
    ctx.logger.info(`[guild] CreateClan already_member uid=${account.uid || account.account_id}`);
    return {};
  }
  const name = normalizedName(req.clan_name);
  if (name.length < 2 || name.length > 32) {
    ctx.logger.warn(`[guild] CreateClan invalid name length=${name.length}`);
    return {};
  }
  const existing = await searchClansByName(name);
  if (existing.some((entry) => String(entry.clan.name || '').toLocaleLowerCase() === name.toLocaleLowerCase())) {
    ctx.logger.info(`[guild] CreateClan duplicate name="${name}"`);
    return {};
  }
  const now = nowSecs();
  const uid = asUint(account.uid || account.account_id, 0);
  const clanId = now * 1000 + (uid % 1000);
  const badgeId = asUint(req.clan_badge_id, 0);
  const member = {
    account_id: uid,
    uid,
    member_type: MEMBER_CAPTAIN,
    join_at: now,
    honor_point: 0,
    race_point: 0,
    last_gain_rp_at: 0
  };
  account.clan = {
    id: clanId,
    clan_id: clanId,
    name,
    captain_id: uid,
    captain_name: String(account.nickname || ''),
    role: 'captain',
    create_at: now,
    clan_level: 1,
    capacity: 50,
    member_num: 1,
    entry_level: asUint(req.entry_level, 0),
    entry_type: asUint(req.entry_type, 0),
    clan_logo: asString(req.clan_logo, badgeId ? String(badgeId) : ''),
    clan_badge_id: badgeId,
    clan_arms: badgeId,
    announcement: asString(req.announcement),
    slogan: asString(req.slogan),
    region: asString(account.region, 'BR'),
    misc: '',
    vice_captains: '',
    honor_point: 0,
    race_point: 0,
    last_gain_rp_at: 0,
    claim_rp_award_at: 0,
    area_id: asUint(req.area_id, 0),
    play_style: asUint(req.play_style, 0),
    entry_rank: asUint(req.entry_rank, 0),
    entry_cs_rank: asUint(req.entry_cs_rank, 0),
    deputy_captain: 0,
    members: [member]
  };
  account.clan_id = clanId;
  ctx.savePlayer();
  ctx.logger.info(`[guild] CreateClan uid=${uid} clan_id=${clanId} name="${name}" captain=${uid}`);
  return { clan_id: clanId, clan_channel_secret: '' };
}
module.exports = {
  endpoint: 'CreateClan',
  reqType: 'CSCreateClanReq',
  resType: 'CSClanIDRes',
  handler
};
