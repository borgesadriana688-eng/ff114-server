'use strict';

// Builds the post-match result payload consumed by the Free Fire result UI.
// MatchStatsRes.match_stats and .income are bytes containing nested MatchStats
// and MatchIncome protos. BR ranked needs BOTH the RP total/delta fields and
// RankingPointsDetail; without the latter the four component rows stay at +0.
const { lookup } = require('../protocol/protos');
const rank = require('../db/rank');
const csPoints = require('../services/csRankPoints114');
const presentation = require('../services/rankPresentation114');
const { getEffectiveRole } = require('../verified');

const EGAMEMODE_BR = 1;
const EGAMEMODE_CS = 15;

function rankedModeFromMatchId(matchId) {
  const id = String(matchId || '');
  if (id.startsWith('br:')) return 'br';
  if (id.startsWith('csr:')) return 'cs';
  // CS neste servidor e sempre casual. Mesmo um evento legado com prefixo
  // cs: nao pode abrir a UI ranqueada nem tocar nas colunas de RP.
  return null;
}

function rankSnapshot(mode, acct, delta, pr) {
  if (mode !== 'br' && mode !== 'cs') {
    return {
      beforeRP: 0, afterRP: 0, beforeTier: 0, afterTier: 0,
      beforeInternalRP: 0, afterInternalRP: 0
    };
  }
  // accounts.db stores BR RP relative to the beginning of the season
  // (Bronze I starts at internal 0). The 1.70 UI uses the absolute season
  // score (starting_ranking_points=1000) to animate the progress bar.
  const hasSettledSnapshot = pr && Number.isFinite(Number(pr._rank_before_internal))
    && Number.isFinite(Number(pr._rank_after_internal));
  const currentStored = mode === 'cs' ? Number(acct.cs_rank_star ?? acct.cs_rank_rp ?? 0) : Number(acct.br_rank_rp || 0);
  const afterInternalRP = hasSettledSnapshot
    ? Math.max(0, Number(pr._rank_after_internal))
    : Math.max(0, currentStored);
  const beforeInternalRP = hasSettledSnapshot
    ? Math.max(0, Number(pr._rank_before_internal))
    : Math.max(0, afterInternalRP - (delta | 0));
  const storedAfterTier = hasSettledSnapshot
    ? Number(pr._rank_after_tier || 0)
    : Number(mode === 'cs' ? acct.cs_rank_tier || 0 : acct.br_rank_tier || 0);
  const afterTier = storedAfterTier || rank.tierForRP(afterInternalRP);
  const beforeTier = hasSettledSnapshot
    ? (Number(pr._rank_before_tier || 0) || rank.tierForRP(beforeInternalRP))
    : rank.tierForRP(beforeInternalRP);
  return {
    beforeRP: mode === 'cs' ? csPoints.points(acct, beforeInternalRP, beforeTier) : rank.clientRP(beforeInternalRP),
    afterRP: mode === 'cs' ? csPoints.points(acct, afterInternalRP, afterTier) : rank.clientRP(afterInternalRP),
    beforeTier: mode === 'cs' ? presentation.clientRank({...acct,cs_rank_tier:beforeTier},'cs') : beforeTier,
    afterTier: mode === 'cs' ? presentation.clientRank({...acct,cs_rank_tier:afterTier},'cs') : afterTier,
    beforeInternalRP,
    afterInternalRP
  };
}

function resultPlacement(pr) {
  const p = Number(pr.placement || 0);
  if (p > 0) return p;
  return pr.win ? 1 : 2;
}

function teammateRow(pr, acct) {
  const a = acct || {};
  const si = a.selected_items || {};
  return {
    account_id: pr.account_id,
    nickname: a.nickname || '',
    kills: pr.kills | 0,
    deads: pr.deaths | 0,
    assists: 0,
    damage: pr.damage | 0,
    score: (pr.kills | 0) * 100 + (pr.damage | 0),
    rank: resultPlacement(pr),
    level: a.level || 1,
    role: getEffectiveRole(a),
    avatar_id: si.avatar_id || 0,
    banner_id: si.banner_id || 0,
    head_pic: si.head_pic || 0,
    clan_name: (a.clan && a.clan.name) || '',
    show_rank: true
  };
}

