'use strict';

const p = require('./pending114');
const {getRepo} = require('../db/repo');
const {buildAccountInfoBasic} = require('../handlers/_shared');
const {iconFor} = require('./externalIcons114');

// Bounded fan-out is a local service policy, not a constant from the client.
function batchIds(values) {
  if (!Array.isArray(values) || values.length > 128) p.fail('Lista de identificadores inválida');
  return [...new Set(values.map(p.uid))];
}

async function accounts(request, ctx) {
  const ids = batchIds(request.account_ids || []);
  const caller = p.uid(ctx.account?.uid || ctx.account?.account_id);
  if (!ids.length) return {account_info_basic:[]};
  const rows = await getRepo().getByIds(ids);
  const byId = new Map(rows.map(a => [Number(a.uid || a.account_id),a]));
  return {account_info_basic:ids.flatMap(id => {
    const a = byId.get(id);
    if (!a) return [];
    const basic = buildAccountInfoBasic(a), icon = iconFor(a,caller), clan = a.clan || {};
    return [{...basic, region:a.region || '', external_id:'', external_icon:icon.external_icon,
      external_icon_info:icon, account_prefers:{...a.account_prefers},
      // Authentication/provider identifiers are not needed to render the public card.
      external_name:a.account_prefers?.hide_personal_info && id !== caller ? '' : basic.external_name,
      title:a.selected_items?.title || 0,
      clan_id:clan.id || clan.clan_id || a.clan_id || 0,
      clan_badge_id:clan.clan_badge_id || clan.clan_arms || 0,
      clan_frame_id:clan.frame_id || 0,
      custom_clan_badge:clan.custom_badge || '', use_custom_clan_badge:!!clan.use_custom_badge}];
  })};
}

async function clans(request) {
  const ids = batchIds(request.clan_ids || []);
  if (!ids.length) return {infos:[]};
  // One repository scan for the whole batch, rather than one scan per guild.
  const rows = await getRepo().listAccountsWithClans();
  const groups = new Map();
  for (const account of rows) {
    const id = Number(account.clan?.id || account.clan?.clan_id || account.clan_id || 0);
    if (!groups.has(id)) groups.set(id,[]);
    groups.get(id).push(account);
  }
  return {infos:ids.flatMap(id => {
    const members = groups.get(id) || [];
    // An orphaned clan_id alone is not a guild record. Prefer the recorded captain's
    // current copy over a member's stale copy; selection must not depend on row order.
    const candidates = members.filter(a => Number(a.clan?.id || a.clan?.clan_id) === id);
    candidates.sort((a,b) => Number(Number(b.clan.captain_id) === Number(b.uid || b.account_id)) -
      Number(Number(a.clan.captain_id) === Number(a.uid || a.account_id)) ||
      Number(a.uid || a.account_id) - Number(b.uid || b.account_id));
    const owner = candidates[0];
    if (!owner) return [];
    const clan = owner.clan;
    const memberSet = new Set(members.map(a => Number(a.uid || a.account_id)));
    // The account's current membership is authoritative; departed/deleted accounts
    // in an old copied roster must not inflate the count.
    const info = {clan_id:id,clan_name:String(clan.name || clan.clan_name || ''),member_num:memberSet.size};
    // Native optional fields are copied only when backed by persisted guild state.
    for (const key of ['create_at','captain_id','clan_level','capacity','entry_level','entry_type',
      'clan_logo','announcement','slogan','region','misc','vice_captains','honor_point','race_point',
      'last_gain_rp_at','claim_rp_award_at','area_id','play_style','entry_rank','deputy_captain',
      'clan_arms','clan_badge_id','unlocked_clan_badge_infos','entry_cs_rank',
      'total_activeness','weekly_activeness','pre_clan_level','week_id',
      'last_buy_promo_time','frame_id','custom_badge','use_custom_badge','last_modify_announce_at',
      'serial_inactive_num','is_certification','best_title','history_badge_id','guild_weekly_info',
      'privilege_expire_at','privilege_claimed','equipped_title','guild_war_banned',
      'guild_tournament_banned','guild_war_hacker_punishment']) {
      if (clan[key] !== undefined && clan[key] !== null) info[key] = clan[key];
    }
    return [info];
  })};
}

module.exports = {accounts,clans,batchIds};
