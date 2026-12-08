'use strict';

const { requireAccount } = require('./_shared');
const { resolveClanById, accountFor } = require('./_clanStore');
const { basicMember } = require('./_clan');

async function handler(reqObj, ctx) {
  const account = requireAccount(ctx);
  if (!account) return { member_list: [] };
  const requestedId = Number(reqObj && reqObj.clan_id) || Number(account.clan_id) || 0;
  const resolved = await resolveClanById(requestedId);
  if (!resolved) return { member_list: [] };
  const memberList = [];
  for (const raw of resolved.memberEntries) {
    const memberAccount = accountFor(resolved, raw.account_id || raw.uid);
    if (!memberAccount) continue;
    memberList.push(basicMember(memberAccount, resolved.clan, raw));
  }
  ctx.logger.info(`[guild] GetClanMembers clan_id=${resolved.clan.id} members=${memberList.length}`);
  return { member_list: memberList };
}

module.exports = {
  endpoint: 'GetClanMembers',
  reqType: 'CSClanIDReq',
  resType: 'ClanMemberListWithAccountInfo',
  handler
};
