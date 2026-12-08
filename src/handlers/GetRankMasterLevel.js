'use strict';

const { BR_SEASON } = require('../services/rankSeasons');
const { buildRankMasterLevels } = require('./_rankMasterLevels');

function handler(reqObj, ctx) {
  const seasonId = Number(reqObj && reqObj.season_id) || BR_SEASON;
  const levels = buildRankMasterLevels(seasonId, 30);
  if (ctx && ctx.logger) ctx.logger.info(`[ranking] GetRankMasterLevel -> season=${seasonId} levels=${levels.length}`);
  return { levels };
}

module.exports = {
  endpoint: 'GetRankMasterLevel',
  reqType: 'CSSeasonIDReq',
  resType: 'CSGetRankMasterLevelRes',
  handler
};
