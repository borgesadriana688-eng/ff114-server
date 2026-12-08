'use strict';

const { requireAccount } = require('./_shared');
const { searchClansByName, infoOf } = require('./_clanStore');

async function handler(reqObj, ctx) {
  const account = requireAccount(ctx);
  if (!account) return { infos: [] };
  const matches = await searchClansByName('');
  const infos = matches.map(infoOf).filter(Boolean).slice(0, 20);
  ctx.logger.info(`[guild] GetRandomClanList results=${infos.length}`);
  return { infos };
}

module.exports = {
  endpoint: 'GetRandomClanList',
  resType: 'CSClanInfoBundleRes',
  handler
};
