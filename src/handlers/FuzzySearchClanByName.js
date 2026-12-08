'use strict';

const { requireAccount } = require('./_shared');
const { searchClansByName, infoOf } = require('./_clanStore');

async function handler(reqObj, ctx) {
  const account = requireAccount(ctx);
  if (!account) return { infos: [] };
  const requested = String((reqObj && reqObj.clan_name) || '').trim();
  const matches = await searchClansByName(requested);
  const infos = matches.map(infoOf).filter(Boolean);
  ctx.logger.info(`[guild] FuzzySearchClanByName query="${requested.toLocaleLowerCase()}" results=${infos.length}`);
  return { infos };
}

module.exports = {
  endpoint: 'FuzzySearchClanByName',
  reqType: 'CSClanNameReq',
  resType: 'CSClanInfoBundleRes',
  handler
};
