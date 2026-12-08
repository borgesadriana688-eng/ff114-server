'use strict';

const { accountToBasic } = require('./_shared');

function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : fallback;
}

function clanOf(account) {
  return account && account.clan && Number(account.clan.id || account.clan.clan_id) > 0
    ? account.clan
    : null;
}

function memberIds(clan) {
  return Array.isArray(clan && clan.members) ? clan.members : [];
}

function clanInfoFromAccount(account) {
  const clan = clanOf(account);
  if (!clan) return null;
  const uid = num(account.uid || account.account_id, 0);
  const clanId = num(clan.id || clan.clan_id, 0);
  const members = memberIds(clan);
  const captainId = num(clan.captain_id || uid, uid);
  return {
    clan_id: clanId,
    clan_name: String(clan.name || 'Clan'),
    create_at: num(clan.create_at, 0),
    captain_id: captainId,
    clan_level: num(clan.clan_level, 1),
    capacity: Math.max(num(clan.capacity, 50), members.length),
    member_num: Math.max(num(clan.member_num, 0), members.length),
    entry_level: num(clan.entry_level, 0),
    entry_type: num(clan.entry_type, 0),
    clan_logo: String(clan.clan_logo || ''),
    announcement: String(clan.announcement || ''),
    slogan: String(clan.slogan || ''),
    region: String(clan.region || account.region || 'BR'),
    misc: String(clan.misc || ''),
    vice_captains: String(clan.vice_captains || ''),
    honor_point: num(clan.honor_point, 0),
    race_point: num(clan.race_point, 0),
    last_gain_rp_at: num(clan.last_gain_rp_at, 0),
    claim_rp_award_at: num(clan.claim_rp_award_at, 0),
    area_id: num(clan.area_id, 0),
    play_style: num(clan.play_style, 0),
    entry_rank: num(clan.entry_rank, 0),
    deputy_captain: num(clan.deputy_captain, 0),
    clan_arms: num(clan.clan_arms || clan.clan_badge_id, 0),
    clan_badge_id: num(clan.clan_badge_id || clan.clan_arms, 0),
    unlocked_clan_badge_infos: Array.isArray(clan.unlocked_clan_badge_infos)
      ? clan.unlocked_clan_badge_infos
      : Array.isArray(clan.unlock_clan_badge_info) ? clan.unlock_clan_badge_info : [],
    entry_cs_rank: num(clan.entry_cs_rank, 0)
  };
}

function basicMember(account, clan, member) {
  const basic = accountToBasic(account);
  const memberType = member && typeof member === 'object' ? num(member.member_type, 1) : 1;
  basic.clan_name = String((clan && clan.name) || basic.clan_name || '');
  basic.role = memberType;
  return {
    basic_info: basic,
    clan_id: num(clan.id || clan.clan_id, 0),
    member_type: memberType,
    join_at: num(member && typeof member === 'object' ? member.join_at : clan.create_at, num(clan.create_at, 0)),
    region: String(account.region || clan.region || 'BR'),
    honor_point: num(member && typeof member === 'object' ? member.honor_point : clan.honor_point, 0),
    race_point: num(member && typeof member === 'object' ? member.race_point : clan.race_point, 0),
    last_gain_rp_at: num(member && typeof member === 'object' ? member.last_gain_rp_at : clan.last_gain_rp_at, 0)
  };
}

module.exports = { clanOf, memberIds, clanInfoFromAccount, basicMember };
