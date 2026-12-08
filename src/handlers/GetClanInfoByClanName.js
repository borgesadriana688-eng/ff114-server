'use strict';

const { requireAccount } = require('./_shared');
const { searchClansByName, infoOf } = require('./_clanStore');

async function handler(reqObj, ctx) {
  const account = requireAccount(ctx);
  if (!account) return {};
  const requestedName = String((reqObj && reqObj.clan_name) || '').trim();
  const matches = await searchClansByName(requestedName);
  const exact = matches.find((entry) => String(entry.clan.name || '').toLocaleLowerCase() === requestedName.toLocaleLowerCase());
  const info = infoOf(exact || matches[0]);
  if (!info) {
    ctx.logger.info(`[guild] GetClanInfoByClanName miss requested="${requestedName}"`);
    return {};
  }
  ctx.logger.info(`[guild] GetClanInfoByClanName clan_id=${info.clan_id} name="${info.clan_name}"`);
  return info;
}

module.exports = {
  endpoint: 'GetClanInfoByClanName',
  reqType: 'CSClanNameReq',
  resType: 'ClanInfo',
  handler
};
