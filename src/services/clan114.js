'use strict';

const p = require('./pending114');
const policy = require('../../config/clan114.json');
const schemas = require('../../protocol/protos/clan114.json').nested.wingclan.nested;
const {buildAccountInfoBasic} = require('../handlers/_shared');
const {iconFor} = require('./externalIcons114');
const array = x => Array.isArray(x) ? x : [];
const idOf = a => Number(a?.uid || a?.account_id || 0);
const clanId = a => Number(a?.clan?.id || a?.clan?.clan_id || a?.clan_id || 0);
const copy = p.copy;
const now = () => Math.floor(Date.now() / 1000);
const optionalId = x => !x || x === '0' ? 0 : p.uid(x);
function project(name, value) {
  const fields = schemas['F_proto_' + name].fields;
  return Object.fromEntries(Object.entries(value || {}).filter(([k,v]) => k in fields && v != null)
    .map(([k,v]) => [k, copy(v)]));
}
function role(g, account) {
  const id = idOf(account);
  if (!g.members.some(a => idOf(a) === id)) return 0;
  if (Number(g.clan.captain_id) === id) return 3;
  if (Number(g.clan.deputy_captain) === id) return 4;
  if (String(g.clan.vice_captains || '').split(/[,;\s]+/).map(Number).includes(id)) return 2;
  const raw = array(g.clan.members).find(m => Number(m.account_id || m.uid) === id);
  // A copied roster cannot appoint a second captain.
  return [2,4].includes(Number(raw?.member_type)) ? Number(raw.member_type) : 1;
}
function manager(g, a) {
  if (![2,3,4].includes(role(g,a))) p.fail('Somente responsáveis da guilda',403);
}
function publicBasic(a, viewer) {
  const basic = buildAccountInfoBasic(a);
  const icon = iconFor(a,viewer);
  return project('AccountInfoBasic', {...basic, account_id:idOf(a), region:a.region || '',
    external_id:'', external_icon:icon.external_icon, external_icon_info:icon,
    external_name:a.account_prefers?.hide_personal_info && idOf(a) !== viewer ? '' : basic.external_name});
}

