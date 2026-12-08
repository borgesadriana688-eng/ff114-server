'use strict';
const { requireAccount } = require('./_shared');
const prime = require('../services/primeService');
module.exports = {
 endpoint:'GetPrimeAccountInfo',
 reqType:'CSGetPrimeAccountInfoReq',
 resType:'CSGetPrimeAccountInfoRes',
 handler(req,ctx) {
   const account=requireAccount(ctx);
   if (!account) return {};
   if (prime.syncPrimeState(account)) ctx.savePlayer();
   return prime.getAccountInfo(account);
 }
};
