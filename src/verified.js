'use strict';
// OB50 role masks and badge subtypes come from the client's dump and OBB.
// Dedicated SQLite columns own this state. The JSON file is a legacy export.
const fs=require('fs'),path=require('path');
const PROFILE_ROLES=require('../config/profile-roles114.json');
const ROLE_BADGES=PROFILE_ROLES.filter(r=>r.badge);
// OBB PrivilegeIconConfig has multiple role bits for the same visible badge.
const BADGE_GROUPS=[...new Set(ROLE_BADGES.map(r=>r.icon))].map(icon=>ROLE_BADGES.filter(r=>r.icon===icon));
const VERIFIED_ROLE_MASK=ROLE_BADGES.reduce((mask,r)=>mask|r.value,0);
const VERIFIED_ROLE=8192;
const VERIFIED_BADGE_ID=Number(process.env.VERIFIED_BADGE_ID || 1001000091);
const IDS_FILE=path.resolve(process.env.VERIFIED_IDS_FILE || process.env.WING_VERIFIED_IDS_PATH || path.join(__dirname,'../verified_ids.json'));
let database=null;
function idOf(a){const n=Number(typeof a==='object'?(a.uid || a.account_id):a);return Number.isSafeInteger(n)&&n>0?n:0;}
function legacyIds(){
  if(!fs.existsSync(IDS_FILE))return new Set();
  const rows=JSON.parse(fs.readFileSync(IDS_FILE,'utf8'));
  if(!Array.isArray(rows))throw new TypeError('Lista legada de verificados inválida');
  return new Set(rows.map(idOf).filter(Boolean));
}
function parseState(row){const a=JSON.parse(row.state || '{}');if(!a || typeof a!=='object' || Array.isArray(a))throw new Error('Estado de jogador inválido');return a;}
function roleOf(a){return (Number(a?.role)||0)&524287;}
function defaultBadge(role){const r=[...ROLE_BADGES].reverse().find(r=>(role&r.value)!==0);return r?{badge_type:1,sub_type:r.value}:{badge_type:0,sub_type:0};}
function validBadge(a,b){
  if(!b || !Number.isInteger(b.badge_type) || !Number.isInteger(b.sub_type))return false;
  if(b.badge_type===0)return b.sub_type===0;
  if(b.badge_type===1)return ROLE_BADGES.some(r=>r.value===b.sub_type) && (roleOf(a)&b.sub_type)!==0;
  if(b.badge_type===2)return b.sub_type>=1 && b.sub_type<=8 && b.sub_type===Number(a.prime_level) && (a.prime===true || Number(a.prime_level)>0) && !(a.prime_privilege_hidden_list || []).includes(1);
  return false;
}
function getDisplayBadge(a){
  const prime={badge_type:2,sub_type:Number(a?.prime_level)};
  // An explicit native Unequip (0/0) must remain unequipped after save/login.
  if (a?.badge_info?.badge_type===2 && validBadge(a,prime)) return prime;
  if (validBadge(a,prime) && !a?.badge_info) return prime;
  if(validBadge(a,a?.badge_info))return {badge_type:a.badge_info.badge_type,sub_type:a.badge_info.sub_type};
  return defaultBadge(roleOf(a));
}
function applyRow(a,row){
  if(row && row.profile_role_flags!=null){
    a.role=Number(row.profile_role_flags);
    a.badge_info={badge_type:Number(row.profile_badge_type)||0,sub_type:Number(row.profile_badge_sub_type)||0};
    a.badge_update_time=Number(row.profile_badge_updated_at)||0;
  }
  return a;
}
function persist(db,uid,a){
  const badge=getDisplayBadge(a);a.badge_info=badge;
  a.role=roleOf(a);a.badge_update_time=Math.floor(Date.now()/1000);
  return db.prepare('UPDATE accounts SET profile_role_flags=?,profile_badge_type=?,profile_badge_sub_type=?,profile_badge_updated_at=? WHERE account_id=?')
    .run(a.role,badge.badge_type,badge.sub_type,a.badge_update_time,idOf(uid));
}
function configureDatabase(db){
  database=db;
  // This immediate transaction also serializes migration across HTTP/TCP/panel.
  db.transaction(()=>{
    const cols=new Set(db.prepare('PRAGMA table_info(accounts)').all().map(x=>x.name));
    for(const name of ['profile_role_flags','profile_badge_type','profile_badge_sub_type','profile_badge_updated_at'])
      if(!cols.has(name))db.exec('ALTER TABLE accounts ADD COLUMN '+name+' INTEGER');
    const pending=db.prepare('SELECT account_id,state FROM accounts WHERE profile_role_flags IS NULL').all();
    const old=pending.length?legacyIds():new Set();
    for(const row of pending){
      const a=parseState(row);
      if(old.has(row.account_id) && !(roleOf(a)&VERIFIED_ROLE_MASK))a.role=roleOf(a)|VERIFIED_ROLE;
      if(!validBadge(a,a.badge_info))a.badge_info=defaultBadge(roleOf(a));
      persist(db,row.account_id,a);
      db.prepare('UPDATE accounts SET state=? WHERE account_id=?').run(JSON.stringify(a),row.account_id);
    }
  }).immediate();
}
function resolve(a){
  if(a && typeof a==='object')return a;
  const row=database?.prepare('SELECT * FROM accounts WHERE account_id=?').get(idOf(a));
  return row?applyRow(parseState(row),row):null;
}
function getEffectiveRole(a){
  a=resolve(a);
  const granted=roleOf(a),equipped=getDisplayBadge(a);
  let visible=granted&~VERIFIED_ROLE_MASK;
  for(const group of BADGE_GROUPS){
    const owned=group.filter(r=>(granted&r.value)!==0);
    const selected=owned.find(r=>equipped.badge_type===1 && r.value===equipped.sub_type) || owned[0];
    if(selected)visible|=selected.value;
  }
  // This is a wire projection only. Never replace stored grants with it.
  return visible;
}
function hasVerifiedRole(a){return !!(getEffectiveRole(a)&VERIFIED_ROLE_MASK);}
function isVerified(a){return hasVerifiedRole(a);}
function getBadgeFields(a){
  // badge_id is an Elite Pass item; it is not the profile's verified badge.
  const cnt=Math.max(0,Number(a?.ep_badge_count)||0);
  return {badge_id:cnt>0?(Number(a?.ep_badge_id)||0):0,badge_cnt:cnt};
}
function loadVerifiedIds(){
  if(!database)return legacyIds();
  return new Set(database.prepare('SELECT account_id FROM accounts WHERE (COALESCE(profile_role_flags,0) & ?) != 0').all(VERIFIED_ROLE_MASK).map(x=>x.account_id));
}
function exportVerifiedIds(){
  const ids=[...loadVerifiedIds()].sort((a,b)=>a-b);
  fs.mkdirSync(path.dirname(IDS_FILE),{recursive:true});
  const tmp=IDS_FILE+'.'+process.pid+'.tmp';fs.writeFileSync(tmp,JSON.stringify(ids,null,2)+'\n');fs.renameSync(tmp,IDS_FILE);return ids;
}
function writeVerifiedIds(ids){
  if(!database)configureDatabase(require('./db/accounts').db);
  const wanted=new Set(ids.map(idOf).filter(Boolean));
  database.transaction(()=>{
    for(const row of database.prepare('SELECT * FROM accounts').all()){
      const a=applyRow(parseState(row),row),role=roleOf(a);
      a.role=wanted.has(row.account_id)?role|((role&VERIFIED_ROLE_MASK)||VERIFIED_ROLE):role&~VERIFIED_ROLE_MASK;
      if(a.role!==role || !validBadge(a,a.badge_info)){a.badge_info=defaultBadge(a.role);persist(database,row.account_id,a);database.prepare('UPDATE accounts SET state=? WHERE account_id=?').run(JSON.stringify(a),row.account_id);}
    }
  }).immediate();
  return exportVerifiedIds();
}
function addVerified(uid){const ids=loadVerifiedIds();ids.add(idOf(uid));return writeVerifiedIds([...ids]);}
function removeVerified(uid){const ids=loadVerifiedIds();ids.delete(idOf(uid));return writeVerifiedIds([...ids]);}
function badgeLabel(a){const b=getDisplayBadge(a);return b.badge_type===2?'Prime — Nível '+b.sub_type:ROLE_BADGES.find(r=>r.value===b.sub_type && b.badge_type===1)?.label || 'Sem selo';}
module.exports={IDS_FILE,VERIFIED_BADGE_ID,VERIFIED_ROLE,VERIFIED_ROLE_MASK,PROFILE_ROLES,ROLE_BADGES,configureDatabase,applyRow,persist,validBadge,defaultBadge,getDisplayBadge,badgeLabel,
 getEffectiveRole,hasVerifiedRole,isVerified,isVerifiedProfile:isVerified,getBadgeFields,loadVerifiedIds,exportVerifiedIds,writeVerifiedIds,addVerified,removeVerified};
