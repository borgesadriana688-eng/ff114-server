/**
 * Shared handler helpers + constants.
 *
 * Consolidates every common helper that previously lived (and was duplicated,
 * with slight variations) across login.js and ported_*.js. Endpoint modules
 * `require('./_shared')` and use these instead of re-declaring their own.
 *
 * Duplicated helpers were reconciled into a single SUPERSET that preserves every
 * field any caller relied on:
 *   - buildSelectedItems: union of the ported_0 / ported_2 / ported_9 variants
 *     (keeps shows + emotes from ported_0, and the loadouts->{loadout_id} mapping
 *     from ported_2; loadouts/emotes/shows are only emitted when present, so
 *     callers that never set them are unaffected �?" proto3 drops empty defaults).
 *   - buildAccountInfoBasic (ported_0) and accountToBasic (ported_8) are KEPT as
 *     separate functions: they target the same proto but were tuned differently
 *     (role/external_type derivation), so both are preserved verbatim.
 *   - buildAvatarProfile (ported_9) and mapProfileToAvatarProfile (ported_7) are
 *     likewise preserved separately (different unlocked_level / equiped_skills
 *     handling).
 */

'use strict';
const rankPresentation = require('../services/rankPresentation114');
const { BR_SEASON } = require('../services/rankSeasons');
const { RELEASE_VERSION } = require('../services/clientRelease');

const crypto = require('crypto');
const config = require('../../config/default');
const { getBadgeFields, getEffectiveRole, getDisplayBadge } = require('../verified');
const rankModel = require('../db/rank');

// Native profile ShowBrRankInfo reads AccountInfoBasic.peak_rank_pos (+0xB4),
// independently of ranking_leaderboard_pos on the outer response. Publish the
// same qualified position as the ranked screen; max-tier is not a position.
function rankPositions(acc) {
  const uid = Number(acc.uid || acc.account_id);
  if (!uid) return { peak_rank_pos: 0, cs_peak_rank_pos: 0 };
  const boards = require('../services/rankLeaderboard');
  return {
    peak_rank_pos: boards.current().peakPosition(uid),
    cs_peak_rank_pos: boards.current('cs').peakPosition(uid)
  };
}

// --- constants -------------------------------------------------------------

const DEFAULT_REGION = 'ME';
const TOKEN_TTL = 28800; // seconds (8h), matches reference MajorLoginRes.ttl
const ANGELICAL_BANNER_ID = 901000276;
const ANGELICAL_AVATAR_HEAD_PIC = 902000306;

/**
 * MantAcm os cosmActicos angelicais opcionais.
 *
 * `admin_cosmetics` concede os itens no cofre; nAoo altera a seleAAoo atual do
 * jogador. A troca efetiva acontece somente quando ChooseBanner/ChooseHeadPic
 * recebe uma escolha explA-cita. Se uma seleAAoo angelical ficou persistida de
 * uma versAoo antiga e a concessAoo foi removida, limpamos somente esse valor
 * para que o perfil nAoo continue exibindo o item sem autorizaAAoo.
 */
function applyAdminCosmetics(acc) {
  if (!acc) return false;
  const cosmetics = acc.admin_cosmetics || {};
  const selected = acc.selected_items || {};
  let changed = false;

  if (!cosmetics.angelical_banner && Number(selected.banner_id) === ANGELICAL_BANNER_ID) {
    selected.banner_id = 0;
    changed = true;
  }
  if (!cosmetics.angelical_avatar && Number(selected.head_pic) === ANGELICAL_AVATAR_HEAD_PIC) {
    selected.head_pic = 0;
    changed = true;
  }

  if (changed) acc.selected_items = selected;
  return changed;
}

// --- time / id helpers -----------------------------------------------------

function nowSecs() {
  return Math.floor(Date.now() / 1000);
}

function nowMs() {
  return Date.now();
}

function newToken() {
  return crypto.randomBytes(24).toString('hex');
}

function randInt(n) {
  return Math.floor(Math.random() * n);
}

// --- request / transport helpers -------------------------------------------

function serverUrl(ctx) {
  // Explicit override wins (e.g. behind a proxy / fixed public URL).
  if (config.protocol && config.protocol.serverUrl) return config.protocol.serverUrl;
  // Otherwise derive from the host the client connected on, but swap the port to
  // the MAIN server's port. This redirects the client off the login server
  // (3001) onto the main server (3002) after MajorLogin, and is also correct for
  // GetLoginData (which runs on main and points its log URLs at main).
  const rawHost = (ctx.req.headers.host || '').trim();
  if (!rawHost) return '';
  const hostNoPort = rawHost.replace(/:\d+$/, '');
  const mainPort = (config.ports && config.ports.main) || 3002;
  return `http://${hostNoPort}:${mainPort}`;
}

