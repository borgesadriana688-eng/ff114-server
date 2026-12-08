'use strict';

const { CS_SEASON } = require('../services/rankSeasons');

function handler(_reqObj, ctx) {
  const response = {
    season_info: {
      game_mode: 15,
      id: CS_SEASON,
      open_time: 1767225600,
      end_time: 1924991999,
      season_name: `CS${CS_SEASON}`,
      starting_ranking_point: 0,
      map_id: '1',
      season_award_id: 0,
      season_award_rank: 0,
      season_peak_award_id: 0,
      season_peak_award_rank: 0,
      pre_dict_time: 0
    },
    awards: [],
    openingState: true
  };
  if (ctx && ctx.logger) ctx.logger.info(`[ranking] GetCurOrRecentPeriodicRankingConfig -> CS season=${CS_SEASON} open=true`);
  return response;
}

module.exports = {
  endpoint: 'GetCurOrRecentPeriodicRankingConfig',
  reqType: 'Empty',
  resType: 'CSGetCurOrRecentPeriodicRankingConfigRes',
  handler
};
