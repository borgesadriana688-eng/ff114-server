'use strict';

const { CS_SEASON } = require('../services/rankSeasons');
const { buildRankMasterLevels } = require('./_rankMasterLevels');

function handler(reqObj, ctx) {
  const seasonId = Number(reqObj && reqObj.season_id) || CS_SEASON;
  const levels = buildRankMasterLevels(seasonId, 30);
  if (ctx && ctx.logger) ctx.logger.info(`[ranking] GetCSRankMasterLevel -> season=${seasonId} levels=${levels.length}`);
  return { levels };
}

module.exports = {
  endpoint: 'GetCSRankMasterLevel',
  reqType: 'CSSeasonIDReq',
  resType: 'CSGetCSRankMasterLevelRes',
  handler
};
