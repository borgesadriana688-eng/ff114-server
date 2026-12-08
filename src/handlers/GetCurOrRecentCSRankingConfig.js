'use strict';

const { CS_SEASON } = require('../services/rankSeasons');
const { rankAwards } = require('../services/rankConfig199');

function handler(_reqObj, ctx) {
  const response = {
    season_info: {
      id: CS_SEASON,
      open_time: 1767225600,
      end_time: 1924991999,
      season_name: `S${CS_SEASON}`,
      starting_ranking_point: 0,
      map_id: '1',
      season_award_id: 907104624,
      season_award_rank: 9,
      season_peak_award_id: 203046029,
      season_peak_award_rank: 19,
      heroic_mark_switch: true
    },
    awards: rankAwards(),
    top_awards_with_level: []
  };
  if (ctx && ctx.logger) ctx.logger.info(`[ranking] GetCurOrRecentCSRankingConfig -> CS season ${CS_SEASON} active`);
  return require('../services/visual114').season(response);
}

module.exports = {
  endpoint: 'GetCurOrRecentCSRankingConfig',
  reqType: 'Empty',
  resType: 'wing114.proto_CSGetCurrentOrRecentCSRankingSeasonConfigRes',
  handler
};
