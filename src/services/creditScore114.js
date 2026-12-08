'use strict';
function current(account){
 if(!account||!Number.isSafeInteger(Number(account.uid||account.account_id)))throw new Error('Authenticated account is required');
 const out={account_id:Number(account.uid||account.account_id)};
 for(const name of ['credit_score','is_init','reward_state','periodic_summary_like_cnt','periodic_summary_illegal_cnt','weekly_match_cnt','periodic_summary_start_time','periodic_summary_end_time','periodic_summary_level']){
   const value=account[name];if(value!==undefined&&value!==null)out[name]=value;
 }
 if(Array.isArray(account.credit_punish_other_info))out.credit_punish_other_info=account.credit_punish_other_info.filter(x=>x&&typeof x==='object').map(x=>({
   punish_type:x.punish_type,sub_type:x.sub_type,punish_until:x.punish_until
 }));
 return out;
}
module.exports={current};
