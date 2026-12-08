'use strict';

const { buildPeriodicRankingPayload } = require('./_periodicRankPayload');
const { requireAccount } = require('./_shared');

function handler(_reqObj, ctx) {
  const account = requireAccount(ctx);
  return account ? buildPeriodicRankingPayload(account) : {};
}

module.exports = {
  endpoint: 'InitPlayerPeriodicRankingInfo',
  reqType: null,
  resType: 'CSPlayerPeriodicRankingInfoRes',
  handler
};
