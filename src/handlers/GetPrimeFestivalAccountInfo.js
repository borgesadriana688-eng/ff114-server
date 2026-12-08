'use strict';
const { requireAccount } = require('./_shared');
const prime=require('../services/primeService');
module.exports = {
 endpoint:'GetPrimeFestivalAccountInfo',
 reqType:'Empty',
 resType:'CSGetPrimeFestivalAccountInfoRes',
 handler(req,ctx) {
   const account=requireAccount(ctx);
   return account?prime.getFestivalAccountInfo(account):{};
 }
};
