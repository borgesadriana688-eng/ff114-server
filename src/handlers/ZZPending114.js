'use strict';
const protocol=require('../protocol/protos');
protocol.root.addJSON(require('../../protocol/protos/pending114.json').nested);
// Restore native OB50 SelectedItems fields for login, backpack and profile alike.
const selected=protocol.lookup('proto.SelectedItems');
for(const [name,id,type,rule] of [
  ['title',15,'uint32'],['quick_msg_settings',16,'wingpending.F_proto_QuickMsgSettings'],
  ['final_shots',21,'uint32','repeated'],['loading_card',23,'uint32']
])if(!selected.fields[name])selected.add(new protocol.protobuf.Field(name,id,type,rule));
protocol.root.resolveAll();
const p=require('../services/pending114');
const credit=require('../services/creditScore114');
const social=require('../services/socialActions114');

const ep=(endpoint,req,res,handler)=>({endpoint,reqType:'wingpending.F_proto_'+req,resType:'wingpending.F_proto_'+res,handler});
const own=c=>p.uid(c.account?.uid||c.account?.account_id);
const target=(r,c)=>p.current().read(Number(r.account_id)||own(c));
module.exports={endpoints:[
 ep('SetFriendAlias','CSSetFriendAliasReq','Empty',async(r,c)=>{
   social.alias(c,r.friend_id,r.alias);return require('./GetFriend').handler({},c);
 }),
 ep('RemoveFriendAlias','CSRemoveFriendAliasReq','Empty',async(r,c)=>{
   social.alias(c,r.friend_id,null);return require('./GetFriend').handler({},c);
 }),
 ep('AddStarFriend','CSAddStarFriendReq','Empty',(r,c)=>social.star(c,r.addee,true)),
 ep('RemoveStarFriend','CSRemoveStarFriendReq','Empty',(r,c)=>social.star(c,r.removee,false)),
 ep('BlockPlayer','CSBlockPlayerReq','Empty',(r,c)=>social.block(c,r.blocked_id,true)),
 ep('CancelBlock','CSDeleteBlockPlayerReq','Empty',(r,c)=>social.block(c,r.blocked_id,false)),
 ep('GetBlockedIDs','Empty','CSGetBlockedPlayerRes',(r,c)=>social.blockedIDs(c)),
 ep('GetBlockList','Empty','Empty',(r,c)=>social.blockList(c)),
 ep('DeclineAllFriendRequests','Empty','Empty',(r,c)=>social.declineAll(c)),
 ep('BatchGetAccountInfo','CSBatchGetAccountInfoReq','CSBatchGetAccountInfoRes',
   (r,c)=>require('../services/socialBatch114').accounts(r,c)),
 ep('BatchGetClanInfoByClanIDs','CSBatchGetClanInfoByClanIDsReq','CSClanInfoBundleRes',
   r=>require('../services/socialBatch114').clans(r)),
 ep('GetLoginHistory','CSGetLoginHistoryReq','CSGetLoginHistoryRes',
   (r,c)=>require('../services/loginHistory114').current().read(own(c),r)),
 ep('GetAccountExternalIconInfoByAccountIDs','CSExternalInfoBundleReq','CSExternalInfoBundleRes',
   (r,c)=>require('../services/externalIcons114').getBundle(r,c)),
 ep('UpdateExternalIconStatus','CSExternalIconStatusReq','Empty',
   (r,c)=>require('../services/externalIcons114').updateStatus(r,c)),
 ep('SetHideMyLobbyInPrefers','CSSetHideMyLobbyInPrefersReq','Empty',(r,c)=>p.mutate(c,a=>{
   if(typeof r.hide_my_lobby!=='boolean')p.fail('Preferência inválida');
   a.account_prefers={...a.account_prefers,hide_my_lobby:r.hide_my_lobby};return {};
 })),
 ep('SetHidePersonalInfoPrefers','CSSetHidePersonalInfoPrefersReq','Empty',(r,c)=>p.mutate(c,a=>{
   if(typeof r.hide_personal_info!=='boolean')p.fail('Preferência inválida');
   a.account_prefers={...a.account_prefers,hide_personal_info:r.hide_personal_info};return {};
 })),
 ep('SetHideOccupationInfoPrefers','CSSetHideOccupationInfoReq','Empty',(r,c)=>p.mutate(c,a=>{
   if(typeof r.hide_occupation_info!=='boolean')p.fail('Preferência inválida');
   a.account_prefers={...a.account_prefers,hide_occupation:r.hide_occupation_info};return {};
 })),
 ep('GetTokenSourceSettings','Empty','CSGetTokenSourceSettingsRes',()=>({
   item_consume_summary_descs:[],
   consume_gopos_summary_descs:p.catalog.token_sources.consume_gopos_summary_descs
 })),
 ep('GetNewbieGuideDesc','CSGetNewbieGuideDescReq','CSGetNewbieGuideDescRes',(r)=>({
   // Native EFresh.PresetType: 1=newbie presets, 2=veteran presets.
   // No thumb-up tuning table exists in the supplied OBB, so keep this list empty.
   thumb_up_desc:[],newbie_preset_desc:(r.preset_type===1||r.preset_type===2)
     ?p.catalog.newbie_presets.filter(x=>x.type===r.preset_type):[]
 })),
 ep('TailorUnlockDesc','Empty','CSTailorUnlockDescRes',() => ({
   // No TailorSetting table exists in this OBB; unlock rules are fully table-backed.
   tailors:[],tailor_unlocks:p.catalog.tailor_unlocks
 })),
 ep('BatchGetSelectedProfiles','CSBatchGetProfileReq','CSBatchGetProfileRes',async(r,c)=>{
   if(!Array.isArray(r.account_ids)||r.account_ids.length>128)p.fail('Lista de jogadores inválida');
   const ids=[...new Set(r.account_ids.map(p.uid))],repo=require('../db/repo').getRepo();
   const {selectedProfile}=require('./_shared');
   const accounts=await Promise.all(ids.map(id=>repo.getById(id)));
   return {profiles:accounts.flatMap((a,index)=>{
     const profile=a&&selectedProfile(a);if(!profile)return [];
     return [{account_id:ids[index],avatar_profile:{...profile,is_selected:true,
       item_tag_info:r.need_item_tag_info?(profile.item_tag_info||[]):[]}}];
   })};
 }),
 ep('SetPregameShowChoices','CSSetPregameShowChoicesReq','Empty',(r,c)=>p.mutate(c,a=>{
   const changes={};
   for(const [field,min,max] of [['pregame_show_choices',1,8],['br_pregame_show_choices',101,109]]){
     const values=r[field]||[];
     if(!Array.isArray(values)||values.length>3)p.fail('Seleção de estatísticas inválida');
     if(!values.length)continue; // Native client sends only the changed mode.
     const clear=values.length===1&&values[0]===0;
     if(new Set(values).size!==values.length||values.some(v=>!Number.isInteger(v)||(!clear&&(v<min||v>max))))p.fail('Estatística inválida para o modo');
     changes[field]=[...values]; // [0] is the native explicit-clear sentinel.
   }
   if(Object.keys(changes).length)a.account_prefers={...a.account_prefers,...changes};
   return {};
 })),
 ep('ChooseCollectionLoadingCard','CSChooseCollectionLoadingCardsReq','CSChooseCollectionLoadingCardsRes',(r,c)=>p.mutate(c,a=>{
   if(!r.loading_card)p.fail('Cartão ausente');const id=p.uint(r.loading_card.cur_loading_card_id);
   p.owned(a,id,25);const pool=p.ids(r.loading_card.random_card_ids||[]);pool.forEach(v=>p.owned(a,v,25));
   a.selected_items ||= {};a.selected_items.loading_card=id;a.selected_items.random_loading_cards=pool;
   return {loading_card:id};
 })),
 ep('ChooseTitle','CSChooseTitleReq','Empty',(r,c)=>p.mutate(c,a=>{
   const id=p.uint(r.title);p.owned(a,id,16);a.selected_items ||= {};a.selected_items.title=id;return {};
 })),
 ep('ChooseCollectionFinalShots','CSChooseCollectionFinalShotsReq','CSChooseCollectionFinalShotsRes',(r,c)=>p.mutate(c,a=>{
   if(!Array.isArray(r.final_shots)||r.final_shots.length>128)p.fail('Lista inválida');
   const changed=r.final_shots.map(s=>{p.uint(s.weapon_id);p.uint(s.pre_final_shot_id);const id=p.uint(s.cur_final_shot_id);p.owned(a,id,23);return s;});
   a.selected_items ||= {};let final=[...(a.selected_items.final_shots||[])];
   for(const s of changed){final=final.filter(id=>id!==s.pre_final_shot_id);if(s.cur_final_shot_id)final.push(s.cur_final_shot_id);}
   a.selected_items.final_shots=[...new Set(final)];return {final_shots:a.selected_items.final_shots};
 })),
 ep('GetQuickMsgSettings','Empty','CSGetQuickMsgSettingsRes',(r,c)=>({quick_msg_settings:p.quickSettings(c.account)})),
 ep('ChooseQuickMsgs','CSChooseQuickMsgsReq','Empty',(r,c)=>p.mutate(c,a=>{
   const settings=p.validateQuick(r.quick_msg_settings);a.selected_items ||= {};a.selected_items.quick_msg_settings=settings;return {};
 })),
 ep('GetStarItems','Empty','CSGetStarItemsRes',(r,c)=>({star_items:c.account.star_items||[]})),
 ep('UpdateStarItems','CSUpdateStarItemsReq','Empty',(r,c)=>p.mutate(c,a=>{
   if(!Array.isArray(r.star_items)||r.star_items.length>128)p.fail('Lista de favoritos inválida');
   const seen=new Set(),updates=r.star_items.map(t=>{
     p.uint(t.tab_type);if(seen.has(t.tab_type))p.fail('Aba repetida');seen.add(t.tab_type);
     const items=p.ids(t.item_ids||[]);items.forEach(id=>p.owned(a,id));return {tab_type:t.tab_type,item_ids:items};
   });
   const byTab=new Map((a.star_items||[]).map(t=>[t.tab_type,t]));for(const t of updates)byTab.set(t.tab_type,t);
   a.star_items=[...byTab.values()];return {};
 })),
 ep('GetWishListItems','CSGetWishListItemsReq','CSGetWishListItemsRes',(r,c)=>({items:target(r,c).wish_list_items||[]})),
 ep('ChangeWishListItem','CSChangeWishListItemReq','Empty',(r,c)=>p.mutate(c,a=>{
   const add=p.ids(r.add_item_ids||[]),del=new Set(p.ids(r.del_item_ids||[]));add.forEach(p.known);
   const list=new Map((a.wish_list_items||[]).map(i=>[i.item_id,i]));for(const id of del)list.delete(id);
   // release_time is a catalog release timestamp, not the time of this request.
   for(const id of add)if(!list.has(id))list.set(id,{item_id:id});
   if(list.size>512)p.fail('Lista de desejos cheia');a.wish_list_items=[...list.values()];return {};
 })),
 ep('LikeProfile','CSLikeProfileReq','Empty',(r,c)=>{
   const target=p.uid(r.target_id);if(p.current().like(own(c),target,r.target_region))p.notify(c,target);return {};
 }),
 ep('GetLikedRecord','Empty','CSGetLikedRecordRes',(r,c)=>({liked_profile:{account_ids:p.current().liked(own(c))}})),
 ep('GetLevelRewardsConfig','Empty','CSGetLevelRewardsRes',()=>({level_rewards:p.catalog.level_rewards})),
 ep('GetCreditScoreInfo','Empty','CSGetCreditScoreInfoRes',(r,c)=>credit.current(c.account)),
 ep('GetWeaponExpInfo','Empty','CSGetAccountWeaponExpInfoRes',(r,c)=>({
   weapon_exp_info_list:c.account.weapon_exp_info_list||[],weapon_award_info_list:c.account.weapon_award_info_list||[],
   pinned_weapons:c.account.pinned_weapons||[],weapon_exp_rank_list:c.account.weapon_exp_rank_list||[]
 }))
]};

for(const e of module.exports.endpoints){
 if(['SetFriendAlias','RemoveFriendAlias'].includes(e.endpoint))e.resType='wing114.proto_AccountFriendRes';
 if(e.endpoint==='GetBlockList')e.resType='AccountInfoBasicBundleRes';
}