/**
 * requireAccount(ctx): return the authenticated player document, or null when
 * the request had no/invalid Bearer token. The router has already resolved and
 * attached ctx.account; handlers on authed endpoints can rely on it being set,
 * but should still guard defensively (returning {} yields a benign empty res).
 */
function requireAccount(ctx) {
  return ctx && ctx.account ? ctx.account : null;
}

// --- response builders -----------------------------------------------------

function accountLikes(acc) {
  const value = Number(acc && (acc.likes ?? acc.like_count ?? 0));
  const base = Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0;
  const uid = Number(acc && (acc.uid || acc.account_id));
  return Math.min(0xffffffff,base + (Number.isSafeInteger(uid) && uid>0 ? require('../services/pending114').current().likeCount(uid) : 0));
}

/**
 * Build a `SelectedItems` plain object from an account's stored selected_items.
 * Superset of the previous per-file variants:
 *   - scalar + scalar-array fields (avatar_id/skin_color/banner_id/head_pic/
 *     clothes/slots/shows) always emitted,
 *   - loadouts mapped from a flat id array onto repeated tcp.LoadoutInfo
 *     ({loadout_id}) �?" only when present,
 *   - emotes ({emotes:[...]}) only when present.
 * loadouts/emotes are only included when the store actually holds them, so this
 * never mis-decodes for callers that keep them empty.
 */
function buildSelectedItems(acc) {
  applyAdminCosmetics(acc);
  const si = (acc && acc.selected_items) || {};
  const out = {
    avatar_id: si.avatar_id || 0,
    skin_color: si.skin_color || 0,
    banner_id: si.banner_id || 0,
    head_pic: si.head_pic || 0,
    clothes: Array.isArray(si.clothes) ? si.clothes : [],
    slots: Array.isArray(si.slots) ? si.slots : [],
    shows: Array.isArray(si.shows) ? si.shows : [],
    game_bag_show: si.game_bag_show || 0,
    pin_id: si.pin_id || 0,
    pve_primary_weapon_skin: si.pve_primary_weapon_skin || 0,
    collection_actions: Array.isArray(si.collection_actions) ? si.collection_actions.slice() : [],
    collection_skill_skins: Array.isArray(si.collection_skill_skins) ? si.collection_skill_skins.slice() : [],
    load_out_v2: si.load_out_v2 || 0,
    super_emote: si.super_emote || 0,
    avatar_frame: si.avatar_frame || 0,
    title: si.title || 0,
    loading_card: si.loading_card || 0,
    final_shots: Array.isArray(si.final_shots) ? si.final_shots.slice() : [],
    quick_msg_settings: si.quick_msg_settings
  };
  if (Array.isArray(si.loadouts) && si.loadouts.length) {
    // SelectedItems.loadouts is List<LoadoutInfo> in 1.114.1. The panel
    // stores flat IDs; client requests can persist the full message.
    out.loadouts = si.loadouts.flatMap((entry) => {
      const object = entry && typeof entry === 'object';
      const id = Number(object ? entry.loadout_id : entry);
      if (!Number.isInteger(id) || id <= 0 || id > 0xffffffff) return [];
      if (!object) return [{ loadout_id: id }];
      const count = Number(entry.loadout_num);
      return [{ loadout_id: id,
        loadout_num: Number.isInteger(count) && count >= 0 && count <= 0xffffffff ? count : 0,
        is_free_play: entry.is_free_play === true }];
    });
  }
  const rawEmotes = si.emotes;
  if (Array.isArray(rawEmotes)) {
    out.emotes = {
      emotes: rawEmotes
        .map((emoteId, index) => ({ slot_id: index, emote_id: Number(emoteId) || 0 }))
        .filter((entry) => entry.emote_id > 0)
    };
  } else if (rawEmotes && Array.isArray(rawEmotes.emotes)) {
    out.emotes = {
      emotes: rawEmotes.emotes
        .filter((entry) => entry && typeof entry === 'object')
        .map((entry, index) => ({
          slot_id: Number(entry.slot_id) || index,
          emote_id: Number(entry.emote_id) || 0
        }))
        .filter((entry) => entry.emote_id > 0)
    };
  }
  return out;
}

