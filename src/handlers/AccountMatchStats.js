'use strict';

const { getBus } = require('../bus/instance');
const { buildDefaultStatsDetails } = require('../tcp/matchstats');
const logger = require('../logger');

// CSGetAccountMatchStatsReq -> CSGetAccountMatchStatsRes
async function handler(reqObj, ctx) {
  const uid = (ctx.account && ctx.account.uid) || 0;
  if (!uid) return { income: {}, stats: {} };
  if (reqObj.match_id && String(reqObj.match_id) !== '0') {
    const raw = ctx.rawRequest && require('../protocol/protos').lookup('wing114.proto_CSGetAccountMatchStatsReq').decode(ctx.rawRequest);
    const stored = require('../services/profileStats114').current().detail(uid, String(raw?.match_id || reqObj.match_id));
    return stored || { income: {}, stats: {} };
  }

  try {
    const bus = getBus();
    if (bus) {
      const cachedRaw = await bus.getKey(`match_stats:${uid}`);
      if (cachedRaw) {
        const cached = JSON.parse(cachedRaw);
        if (cached && (cached.income || cached.stats)) {
          return {
            income: cached.income || {},
            stats: cached.stats || {}
          };
        }
      }
    }
  } catch (err) {
    logger.warn(`[AccountMatchStats] uid=${uid} lookup error: ${err.message}`);
  }

  // Fallback to real current rank data snapshot
  const def = buildDefaultStatsDetails(ctx.account);
  return {
    income: def.income,
    stats: def.stats
  };
}

module.exports = {
  endpoint: 'AccountMatchStats',
  reqType: 'wing114.proto_CSGetAccountMatchStatsReq',
  resType: 'wing114.proto_CSGetAccountMatchStatsRes',
  handler
};
