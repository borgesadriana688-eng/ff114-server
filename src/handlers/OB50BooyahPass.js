'use strict';

// Additive schema registration; do not replace the shared legacy proto files.
const path = require('path');
const protocol = require('../protocol/protos');
protocol.root.loadSync(path.join(__dirname,'../../protocol/protos/booyah114.proto'),{keepCase:true});
protocol.root.resolveAll();
const {createPass} = require('../services/booyahPass114');
const {createStore} = require('../services/booyahPassStore');
const pass = createPass();
let store;
function getStore() {
  if (store) return store;
  const config = require('../../config/default');
  if (config.postgres?.url) throw new Error('Booyah Pass SQLite adapter cannot run with PostgreSQL');
  store = createStore(require('../db/accounts').db, pass);
  return store;
}
function accountId(ctx) {
  if (!ctx.account) { const e = new Error('Unauthorized'); e.status = 401; throw e; }
  const uid = Number(ctx.account.uid || ctx.account.account_id);
  if (!Number.isSafeInteger(uid) || uid < 1) throw new Error('Invalid account ID');
  return uid;
}
function execute(ctx, operation) {
  const uid = accountId(ctx);
  const out = getStore().run(uid, Math.floor(Date.now()/1000), operation);
  // Already committed together with the receipt. Do not call savePlayer(),
  // which would overwrite the fresh row with the router's old snapshot.
  if (out.changed) {
    try {
      const bus = require('../bus/instance').getBus();
      if (bus) bus.publishPS('player.updated','PlayerUpdated',{account_id:uid}).catch(e=>ctx.logger.warn(`[bp] publish: ${e.message}`));
    } catch (e) { ctx.logger.warn(`[bp] publish: ${e.message}`); }
  }
  return out.result;
}
const endpoint = (name, request, response, handler) => ({endpoint:name, reqType:`wingbp.${request}`, resType:`wingbp.${response}`, handler});
function basic(ctx){
  const uid=accountId(ctx), now=Math.floor(Date.now()/1000);
  const s=getStore().read(uid)||pass.initial(ctx.account,now), c=pass.config;
  return {owned_pass:s.status>0,ep_event_id:c.eventId,start_time:c.startTimestamp,end_time:c.endTimestamp,
    ep_badge:c.expItemId,gold_limit_improved:0,owned_fp_challenge:s.status===2,badge_cnt:s.exp};
}
module.exports = {getStore, pass, endpoints:[
  {endpoint:'GetLoginData',reqType:'proto.LoginReq',resType:'proto.LoginRes',handler:async(r,c)=>{
    const result=await require('./GetLoginData').handler(r,c);
    if(c.res.headersSent||!result?.account_id)return result;
    result.elite_pass_basic_info=basic(c);result.has_elite_pass=result.elite_pass_basic_info.owned_pass;
    return result;
  }},
  endpoint('GetBasicEPInfo','Empty','BasicInfo',(r,c)=>basic(c)),
  endpoint('GetEPSubscriptionBonusStatus','Empty','SubscriptionStatus',(r,c)=>{accountId(c);return {is_got:true};}),
  endpoint('GetBPExpShareList','Empty','ShareList',(r,c)=>{accountId(c);return {exp_share_list:[],gained_exp:0,today_share_account:[],today_claim_cnt:0,exp_received_history:[]};}),
  // Preserve the server's existing universal inventory and admin restrictions.
  // Add only actual pass grants; never revoke items users already possess.
  {endpoint:'GetBackpack',reqType:'proto.CSGetBackpackReq',resType:'proto.CSGetBackpackRes',handler:(r,c)=>{
    const uid=accountId(c), result=require('./GetBackpack').handler(r,c);
    const ids=new Set((result.items||[]).map(i=>Number(i.id)));
    result.items=[...(result.items||[])];
    for(const item of getStore().inventory(uid))if(!ids.has(Number(item.id))){result.items.push(item);ids.add(Number(item.id));}
    return result;
  }},
  endpoint('GetBPAllDescs','Empty','AllDescs', (r,c)=>{accountId(c);return pass.descriptions();}),
  endpoint('GetEPInfo','Empty','Info', (r,c)=>execute(c,(s,a,now)=>{pass.login(s,now);return pass.info(s,now);})),
  endpoint('EPPurchase','PurchaseReq','Empty',(r,c)=>execute(c,(s,a,now)=>pass.purchase(s,a,r,now))),
  endpoint('EPPurchaseBadge','LevelReq','Empty',(r,c)=>execute(c,(s,a,now)=>pass.purchaseLevels(s,a,r,now))),
  endpoint('EPClaimReward','ClaimReq','ClaimRes',(r,c)=>execute(c,(s,a,now)=>pass.claim(s,a,r,now))),
  // The legacy implementation granted ten badges for ANY request. No missions
  // are exposed until their completion is backed by authoritative match results.
  {endpoint:'EPClaimBadge',reqType:'proto.CSEPClaimBadgeReq',resType:'wingbp.Empty',handler:(r,c)=>{
    accountId(c);const e=new Error('Nenhuma missao de passe disponivel');e.status=409;throw e;
  }},
  endpoint('GetBPInfoByAccountIDs','BriefReq','BriefRes',(r,c)=>{
    accountId(c);
    if (!Array.isArray(r.account_ids) || r.account_ids.length>100) {const e=new Error('Invalid account list');e.status=400;throw e;}
    const ids=[...new Set(r.account_ids.map(String))];
    return {account_bp_infos:ids.map(id=>{
      if(!/^\d+$/.test(id)||!Number.isSafeInteger(Number(id)))throw new Error('Invalid account ID');
      const s=getStore().read(Number(id));return {account_id:id,current_pass_status:s?.status||0,exp:s?.exp||0,can_share_exp:false};
    })};
  })
]};
