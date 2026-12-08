'use strict';

function handler(reqObj, ctx) {
  const mainType = Number(reqObj && reqObj.main_type) || 13;
  const score = 0;
  if (ctx && ctx.logger) ctx.logger.info(`[ranking] GetLeaderBoardThresholdScore -> main_type=${mainType} score=${score}`);
  return { score };
}

module.exports = {
  endpoint: 'GetLeaderBoardThresholdScore',
  reqType: 'CSLeaderboardReq',
  resType: 'CSGetLeaderBoardThresholdScoreRes',
  handler
};
