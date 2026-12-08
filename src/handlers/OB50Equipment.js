'use strict';

const { buildAvatarProfile, buildSelectedItems, syncSelectedItemsFromProfile } = require('./_shared');
const { ROSTER_DEFINITIONS, buildCharacterProfile } = require('../services/characterRoster');
const MAX_PRESETS = 10;
const clone = value => JSON.parse(JSON.stringify(value));
function fail(message) { const e = new Error(message); e.status = 400; throw e; }
function uint(value) { return Number.isInteger(value) && value >= 0 && value <= 0xffffffff; }
function account(ctx) { if (!ctx.account) { const e = new Error('Unauthorized'); e.status = 401; throw e; } return ctx.account; }
function profiles(a) { return (a.profile && a.profile.profiles) || []; }
function findProfile(a, id) {
  if (!uint(id) || !id) fail('Invalid character');
  let p = profiles(a).find(p => Number(p.avatar_id) === id);
  if (!p) {
    // Preserve the private server's configured roster policy, but do not
    // manufacture an arbitrary character from an unknown numeric identifier.
    const def = ROSTER_DEFINITIONS.find(d => d.id === id);
    if (!def) fail('Character not in roster');
    if (!a.profile) a.profile = {};
    if (!Array.isArray(a.profile.profiles)) a.profile.profiles = [];
    p = buildCharacterProfile(def, false); a.profile.profiles.push(p);
  }
  return p;
}
function select(a, req) {
  const p = findProfile(a, req.avatar_id);
  for (const entry of profiles(a)) entry.is_selected = entry === p;
  syncSelectedItemsFromProfile(a, p);
  return { profile: buildAvatarProfile(p) };
}
function equip(a, req) {
  const slots = req.slot_ids || [], skills = req.skill_ids || [];
  if (!Array.isArray(slots) || !Array.isArray(skills) || slots.length !== skills.length || slots.length > 4 ||
      new Set(slots).size !== slots.length || slots.some(x => !uint(x) || x > 3) || skills.some(x => !uint(x))) fail('Invalid skill slots');
  const p = findProfile(a, req.avatar_id);
  const next = clone(p.equiped_skills || []);
  slots.forEach((slot, i) => {
    const old = next.find(s => Number(s.slot_id) === slot);
    if (old) old.skill_id = skills[i]; else next.push({slot_id: slot, skill_id: skills[i]});
  });
  p.equiped_skills = next.sort((a,b) => a.slot_id - b.slot_id);
  return { profiles: profiles(a).map(buildAvatarProfile) };
}
function schemas(a) {
  if (Array.isArray(a.preset_loadout_schemas)) return clone(a.preset_loadout_schemas);
  const p = profiles(a).find(p => p.is_selected) || profiles(a)[0];
  if (!p) return [];
  return [{entry_id: 1, avatar_id: Number(p.avatar_id), avatar_skills: clone(p.equiped_skills || []),
    pet_skill: Number(a.pet?.selected_skill_id) || 0, pet_id: Number(a.pet?.id) || 0,
    loadout_id: Number(a.selected_items?.loadouts?.[0]) || 0,
    load_out_v2: Number(a.selected_items?.load_out_v2) || 0, schema_name: 'Preset 1', is_selected: true, auto_mode: 0}];
}
function update(a, req) {
  const incoming = req.preset_schema;
  if (!Array.isArray(incoming) || incoming.length > MAX_PRESETS) fail('Invalid presets');
  const seen = new Set();
  for (const s of incoming) {
    if (!uint(s.entry_id) || !s.entry_id || seen.has(s.entry_id)) fail('Invalid preset ID');
    seen.add(s.entry_id); findProfile(a, s.avatar_id);
    if (typeof s.schema_name !== 'string' || s.schema_name.length > 64) fail('Invalid preset name');
    const skills = s.avatar_skills || [];
    if (!Array.isArray(skills) || skills.length > 4 || new Set(skills.map(x=>x.slot_id)).size !== skills.length ||
        skills.some(x=>!uint(x.slot_id) || x.slot_id > 3 || !uint(x.skill_id))) fail('Invalid preset skills');
  }
  if (incoming.filter(s=>s.is_selected).length > 1) fail('Multiple selected presets');
  const current = schemas(a);
  const selectedId = incoming.find(s=>s.is_selected)?.entry_id;
  for (const s of incoming) {
    const index = current.findIndex(x=>x.entry_id===s.entry_id);
    if (index < 0) current.push(clone(s)); else current[index] = clone(s);
  }
  if (current.length > MAX_PRESETS) fail('Too many presets');
  if (selectedId) for (const s of current) s.is_selected = s.entry_id === selectedId;
  a.preset_loadout_schemas = current;
}
function transaction(ctx, action) {
  const original = account(ctx), draft = clone(original);
  const result = action(draft); // All validation/mutation happens off-account.
  for (const key of ['profile','selected_items','preset_loadout_schemas','pet','pets']) {
    if (Object.hasOwn(draft,key)) original[key] = draft[key];
  }
  ctx.savePlayer(); return result;
}
function selectPreset(req, ctx) {
  return transaction(ctx, a => {
    const result = {is_success: true};
    let changed = false;
    if (req.select_profile) { result.select_profile = select(a, req.select_profile); changed = true; }
    if (req.equip_skill) { result.equip_skill = equip(a, req.equip_skill); changed = true; }
    if (req.choose_loadout) {
      const list = req.choose_loadout.loadouts || [];
      if (!Array.isArray(list) || list.length > 16 || list.some(x=>!uint(x))) fail('Invalid loadouts');
      a.selected_items ||= {}; a.selected_items.loadouts = list.slice();
      result.choose_loadout = {items: buildSelectedItems(a)}; changed = true;
    }
    if (req.select_pet) {
      const id = req.select_pet.pet_id;
      if (!uint(id)) fail('Invalid pet');
      const candidates = [a.pet, ...(Array.isArray(a.pets) ? a.pets : [])].filter(Boolean);
      const pet = candidates.find(p=>Number(p.id)===id);
      if (id && !pet) fail('Pet not owned');
      a.pet = pet ? {...pet, is_selected: !!req.select_pet.is_selected} : {id:0,is_selected:false};
      result.select_pet = {}; changed = true;
    }
    if (req.select_pet_skill) {
      const r = req.select_pet_skill;
      if (!a.pet || Number(a.pet.id)!==r.pet_id || !uint(r.skill_id)) fail('Invalid pet skill');
      if (r.skill_id && !(a.pet.skills||[]).some(s=>Number(s.skill_id)===r.skill_id) && Number(a.pet.selected_skill_id)!==r.skill_id) fail('Pet skill not owned');
      a.pet.selected_skill_id = r.skill_id; result.select_pet_skill = {}; changed = true;
    }
    if (req.update_preset_loadout) { update(a,req.update_preset_loadout); result.update_preset_loadout = {}; changed = true; }
    if (req.choose_load_out_v2) {
      const id=req.choose_load_out_v2.load_out_v2; if(!uint(id)) fail('Invalid loadout');
      a.selected_items ||= {}; a.selected_items.load_out_v2=id;
      result.choose_load_out_v2={load_out_v2:id}; changed=true;
    }
    if (!changed) fail('Empty preset selection');
    // Return final profiles, not a snapshot from before the skill update.
    if (result.select_profile) result.select_profile.profile=buildAvatarProfile(findProfile(a,req.select_profile.avatar_id));
    return result;
  });
}
const ep=(endpoint,reqType,resType,handler)=>({endpoint,reqType,resType,handler});
module.exports={selectPreset,schemas,select,equip,transaction,endpoints:[
  ep('GetSelectedItems','Empty','CSGetSelectedItemsRes',(r,c)=>({items:buildSelectedItems(account(c))})),
  ep('GetAvatarSkillOverWrite','Empty','CSGetAvatarSkillOverwriteInfoRes',(r,c)=>({avatar_skill_overwrite_info:account(c).avatar_skill_overwrite_info||[]})),
  ep('BatchEquipSkill','CSBatchEquipSkillReq','CSBatchEquipSkillRes',(r,c)=>transaction(c,a=>equip(a,r))),
  ep('GetPresetLoadoutInfo','Empty','CSGetPresetLoadoutInfoRes',(r,c)=>({preset_schema:schemas(account(c))})),
  ep('GetPresetLoadoutDesc','Empty','CSGetPresetLoadoutDescRes',(r,c)=>({tab_desc_list:[],entry_desc_list:[],settings:{region:account(c).region||'BR',build_max:MAX_PRESETS,build_default_avatar:Number(account(c).selected_items?.avatar_id)||102000004}})),
  ep('UpdatePresetLoadoutInfo','CSUpdatePresetLoadoutInfoReq','Empty',(r,c)=>transaction(c,a=>{update(a,r);return {};})),
  ep('UpdatePresetLoadoutName','CSUpdatePresetLoadoutNameReq','Empty',(r,c)=>transaction(c,a=>{
    if(typeof r.schema_name!=='string'||r.schema_name.length>64)fail('Invalid preset name');
    const list=schemas(a),s=list.find(s=>s.entry_id===r.entry_id);if(!s)fail('Preset not found');
    s.schema_name=r.schema_name;a.preset_loadout_schemas=list;return {};
  })),
  ep('SelectPresetLoadout','CSSelectPresetLoadoutReq','CSSelectPresetLoadoutRes',selectPreset)
]};
