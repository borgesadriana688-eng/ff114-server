'use strict';
const { requireAccount } = require('./_shared');
module.exports = {
 endpoint:'UpdatePrimePrivilegeSetting',
 reqType:'CSUpdatePrimePrivilegeSettingReq',
 resType:'CSUpdatePrimePrivilegeSettingRes',
 handler(req,ctx) {
   const account=requireAccount(ctx);
   if(!account) return {};
   const values=req && req.privilege_hidden_list;
   if(!Array.isArray(values) || values.length>21 || values.some(v=>!Number.isInteger(Number(v)) || Number(v)<1 || Number(v)>21)) {
      const e=new Error('Invalid Prime privilege setting');e.status=400;throw e;
   }
   const list=[...new Set(values.map(Number))].sort((a,b)=>a-b);
   account.prime_privilege_hidden_list=list;
   ctx.savePlayer();
   return {privilege_hidden_list:list};
 }
};
