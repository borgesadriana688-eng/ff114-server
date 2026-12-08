'use strict';

const { CS_SEASON } = require('../services/rankSeasons');

/**
 * Payload usado pelos quatro endpoints da UIModelPeriodicLadderMatch.
 * A 1.70 cliente espera um objeto não vazio para concluir a inicialização
 * do painel de ranqueadas periódicas; os dados disponíveis no servidor são
 * os campos CS rank da conta, então mantemos a mesma temporada/ponuação.
 */
function buildPeriodicRankingPayload(account) {
  const accountId = Number(account && (account.uid ?? account.account_id)) || 0;
  const rank = Math.max(0, Number(account && account.cs_rank_tier) || 0);
  const maxRank = Math.max(rank, Number(account && account.cs_rank_peak) || rank);
  const points = Math.max(0, Number(account && (account.cs_rank_rp ?? account.cs_ranking_points)) || 0);
  const currentPoints = Math.max(0, Number(account && account.cs_rank_star) || points);
  const games = Math.max(0, Number(account && account.cs_rank_matches) || 0);
  const protect = Math.max(0, Number(account && account.cs_rank_protect) || 0);

  return {
    account_id: accountId,
    season_id: CS_SEASON,
    rank,
    max_rank: maxRank,
    ranking_points: points,
    cur_rank_points: currentPoints,
    ranking_protect_points: protect,
    games_played: games,
    game_round_played: games,
    wins: 0,
    kills: 0,
    damage: 0,
    head_shot_kills: 0,
    assists: 0,
    deaths: 0,
    double_kills: 0,
    four_kills: 0
  };
}

module.exports = { buildPeriodicRankingPayload };