function buildStatsDetails(pr, players, accts, matchId) {
  const MatchStatsRes = lookup('MatchStatsRes');
  const MatchStats = lookup('MatchStats');
  const MatchIncome = lookup('MatchIncome');
  if (!MatchStatsRes || !MatchStats || !MatchIncome) return null;

  const acctOf = (id) => (accts || {})[id] || {};
  const a = acctOf(pr.account_id);
  const rankedMode = rankedModeFromMatchId(matchId);
  const isBR = rankedMode === 'br';
  const isBRGame = isBR || String(matchId || '').startsWith('brc:');
  const isCSRanked = rankedMode === 'cs';
  const isRanked = !!rankedMode;
  const delta = pr.rank_points | 0;
  const rankState = rankSnapshot(rankedMode, a, delta, pr);
  const appliedDelta = isRanked && Number.isFinite(Number(pr._rank_applied_delta))
    ? Number(pr._rank_applied_delta) | 0
    : (isRanked ? delta : 0);
  const role = a.role || 0;
  const si = a.selected_items || {};
  const pvePrimaryWeaponSkin = Array.isArray(si.slots) ? si.slots[0] : 0;
  const level = a.level || 1;
  const coinsAfter = a.coins || 0;
  const placement = resultPlacement(pr);
  const survivalSeconds = Math.max(0, Math.floor(Number(pr.survival_ms || 0) / 1000));
  const placementPoints = pr.placement_points | 0;
  const killPoints = pr.kill_points | 0;
  const groupMode = Number(pr.group_mode || 0);

  const sameTeam = isBRGame
    ? (x) => Number(x.team_id || 0) === Number(pr.team_id || 0)
    : (x) => (!!x.win) === (!!pr.win);
  const teammates = (players || []).filter(sameTeam).map((x) => teammateRow(x, acctOf(x.account_id)));
  const opponents = (players || []).filter((x) => !sameTeam(x)).map((x) => teammateRow(x, acctOf(x.account_id)));
  const teamKills = (pred) => (players || []).filter(pred).reduce((sum, x) => sum + (x.kills | 0), 0);

  const matchStatsObj = {
    account_id: pr.account_id,
    survival_time: survivalSeconds,
    battle_time: survivalSeconds,
    kills: pr.kills | 0,
    deaths: pr.deaths | 0,
    damage: pr.damage | 0,
    real_damage: pr.damage | 0,
    rank: placement,
    is_survive: !!pr.win,
    out_index: Math.max(0, placement - 1),
    ranking_points: isBR ? rankState.afterRP : (isCSRanked ? rankState.afterRP : 0),
    season_rank: isRanked ? rankState.afterTier : 0,
    real_player_rank: placement,
    match_mode: isBR ? 2 : (isCSRanked ? 6 : 1),
    game_mode: isBRGame ? EGAMEMODE_BR : EGAMEMODE_CS,
    group_mode: groupMode,
    player_count: (players && players.length) || 1,
    real_player_count: (players && players.length) || 1,
    level,
    role,
    pve_primary_weapon_skin: pvePrimaryWeaponSkin,
    avatar_id: si.avatar_id || 0,
    banner_id: si.banner_id || 0,
    head_pic: si.head_pic || 0,
    clan_name: (a.clan && a.clan.name) || '',
    show_rank: isBR,
    // Native @1DFFF4C copies tag88 to m_IsWinNoStar; true triggers toxic/no-star UI.
    online_cs_rank_settle: false,
    is_cs_rank_draw: isCSRanked && Number(pr.placement || 0) === 0,
    cs_star_protect_points: isCSRanked ? Number(a.cs_rank_protect || 0) : 0,
    teams_game_point: [teamKills(sameTeam), teamKills((x) => !sameTeam(x))],
    teammates,
    opponents
  };

  const rankingPointsDetail = isBR ? {
    ranking_score: placementPoints,
    battle_score: killPoints,
    newbie_score: 0,
    victory_score: 0,
    first_win_score: 0,
    chicken_protect: false,
    birth_island_quit_score: 0,
    scale_ranking_score: placementPoints,
    scale_battle_score: killPoints
  } : null;

  const incomeObj = {
    exp: pr.xp | 0,
    coins: pr.coins | 0,
    rank_points: isBR ? rankState.beforeRP : (isCSRanked ? rankState.beforeRP : 0),
    kill_points: isBR ? killPoints : 0,
    damage_points: 0,
    mmr_delta: isBR ? appliedDelta : 0,
    ranking_points_delta: isCSRanked ? Math.max(-1, Math.min(1, appliedDelta)) : (isBR ? appliedDelta : 0),
    ranking_points_before: isBR ? rankState.beforeRP : (isCSRanked ? rankState.beforeRP : 0),
    ranking_points_after: isBR ? rankState.afterRP : (isCSRanked ? rankState.afterRP : 0),
    rank_before: isRanked ? rankState.beforeTier : 0,
    rank_after: isRanked ? rankState.afterTier : 0,
    has_rank_upgrade_rewards: rankState.afterTier > rankState.beforeTier,
    is_rank: isBR,
    is_cs_rank: isCSRanked,
    is_cs_rank_protect: false,
    is_cs_streak_bonus: false,
    pre_cs_star_protect_points: isCSRanked ? Number(a.cs_rank_protect || 0) : 0,
    cur_cs_star_protect_points: isCSRanked ? Number(a.cs_rank_protect || 0) : 0,
    is_cs_star_protect: false,
    ranking_points_detail: rankingPointsDetail,
    level_before: level,
    level_after: level,
    coins_before: Math.max(0, coinsAfter - (pr.coins | 0)),
    coins_after: coinsAfter,
    coins_gained_today: Math.max(0, pr.coins | 0),
    coins_gain_limit: 999999
  };

  const matchStats = Buffer.from(MatchStats.encode(MatchStats.fromObject(matchStatsObj)).finish());
  const income = Buffer.from(MatchIncome.encode(MatchIncome.fromObject(incomeObj)).finish());

  const resBuffer = Buffer.from(MatchStatsRes.encode(MatchStatsRes.fromObject({
    account_id: pr.account_id,
    match_id: Number(String(matchId || '').replace(/^(brc|br|csr|cs):/, '')) || 0,
    level_before: level,
    level_after: level,
    income,
    match_stats: matchStats,
    group_mode: groupMode
  })).finish());

  return { matchStatsObj, incomeObj, resBuffer };
}