/** Build an `AccountInfoBasic` plain object from an account document. (ported_0) */
function buildAccountInfoBasic(acc) {
  applyAdminCosmetics(acc);
  const si = acc.selected_items || {};
  const clan = acc.clan || {};
  const badge = getBadgeFields(acc);
  return {
    account_id: acc.uid || acc.account_id || 0,
    account_type: acc.account_type || 0,
    nickname: acc.nickname || '',
    external_id: acc.open_id || '',
    region: DEFAULT_REGION,
    level: acc.level || 1,
    exp: acc.exp || 0,
    external_type: acc.external_type || 0,
    external_name: acc.external_name || '',
    external_icon: acc.external_icon || '',
    external_icon_info: {
      external_icon: acc.external_icon || '',
      status: Number(acc.external_icon_status) || 0,
      show_type: Number(acc.external_icon_show_type) || 0
    },
    release_version: RELEASE_VERSION,
    banner_id: si.banner_id || 901000036,
    head_pic: si.head_pic || 902000011,
    clan_name: clan.name || '',
    rank: rankPresentation.clientRank(acc),
    ranking_points: rankModel.clientRP(acc.br_rank_rp || 0),
    cs_rank: rankPresentation.clientRank(acc, 'cs'),
    cs_ranking_points: require('../services/csRankPoints114').points(acc),
    ...rankPositions(acc),
    cs_max_rank: rankPresentation.clientPeak(acc, 'cs'),
    role: getEffectiveRole(acc),
    has_elite_pass: !!acc.elite_pass,
    badge_cnt: badge.badge_cnt,
    badge_id: badge.badge_id,
    badge_info: getDisplayBadge(acc),
    season_id: BR_SEASON,
    liked: accountLikes(acc),
    is_deleted: false,
    show_rank: true,
    last_login_at: acc.last_login_at ? Math.floor(acc.last_login_at / 1000) : 0,
    external_uid: 0,
    return_at: 0,
    weapon_skin_shows: acc.selected_items && Array.isArray(acc.selected_items.shows) ? acc.selected_items.shows : []
  };
}

/**
 * Build an `AccountInfoBasic` plain object �?" ported_8 variant (used by clan /
 * search / member endpoints). Differs from buildAccountInfoBasic in how it
 * derives external_type (from open_id_type) and role (from clan role).
 */
function accountToBasic(acc) {
  applyAdminCosmetics(acc);
  const si = acc.selected_items || {};
  const badge = getBadgeFields(acc);
  return {
    account_id: acc.uid,
    account_type: acc.account_type || 0,
    nickname: acc.nickname || '',
    external_id: acc.open_id || '',
    region: acc.region || '',
    level: acc.level || 1,
    exp: acc.exp || 0,
    external_type: acc.open_id_type ? Number(acc.open_id_type) || 0 : 0,
    external_name: '',
    external_icon: '',
    banner_id: si.banner_id || 901000036,
    head_pic: si.head_pic || 902000011,
    clan_name: (acc.clan && acc.clan.name) || '',
    rank: rankPresentation.clientRank(acc),
    ranking_points: rankModel.clientRP(acc.br_rank_rp || 0),
    cs_rank: rankPresentation.clientRank(acc, 'cs'),
    cs_ranking_points: require('../services/csRankPoints114').points(acc),
    ...rankPositions(acc),
    cs_max_rank: rankPresentation.clientPeak(acc, 'cs'),
    role: getEffectiveRole(acc),
    has_elite_pass: !!acc.elite_pass,
    badge_cnt: badge.badge_cnt,
    badge_id: badge.badge_id,
    badge_info: getDisplayBadge(acc),
    season_id: BR_SEASON,
    liked: accountLikes(acc),
    is_deleted: false,
    show_rank: true,
    last_login_at: acc.last_login_at ? Math.floor(acc.last_login_at / 1000) : 0,
    external_uid: 0,
    return_at: 0
  };
}

/**
 * Map an account to AccountInfoWithPresence (ported_8 GetFriend). `now` is the
 * presence update time (unix seconds).
 */