// Guild copies live in account state in this server. Resolve the current captain's
// copy and current memberships in one SQLite snapshot; never trust ctx's login copy.
function run(ctx, action, write = false) {
  p.current(); // Explicit SQLite backend guard.
  const db = require('../db/accounts').db;
  db.exec(`CREATE TABLE IF NOT EXISTS wing_clan_application_reads (
    clan_id INTEGER NOT NULL, viewer_id INTEGER NOT NULL, applicant_id INTEGER NOT NULL,
    pending_key TEXT NOT NULL, read_at INTEGER NOT NULL,
    PRIMARY KEY(clan_id,viewer_id,applicant_id));`);
  const viewer = p.uid(ctx.account?.uid || ctx.account?.account_id);
  const changed = [];
  let own;
  const operation = db.transaction(() => {
    const loaded = new Map();
    function load(row) {
      if (!row) return null;
      if (!loaded.has(row.account_id)) {
        const a = JSON.parse(row.state);
        if (!a || Array.isArray(a) || idOf(a) !== row.account_id) throw Error('Invalid guild account state');
        loaded.set(row.account_id,{a,before:row.state});
      }
      return loaded.get(row.account_id).a;
    }
    function get(id) {
      return loaded.get(id)?.a || load(db.prepare('SELECT account_id,state FROM accounts WHERE account_id=?').get(id));
    }
    function scanInvitations() {
      return db.prepare(`SELECT account_id,state FROM accounts WHERE instr(COALESCE(state,''),'"clan_invitations"')>0`)
        .all().map(load);
    }
    function guild(id) {
      p.uid(id);
      const members = db.prepare(`SELECT account_id,state FROM accounts WHERE COALESCE(clan_id,0)>0
        OR instr(COALESCE(state,''),'"clan"')>0 OR instr(COALESCE(state,''),'"clan_id"')>0`)
        .all().map(load).filter(a => clanId(a) === id);
      const candidates = members.filter(a => Number(a.clan?.id || a.clan?.clan_id) === id);
      candidates.sort((a,b) => Number(Number(b.clan.captain_id) === idOf(b)) -
        Number(Number(a.clan.captain_id) === idOf(a)) || idOf(a)-idOf(b));
      if (!candidates.length) p.fail('Guilda não encontrada',404);
      return {id,clan:candidates[0].clan,owner:candidates[0],members};
    }
    own = get(viewer);
    if (!own) p.fail('Jogador não encontrado',404);
    const result = action({db,own,viewer,get,guild,scanInvitations});
    if (result?.then) throw Error('Guild transaction must be synchronous');
    if (write) {
      const update = db.prepare('UPDATE accounts SET state=?,clan_id=? WHERE account_id=?');
      for (const [id,row] of loaded) {
        const after = JSON.stringify(row.a);
        if (after !== row.before) { update.run(after,clanId(row.a),id); changed.push(id); }
      }
    }
    return result;
  });
  const result = write ? operation.immediate() : operation.deferred();
  if (write) ctx.account = own;
  for (const id of changed) p.notify(ctx,id);
  return result;
}
function requestedGuild(s, value) { return s.guild(optionalId(value) || clanId(s.own)); }
function live(entry, field) {
  if (entry.status != null && Number(entry.status) !== 0) return false;
  const stamp = Number(entry[field]);
  // The OBB RequestTimeout is 172800 seconds. Legacy entries without a timestamp
  // are retained; inventing a date would silently erase their pending requests.
  return !stamp || stamp + policy.RequestTimeout > now();
}
function pending(s, g) {
  const found = new Map();
  for (const e of array(g.clan.applications)) {
    const id = Number(e.account_id || e.uid), a = Number.isSafeInteger(id) && id > 0 ? s.get(id) : null;
    if (!a || clanId(a) || !live(e,'requested_at')) continue;
    found.set(id,{a,inviter:0,type:Number(e.application_type || 0),key:'a:'+(e.requested_at || 0)});
  }
  for (const a of s.scanInvitations()) {
    if (clanId(a)) continue;
    for (const e of array(a.clan_invitations)) {
      if (Number(e.clan_id) !== g.id || !live(e,'invited_at')) continue;
      const inviter = Number(e.inviter_id);
      if (!g.members.some(m => idOf(m) === inviter)) continue;
      // An explicit application takes precedence when both exist for a player.
      if (!found.has(idOf(a))) found.set(idOf(a),{a,inviter,type:0,key:'i:'+inviter+':'+(e.invited_at || 0)});
    }
  }
  return found;
}
function applications(req, ctx) {
  return run(ctx,s => {
    if (!optionalId(req.clan_id) && !clanId(s.own)) return {infos:[],application_read_list:[]};
    const g = requestedGuild(s,req.clan_id); manager(g,s.own);
    const entries = pending(s,g), members = new Set(g.members.map(idOf));
    const infos = [...entries].sort(([a],[b])=>a-b).map(([id,e]) => ({
      inviter_id:e.inviter, inviter_name:e.inviter ? String(s.get(e.inviter)?.nickname || '') : '',
      basic_info:publicBasic(e.a,s.viewer), application_type:e.type,
      friend_in_clan:array(e.a.friends).some(id=>members.has(Number(id)))
    }));
    const application_read_list = s.db.prepare('SELECT * FROM wing_clan_application_reads WHERE clan_id=? AND viewer_id=? ORDER BY applicant_id')
      .all(g.id,s.viewer).filter(r => entries.get(r.applicant_id)?.key === r.pending_key)
      .map(r=>({clan_id:g.id,viewer_id:s.viewer,applicant_id:r.applicant_id}));
    return {infos,application_read_list};
  });
}
function readApplications(req,ctx) {
  return run(ctx,s=>{
    const g = requestedGuild(s,req.clan_id); manager(g,s.own);
    const list = req.application_read_list || [];
    if (!Array.isArray(list) || list.length > 128) p.fail('Lista de leitura inválida'); // Local request bound.
    const entries = pending(s,g), selected = new Set();
    for (const row of list) {
      if (p.uid(row.clan_id) !== g.id || p.uid(row.viewer_id) !== s.viewer) p.fail('Leitor ou guilda inválidos',403);
      const id = p.uid(row.applicant_id);
      if (!entries.has(id)) p.fail('Solicitação pendente não encontrada',409);
      selected.add(id);
    }
    const upsert = s.db.prepare(`INSERT INTO wing_clan_application_reads VALUES(?,?,?,?,?)
      ON CONFLICT(clan_id,viewer_id,applicant_id) DO UPDATE SET pending_key=excluded.pending_key,read_at=excluded.read_at`);
    for (const id of selected) upsert.run(g.id,s.viewer,id,entries.get(id).key,now());
    for (const row of s.db.prepare('SELECT applicant_id,pending_key FROM wing_clan_application_reads WHERE clan_id=? AND viewer_id=?').all(g.id,s.viewer)) {
      if (entries.get(row.applicant_id)?.key !== row.pending_key)
        s.db.prepare('DELETE FROM wing_clan_application_reads WHERE clan_id=? AND viewer_id=? AND applicant_id=?').run(g.id,s.viewer,row.applicant_id);
    }
    return {};
  },true);
}
function memberInfo(g,a,viewer) {
  const raw = array(g.clan.members).find(m=>Number(m.account_id || m.uid)===idOf(a)) || {};
  return {...project('ClanMemberWithAccountInfo',raw),basic_info:publicBasic(a,viewer),
    clan_id:g.id,member_type:role(g,a),region:a.region || ''};
}
function memberList(g,viewer) {
  return [...g.members].sort((a,b)=>(role(g,b)===3)-(role(g,a)===3)||idOf(a)-idOf(b))
    .map(a=>memberInfo(g,a,viewer));
}
function mainPage(req,ctx) {
  return run(ctx,s=>{
    const g = requestedGuild(s,req.clan_id);
    const clan_info = project('ClanInfo',{...g.clan,clan_id:g.id,
      clan_name:g.clan.name || g.clan.clan_name || '',member_num:g.members.length});
    const result = {clan_info,member_list:req.need_members ? memberList(g,s.viewer) : []};
    // Activity and claimed rewards are separate persisted data, not derived from
    // honor points or fabricated from the OBB's static level/scale descriptions.
    if (clanId(s.own) === g.id) {
      result.activeness_records = array(g.clan.activeness_records).map(r=>project('ClanActivenessRecord',r));
      if (g.clan.activeness_refresh_time != null) result.activeness_refresh_time = g.clan.activeness_refresh_time;
      result.claimed_act_award_level = copy(array(g.clan.claimed_act_award_level));
    }
    return result;
  });
}
function members(req,ctx) {
  return run(ctx,s=>({member_list:memberList(requestedGuild(s,req.clan_id),s.viewer)}));
}
function clearReads(s,g,id) {
  s.db.prepare('DELETE FROM wing_clan_application_reads WHERE clan_id=? AND applicant_id=?').run(g.id,id);
}
function hasSpace(g) {
  const limit = Number(g.clan.capacity);
  if (!Number.isInteger(limit) || limit < 1) p.fail('Capacidade da guilda não configurada',409);
  if (g.members.length >= Math.min(limit,policy.MaxGuildMember)) p.fail('Guilda cheia',409);
}
function admit(s,g,a) {
  if (clanId(a)) p.fail('Jogador já pertence a uma guilda',409);
  hasSpace(g);
  // Drop stale/departed roster entries instead of resurrecting their membership.
  const roster = g.members.map(m=>{
    const old = array(g.clan.members).find(r=>Number(r.account_id || r.uid)===idOf(m)) || {};
    return {...copy(old),account_id:idOf(m),uid:idOf(m),member_type:role(g,m)};
  });
  roster.push({account_id:idOf(a),uid:idOf(a),member_type:1,join_at:now(),honor_point:0,race_point:0,last_gain_rp_at:0});
  g.clan.members = roster;
  g.clan.member_num = roster.length;
  g.clan.applications = array(g.clan.applications).filter(r=>Number(r.account_id || r.uid)!==idOf(a));
  a.clan_invitations = [];
  for (const m of [...g.members,a]) {
    const member = roster.find(r=>r.account_id===idOf(m));
    m.clan = {...copy(g.clan),role:({1:'member',2:'vice',3:'captain',4:'deputy'})[member.member_type]};
    m.clan_id = g.id;
  }
  clearReads(s,g,idOf(a));
}
function processApplication(req,ctx,accept) {
  return run(ctx,s=>{
    const g = requestedGuild(s,req.clan_id); manager(g,s.own);
    const id = p.uid(req.applicant_id), a = s.get(id);
    const entry = array(g.clan.applications).find(r=>Number(r.account_id || r.uid)===id && live(r,'requested_at'));
    if (accept) {
      if (!a || !entry) p.fail('Solicitação pendente não encontrada',409);
      admit(s,g,a);
    } else {
      g.clan.applications = array(g.clan.applications).filter(r=>Number(r.account_id || r.uid)!==id);
      clearReads(s,g,id);
    }
    return {};
  },true);
}
function processInvitation(req,ctx,accept) {
  return run(ctx,s=>{
    const g = requestedGuild(s,req.clan_id), inviter = p.uid(req.inviter_id);
    // is_admin is a native request flag, never an authorization grant.
    const id = optionalId(req.invitee_id) || s.viewer;
    if (req.is_admin || id !== s.viewer) manager(g,s.own);
    const a = s.get(id); if (!a) p.fail('Jogador não encontrado',404);
    const matching = e=>Number(e.clan_id)===g.id && Number(e.inviter_id)===inviter;
    const entry = array(a.clan_invitations).find(e=>matching(e) && live(e,'invited_at'));
    if (accept) {
      if (!entry || !g.members.some(m=>idOf(m)===inviter)) p.fail('Convite pendente não encontrado',409);
      if (req.is_clan_war_recruit) p.fail('Recrutamento de guerra requer implementação própria',409);
      admit(s,g,a);
    } else {
      a.clan_invitations = array(a.clan_invitations).filter(e=>!matching(e));
      clearReads(s,g,id);
    }
    return accept ? {clan_channel_secret:'',is_admin:!!req.is_admin} : {};
  },true);
}

module.exports = {applications,readApplications,mainPage,members,processApplication,processInvitation,run};
