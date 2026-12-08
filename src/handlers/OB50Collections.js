'use strict';
const { transaction } = require('./OB50Equipment');
function fail(message) { const e=new Error(message);e.status=400;throw e; }
function id(n) { if(!Number.isInteger(n)||n<0||n>0xffffffff)fail('Invalid collection item');return n; }
function list(values) {
 if(!Array.isArray(values)||values.length>128)fail('Invalid collection list');
 return values.map(id);
}
function random(values) {
 if(!Array.isArray(values)||values.length>128)fail('Invalid random collection');
 return values.map(v=>({collection_type:id(v.collection_type),unique_id:id(v.unique_id),skin_ids:list(v.skin_ids||[])}));
}
const endpoint=(name,fn)=>({endpoint:name,reqType:'CS'+name+'Req',resType:'CS'+name+'Res',
 handler:(req,ctx)=>transaction(ctx,a=>{a.selected_items ||= {};return fn(req,a.selected_items,a);})});
module.exports={endpoints:[
 endpoint('ChooseCollectionSuperEmote',(req,si)=>{
  if(!req.super_emote)fail('Missing super emote');
  const selected=id(req.super_emote.cur_super_emote_id);
  const pool=list(req.super_emote.random_emote_ids||[]);
  si.super_emote=selected;si.random_super_emotes=pool;
  return {super_emote:selected};
 }),
 endpoint('ChooseCollectionActions',(req,si)=>{
  si.collection_actions=list(req.collection_actions||[]);
  si.random_actions=random(req.random_actions||[]);
  return {collection_actions:si.collection_actions};
 }),
 endpoint('ChooseCollectionSkillSkins',(req,si)=>{
  si.collection_skill_skins=list(req.collection_skill_skins||[]);
  si.random_skill_skins=random(req.random_skill_skins||[]);
  return {collection_skill_skins:si.collection_skill_skins};
 }),
 endpoint('ChooseCollectionAvatarFrame',(req,si,a)=>{
  si.avatar_frame=id(req.avatar_frame);si.avatar_frame_prime_privilege=!!req.is_prime_privilege;
  return {account_id:a.uid||a.account_id,is_prime_privilege:si.avatar_frame_prime_privilege,avatar_frame:si.avatar_frame};
 })
]};
