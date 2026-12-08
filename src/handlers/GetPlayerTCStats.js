'use strict';

/**
 * GetPlayerTCStats (CSGetPlayerTCStatsReq -> CSGetPlayerTCStatsRes)
 *
 * Required by 1.114.1 (OB50) client during login sequence.
 */
async function handleGetPlayerTCStats(reqObj, ctx) {
  const accountId = Number((reqObj && reqObj.account_id) || (ctx.account && ctx.account.uid) || 10000004);
  return {
    cs_stats: {
      account_id: accountId,
      games_played: 1,
      wins: 1,
      kills: 1,
      detailed_stats: {
        mvp_count: 1,
        double_kills: 0,
        triple_kills: 0,
        four_kills: 0,
        damage: 100,
        head_shot_kills: 1,
        knock_downs: 1,
        revivals: 0,
        assists: 0,
        deaths: 0
      }
    }
  };
}

module.exports = {
  endpoint: 'GetPlayerTCStats',
  reqType: 'CSGetPlayerTCStatsReq',
  resType: 'CSGetPlayerTCStatsRes',
  handler: handleGetPlayerTCStats
};
