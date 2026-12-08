'use strict';
const { requireAccount } = require('./_shared');
const { current } = require('../services/rankLeaderboard');

module.exports = {
  endpoint: 'MajorGetGlobalLeaderboard',
  reqType: 'CSLeaderboardReq',
  resType: 'AccountLeaderboardRes',
  handler(req, ctx) {
    const account = requireAccount(ctx);
    if (!account) return {};
    return current().board(req, account.uid || account.account_id);
  }
};
