'use strict';
const { BR_SEASON } = require('../services/rankSeasons');
const { rankAwards } = require('../services/rankConfig199');

// Active Battle Royale ranked season. The 1.70 client uses this endpoint
// together with GameOpeningInfo(match_mode=2) to render the Ranked entry.
function handler(_reqObj, ctx) {
  ctx.logger.info(`[ranking] GetCurOrRecentRankingConfig -> BR season ${BR_SEASON} active`);
  return require('../services/visual114').season({
    season_info: {
      id: BR_SEASON,
      open_time: 1767225600,
      end_time: 1924991999,
      season_name: `S${BR_SEASON}`, 
      starting_ranking_points: 1000,
      map_id: '1',
      season_award_id: 907104625,
      season_award_rank: 7,
      season_peak_award_id: 203046030,
      season_peak_award_rank: 19,
      heroic_mark_switch: true
    },
    awards: rankAwards(),
    top_awards_with_level: []
  });
}

module.exports = {
  endpoint: 'GetCurOrRecentRankingConfig',
  reqType: 'Empty',
  resType: 'wing114.proto_CSGetCurrentOrRecentRankingSeasonConfigRes',
  handler
};