function buildDefaultStatsDetails(account) {
  const a = account || {};
  const clientRP = 0; // No match evidence: never fabricate a ranked result.
  const tier = 0;
  return {
    income: {
      exp: 0,
      coins: 0,
      rank_points: clientRP,
      kill_points: 0,
      damage_points: 0,
      mmr_delta: 0,
      ranking_points_delta: 0,
      ranking_points_before: clientRP,
      ranking_points_after: clientRP,
      rank_before: tier,
      rank_after: tier,
      has_rank_upgrade_rewards: false,
      is_rank: false,
      is_cs_rank: false,
      is_cs_rank_protect: false,
      is_cs_streak_bonus: false,
      ranking_points_detail: {
        ranking_score: 0,
        battle_score: 0,
        newbie_score: 0,
        victory_score: 0,
        first_win_score: 0,
        chicken_protect: false,
        birth_island_quit_score: 0,
        scale_ranking_score: 0,
        scale_battle_score: 0
      },
      level_before: a.level || 1,
      level_after: a.level || 1,
      coins_before: a.coins || 0,
      coins_after: a.coins || 0,
      coins_gained_today: 0,
      coins_gain_limit: 999999
    },
    stats: {
      account_id: a.uid || a.account_id || 0,
      survival_time: 0,
      battle_time: 0,
      kills: 0,
      deaths: 0,
      damage: 0,
      real_damage: 0,
      rank: 1,
      is_survive: true,
      out_index: 0,
      ranking_points: clientRP,
      season_rank: tier,
      real_player_rank: 1,
      match_mode: 1,
      game_mode: EGAMEMODE_BR,
      group_mode: 0,
      player_count: 1,
      real_player_count: 1,
      level: a.level || 1,
      role: getEffectiveRole(a),
      show_rank: false,
      teammates: [],
      opponents: []
    }
  };
}

function buildStatsRes(pr, players, accts, matchId) {
  const details = buildStatsDetails(pr, players, accts, matchId);
  return details ? details.resBuffer : null;
}

module.exports = {
  buildStatsRes,
  buildStatsDetails,
  buildDefaultStatsDetails,
  rankedModeFromMatchId,
  rankSnapshot,
  resultPlacement
};
