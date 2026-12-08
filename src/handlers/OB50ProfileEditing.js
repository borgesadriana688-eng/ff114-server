'use strict';
const {getRepo}=require('../db/repo');
function failure(message,status=400){const e=new Error(message);e.status=status;throw e;}
function socialInfo(a){
 const s=a.social_info||a.social_basic_info||{};
 return {...s,account_id:a.uid,gender:s.gender||0,language:s.language||0,time_online:s.time_online||0,time_active:s.time_active||0,mode_prefer:s.mode_prefer||0,signature:s.signature??a.signature??'',rank_show:s.rank_show??1,battle_tag:s.battle_tag||[],social_tag:s.social_tag||[],battle_tag_count:s.battle_tag_count||[],leaderboard_titles:s.leaderboard_titles||{}};
}
function socialResult(a){return {info:socialInfo(a),weapon_power_select_titles:a.weapon_power_select_titles||[],guild_war_select_titles:a.guild_war_select_titles||[]};}
async function target(req,ctx){if(!ctx.account)failure('Unauthorized',401);if(!req.account_id||String(req.account_id)===String(ctx.account.uid))return ctx.account;const a=await getRepo().getById(req.account_id);if(!a)failure('Player not found',404);return a;}
function updateSocial(req,ctx){
 if(!ctx.account)failure('Unauthorized',401);
 const next={...(ctx.account.social_info||ctx.account.social_basic_info||{})};
 for(const k of ['gender','language','time_online','time_active','mode_prefer','rank_show']) if(Object.hasOwn(req,k)){if(!Number.isInteger(req[k])||req[k]<0||req[k]>999)failure('Invalid '+k);next[k]=req[k];}
 if(Object.hasOwn(req,'signature')){if(typeof req.signature!=='string'||req.signature.length>256)failure('Invalid signature');next.signature=req.signature;}
 for(const k of ['battle_tag','social_tag'])if(Object.hasOwn(req,k)){if(!Array.isArray(req[k])||req[k].length>32||req[k].some(v=>!Number.isInteger(v)||v<0))failure('Invalid '+k);next[k]=req[k].slice();}
 ctx.account.social_info=next;
 if(Object.hasOwn(next,'signature'))ctx.account.signature=next.signature;
 ctx.savePlayer();return socialResult(ctx.account);
}
function gallery(a){
 const s=a.gallery_show_info||{};
 return {...s,version:1,left_info_items:s.left_info_items||[],right_info_items:s.right_info_items||[],bp_list:s.bp_list||[],br_ranking_stats:s.br_ranking_stats||{account_id:a.uid,season_id:a.br_rank_season||0,games_played:a.br_rank_matches||0,max_rank:a.br_rank_peak||a.rank||0,max_ranking_points:a.br_rank_rp||a.ranking_points||0},cs_ranking_stats:s.cs_ranking_stats||{season_id:a.cs_rank_season||0,ranking_stats:{}},weapon_exp:s.weapon_exp||{weapon_exp_info_list:[],weapon_award_info_list:[],pinned_weapons:[],weapon_exp_rank_list:[]},ach_entries_info:s.ach_entries_info||[],cs_peak_stats:s.cs_peak_stats||{account_id:a.uid}};
}
function validateGroups(groups){
 if(!Array.isArray(groups)||groups.length>64)failure('Invalid gallery');
 let count=0;
 return groups.map(g=>{
 if(!Number.isInteger(g.info_type)||g.info_type<1||g.info_type>12||!Array.isArray(g.items))failure('Invalid gallery group');
 const items=g.items.map(i=>{if(++count>200)failure('Too many gallery items');for(const k of ['type','sub_type','position_x','position_y'])if(i[k]!=null&&(!Number.isInteger(i[k])||i[k]<0||i[k]>4294967295))failure('Invalid gallery item');return JSON.parse(JSON.stringify(i));});
 return {info_type:g.info_type,items};
 });
}
function split(groups,extra){return groups.map(g=>({info_type:g.info_type,items:g.items.filter(i=>!!i.is_extra===extra)})).filter(g=>g.items.length);}
function saveGallery(req,ctx,single=false){
 if(!ctx.account)failure('Unauthorized',401);
 if(req.version!==1)failure('Unsupported gallery version');
 const groups=validateGroups(req.info_items||[]);
 const s=gallery(ctx.account);
 const left=split(groups,false),right=split(groups,true);
 if(single){for(const [key,list] of [['left_info_items',left],['right_info_items',right]]){const types=new Set(list.map(g=>g.info_type));s[key]=s[key].filter(g=>!types.has(g.info_type)).concat(list);}}
 else {s.left_info_items=left;s.right_info_items=right;}
 ctx.account.gallery_show_info=s;ctx.savePlayer();return {};
}
const ep=(endpoint,reqType,resType,handler)=>({endpoint,reqType,resType,handler});
module.exports={socialInfo,gallery,updateSocial,saveGallery,endpoints:[
 ep('UpdateSocialBasicInfo','CSUpdateSocialBasicInfoReq','CSSocialBasicInfoRes',updateSocial),
 ep('SetPlayerGalleryShowInfo','CSSetPlayerGalleryInfoSettingReq','Empty',(r,c)=>saveGallery(r,c)),
 // Native OB50 caller uses the repeated request even for command 913.
 ep('SetPlayerGalleryInfoSettingSingle','CSSetPlayerGalleryInfoSettingReq','Empty',(r,c)=>saveGallery(r,c,true))
]};
