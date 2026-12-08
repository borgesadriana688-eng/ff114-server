'use strict';

const { buildPeriodicRankingPayload } = require('./_periodicRankPayload');
const { requireAccount } = require('./_shared');
const { getRepo } = require('../db/repo');

async function handler(reqObj, ctx) {
  const me = requireAccount(ctx);
  if (!me) return {};
  const requestedId = Number(reqObj && reqObj.account_id) || Number(me.uid) || 0;
  const account = await getRepo().getById(requestedId);
  return account ? buildPeriodicRankingPayload(account) : {};
}

module.exports = {
  endpoint: 'GetPlayerPeriodicRankingInfoByAccountID',
  reqType: 'CSGetPlayerPeriodicRankingInfoByAccountIDReq',
  resType: 'CSPlayerPeriodicRankingInfoRes',
  handler
};
