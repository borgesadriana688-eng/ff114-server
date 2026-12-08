'use strict';
const { requireAccount } = require('./_shared');
module.exports = {
 endpoint:'SetPrimeAccountBirthday',
 reqType:'CSSetPrimeAccountBirthdayReq',
 resType:'CSSetPrimeAccountBirthdayRes',
 handler(req,ctx) {
   const account=requireAccount(ctx);
   if(!account) return {};
   const month=Number(req && req.birth_month), day=Number(req && req.birth_day);
   const date=new Date(Date.UTC(2000,month-1,day));
   if(!Number.isInteger(month)||!Number.isInteger(day)||month<1||month>12||day<1||date.getUTCMonth()!==month-1||date.getUTCDate()!==day) {
     const e=new Error('Invalid Prime birthday');e.status=400;throw e;
   }
   account.prime_birth_month=month; account.prime_birth_day=day;ctx.savePlayer();
   return {birth_month:month,birth_day:day};
 }
};
