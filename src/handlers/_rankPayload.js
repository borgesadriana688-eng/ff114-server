'use strict';

const { CS_SEASON } = require('../services/rankSeasons');
const { db } = require('../db/accounts');
const presentation = require('../services/rankPresentation114');

function buildCSRankingPayload(a) {
  const accountId = Number(a && (a.uid ?? a.account_id)) || 0;
  const tier = presentation.clientRank(a, 'cs');
  const star = Number(a && (a.cs_rank_star ?? a.cs_rank_rp)) || 0;
  const peak = presentation.clientPeak(a, 'cs');
  const gamesPlayed = Number(a && a.cs_rank_matches) || 0;
  const storedSeason = Number(a && a.cs_rank_season) || 0;
  const hasPreviousSeason = storedSeason > 0 && storedSeason !== CS_SEASON;
  // Correcting the legacy deployment's label is not a competitive reset.
  const isLegacyMigration = storedSeason === 13 && CS_SEASON === 19;
  const response = {
    account_id: accountId,
    season_id: CS_SEASON,
    rank: tier,
    max_rank: peak,
    ranking_points: require('../services/csRankPoints114').points(a),
    show_rank: true,
    star,
    hang_ups: 0,
    is_hang_up_ban: false,
    star_protect_points: Number(a && a.cs_rank_protect) || 0,
    games_played: gamesPlayed,
    peak_rank_pos: 0,
    cs_ranking_bot_points: 0
  };

  // The 1.70 client renders the CS season-recap transition when this nested
  // field is present. Emit it once per season marker, including accounts with
  // zero completed games, then advance the marker so normal requests remain quiet.
  if (hasPreviousSeason) {
    if (!isLegacyMigration) response.last_season_info = {
      season_id: storedSeason,
      rank: tier,
      max_rank: peak,
      ranking_points: require('../services/csRankPoints114').points(a),
      game_played: gamesPlayed,
      peak_rank_pos: Number(a && a.cs_rank_peak) || 0
    };
    try {
      if (accountId) {
        db.prepare('UPDATE accounts SET cs_rank_season = ? WHERE account_id = ?').run(CS_SEASON, accountId);
        a.cs_rank_season = CS_SEASON;
      }
    } catch (_) {
      // The response remains valid even if the optional one-shot marker cannot
      // be persisted during a transient database restart.
    }
  }
  return response;
}

module.exports = { buildCSRankingPayload };
