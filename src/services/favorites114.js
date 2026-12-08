'use strict';
const p = require('./pending114');
const catalog = require('../../config/favorites114.json');
const avatars = new Set(catalog.avatar_ids), pets = new Set(catalog.pet_ids);
const weapons = new Set(catalog.weapon_ids), sets = new Set(catalog.clothes_set_ids);
function actor(ctx) {
  if (!ctx.account) p.fail('Unauthorized',401);
  return p.uid(ctx.account.uid || ctx.account.account_id);
}
function fresh(ctx) { return p.current().read(actor(ctx)); }
function known(id, catalog) {
  p.uint(id);
  if (!catalog.has(id)) p.fail('Identificador não encontrado no cliente 1.114.1');
  return id;
}
function mark(req) {
  if (typeof req.mark !== 'boolean') p.fail('Favorito inválido');
  return req.mark;
}
function active(entry) { return !Number(entry.end_time) || Number(entry.end_time)>Math.floor(Date.now()/1000); }
function markProfile(req,ctx) {
  actor(ctx);const id=known(req.avatar_id,avatars),value=mark(req);
  return p.mutate(ctx,a=>{
    const entries=(a.profile?.profiles||[]).filter(x=>Number(x.avatar_id)===id);
    if (!entries.length || (value && !entries.some(active))) p.fail('Personagem não possuído ou expirado',403);
    for (const entry of entries) entry.is_marked_star=value;
    return {};
  });
}
function markPet(req,ctx) {
  actor(ctx);const id=known(req.pet_id,pets),value=mark(req);
  return p.mutate(ctx,a=>{
    // The selected pet and the owned roster may be separate persisted copies.
    const entries=[...(Array.isArray(a.pets)?a.pets:[]),a.pet].filter(x=>x&&Number(x.id)===id);
    if (!entries.length || (value && !entries.some(active))) p.fail('Pet não possuído ou expirado',403);
    for (const entry of entries) entry.is_marked_star=value;
    return {};
  });
}
function updatePins(req,ctx) {
  actor(ctx);const ids=p.ids(req.pinned_weapons||[],weapons.size);
  ids.forEach(id=>known(id,weapons));
  return p.mutate(ctx,a=>{a.pinned_weapons=ids;return {};});
}
function updateSets(req,ctx) {
  actor(ctx);
  // UIModelNewVault.UploadClothesSetLovedItemsToServer writes 10001 (+0xC).
  if (req.tab_type!==catalog.clothes_set_tab) p.fail('Categoria de conjuntos inválida');
  const ids=p.ids(req.star_set_ids||[],sets.size);ids.forEach(id=>known(id,sets));
  return p.mutate(ctx,a=>{a.star_set_ids=ids;return {};});
}
function getSets(req,ctx) { return {star_set_ids:p.copy(fresh(ctx).star_set_ids||[])}; }
function ownPets(a) {
  const entries=new Map();
  for (const pet of Array.isArray(a.pets)?a.pets:[]) {
    if (pet && Number(pet.id)>0) entries.set(Number(pet.id),{...pet,is_selected:false});
  }
  if (a.pet && Number(a.pet.id)>0) {
    const id=Number(a.pet.id);entries.set(id,{...entries.get(id),...a.pet});
  }
  return [...entries.values()].map(p.copy);
}
function getPets(req,ctx) {
  const a=fresh(ctx),owned=ownPets(a);
  const unique=(entries,key)=>[...new Map(entries.map(x=>[key(x),x])).values()];
  // Only persisted ownership/equipment is exposed. Static catalog entries are
  // validation data, never automatically granted pets or cosmetics.
  const skins=unique([...(a.pet_skins||[]),...owned.filter(x=>x.skin_id).map(x=>({pet_id:x.id,skin_id:x.skin_id,is_selected:true}))],x=>x.pet_id+':'+x.skin_id);
  const actions=unique([...(a.pet_actions||[]),...owned.flatMap(x=>(x.actions||[]).map(id=>({pet_id:x.id,action_id:id})))],x=>x.pet_id+':'+x.action_id);
  const skills=unique([...(a.pet_skills||[]),...owned.flatMap(x=>(x.skills||[]).map(s=>({...s,pet_id:s.pet_id||x.id})))],x=>x.pet_id+':'+x.skill_id);
  return {pets:owned,skins,actions,skills};
}
function getProfiles(req,ctx) {
  actor(ctx);
  return p.mutate(ctx,a=>require('../handlers/GetProfiles').handler(req,{
    ...ctx,account:a,savePlayer(){} // Commit the fresh transaction, not a login snapshot.
  }));
}
async function loginProfile(req,ctx) {
  // LoginGet* is a public handshake route; the router does not populate account.
  const auth=ctx.req?.headers?.authorization||'';
  const token=auth.startsWith('Bearer ')?auth.slice(7).trim():'';
  const account=ctx.account||(token?await require('../db/repo').getRepo().getByToken(token):null);
  if (!account) return {};
  const a=fresh({...ctx,account});
  const result=await require('../handlers/LoginGetProfile').handler(req,{...ctx,account:a});
  result.pet_info=ownPets(a).find(pet=>Number(pet.id)===Number(a.pet?.id))||{};
  return result;
}
module.exports={markProfile,markPet,updatePins,updateSets,getSets,getPets,getProfiles,loginProfile};
