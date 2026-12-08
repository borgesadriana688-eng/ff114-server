'use strict';

const { requireAccount } = require('./_shared');
const { resolveClanById, infoOf } = require('./_clanStore');

async function handler(reqObj, ctx) {
  const account = requireAccount(ctx);
  if (!account) return {};
  const requestedId = Number(reqObj && reqObj.clan_id) || Number(account.clan_id) || 0;
  const resolved = await resolveClanById(requestedId);
  if (!resolved) {
    ctx.logger.info(`[guild] GetClanInfoByClanID miss requested=${requestedId || 0}`);
    return {};
  }
  const info = infoOf(resolved);
  ctx.logger.info(`[guild] GetClanInfoByClanID clan_id=${info.clan_id} name="${info.clan_name}" captain=${info.captain_id}`);
  return info;
}

module.exports = {
  endpoint: 'GetClanInfoByClanID',
  reqType: 'CSClanInfoReq',
  resType: 'ClanInfo',
  handler
};