function accountToPresence(acc, now) {
  applyAdminCosmetics(acc);
  const si = acc.selected_items || {};
  const badge = getBadgeFields(acc);
  return {
    account_id: acc.uid,
    account_type: acc.account_type || 1,
    nickname: acc.nickname || '',
    external_id: acc.open_id || '',
    external_name: '',
    external_type: acc.open_id_type ? Number(acc.open_id_type) || 0 : 0,
    region: acc.region || '',
    portrait: String(si.head_pic || 902000011),
    level: acc.level || 1,
    exp: acc.exp || 0,
    update_time: now,
    rank: rankPresentation.clientRank(acc),
    ranking_points: rankModel.clientRP(acc.br_rank_rp || 0),
    cs_rank: rankPresentation.clientRank(acc, 'cs'),
    cs_ranking_points: require('../services/csRankPoints114').points(acc),
    ...rankPositions(acc),
    cs_max_rank: rankPresentation.clientPeak(acc, 'cs'),
    banner_id: si.banner_id || 901000036,
    head_pic: si.head_pic || 902000011,
    clan_name: (acc.clan && acc.clan.name) || '',
    has_elite_pass: !!acc.elite_pass,
    badge_cnt: badge.badge_cnt,
    badge_id: badge.badge_id,
    badge_info: getDisplayBadge(acc),
    role: getEffectiveRole(acc),
    is_deleted: false,
    show_rank: true,
    last_login_at: acc.last_login_at ? Math.floor(acc.last_login_at / 1000) : 0,
    external_uid: 0,
    liked: accountLikes(acc)
  };
}

/** Return the selected profile (or the first) from an account document. */
function selectedProfile(acc) {
  const profiles = (acc.profile && acc.profile.profiles) || [];
  return profiles.find((p) => p && p.is_selected) || profiles[0] || null;
}

/** Map one stored profile doc to the proto AvatarProfile shape. (ported_9) */
function buildAvatarProfile(p) {
  return {
    ...nativeProfileExtras(p),
    avatar_id: p.avatar_id || 0,
    unlocked_level: p.unlocked_level || 6,
    skin_color: p.skin_color || 0,
    clothes: Array.isArray(p.clothes) ? p.clothes : [],
    equiped_skills: (Array.isArray(p.equiped_skills) ? p.equiped_skills : []).map((s) => ({
      slot_id: s.slot_id || 0,
      skill_id: s.skill_id || 0,
      ...(Object.hasOwn(s,'equip_source')?{equip_source:s.equip_source}:{})
    })),
    is_selected: !!p.is_selected
  };
}

/**
 * Map one stored profile doc to AvatarProfile �?" ported_7 variant (ChangeClothes).
 * Differs from buildAvatarProfile: unlocked_level defaults to 0 and
 * equiped_skills is passed through unmapped (unknown keys ignored by fromObject).
 */
function mapProfileToAvatarProfile(p) {
  return {
    ...nativeProfileExtras(p),
    avatar_id: p.avatar_id || 0,
    unlocked_level: p.unlocked_level || 6,
    skin_color: p.skin_color || 0,
    clothes: Array.isArray(p.clothes) ? p.clothes : [],
    equiped_skills: Array.isArray(p.equiped_skills) ? p.equiped_skills : [],
    is_selected: !!p.is_selected
  };
}

// Native 1.114.1 AvatarProfile tags 7–14. Keep only protocol fields; never
// spread account-private metadata into a public profile response.
function nativeProfileExtras(p) {
  const out={};
  for (const name of ['pve_primary_weapon','is_selected_awaken','end_time','unlock_type',
    'unlock_time','is_marked_star','clothes_tailor_effects','item_tag_info']) {
    if (Object.hasOwn(p,name)) out[name]=p[name];
  }
  return out;
}

/**
 * Port of sync_selected_items_from_profile (htpp.py:842) �?" ported_6. Copies the
 * profile's avatar/skin/clothes onto selected_items. Cosmetic slots are not
 * skill slots and must be preserved when changing the selected character.
 */
function syncSelectedItemsFromProfile(account, profile) {
  if (!profile) return;
  if (!account.selected_items) account.selected_items = {};
  const selected = account.selected_items;
  selected.avatar_id = profile.avatar_id || 0;
  selected.skin_color = profile.skin_color || 0;
  selected.clothes = Array.isArray(profile.clothes) ? profile.clothes.slice() : [];
  // SelectedItems.slots belongs to weapon/cosmetic items (907..., 911...).
  // Character skills live exclusively in AvatarProfile.equiped_skills. Never
  // overwrite the cosmetic list when selecting a character or reading profiles.
}

module.exports = {
  // constants
  DEFAULT_REGION,
  TOKEN_TTL,
  // time / id
  nowSecs,
  nowMs,
  newToken,
  randInt,
  // request / transport
  serverUrl,
  requireAccount,
  // response builders
  applyAdminCosmetics,
  buildSelectedItems,
  buildAccountInfoBasic,
  accountToBasic,
  accountToPresence,
  selectedProfile,
  buildAvatarProfile,
  mapProfileToAvatarProfile,
  syncSelectedItemsFromProfile
};
