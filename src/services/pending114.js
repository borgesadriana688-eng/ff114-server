'use strict';
const catalog = require('../../config/pending114.json');
const globalItems = require('../../config/items.json').items;
const copy = x => JSON.parse(JSON.stringify(x));
function fail(message, status=400) { const e=new Error(message); e.status=status; throw e; }
function uint(n) { if (!Number.isInteger(n)||n<0||n>0xffffffff) fail('Identificador inválido'); return n; }
function ids(values, max=512) {
  if (!Array.isArray(values)||values.length>max) fail('Lista inválida');
  return [...new Set(values.map(uint))];
}
function uid(value) { const n=Number(value);if(!Number.isSafeInteger(n)||n<1)fail('Conta inválida');return n; }
function known(id) { uint(id);if(!catalog.items[id])fail('Item não encontrado no cliente 1.114.1');return catalog.items[id]; }
function createStore(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS wing_profile_likes (
    actor INTEGER NOT NULL,target INTEGER NOT NULL,created_at INTEGER NOT NULL,
    PRIMARY KEY(actor,target));
    CREATE INDEX IF NOT EXISTS wing_profile_likes_target ON wing_profile_likes(target);`);
  const readRow=db.prepare('SELECT state,region FROM accounts WHERE account_id=?');
  const write=db.prepare('UPDATE accounts SET state=? WHERE account_id=?');
  function read(id) {
    const row=readRow.get(uid(id));if(!row)fail('Jogador não encontrado',404);
    const account=JSON.parse(row.state);if(!account||Array.isArray(account))throw new Error('Invalid account state');
    return account;
  }
  const run=db.transaction((id,action)=>{
    const a=read(id),before=JSON.stringify(a),result=action(a),after=JSON.stringify(a);
    if(after!==before)write.run(after,id);
    return {account:a,result,changed:after!==before};
  });
  const like=db.transaction((actor,target,region)=>{
    actor=uid(actor);target=uid(target);if(actor===target)fail('Não é possível curtir seu próprio perfil');
    read(actor);const a=read(target);
    if(region && a.region && region!==a.region)fail('Região do jogador inválida');
    return db.prepare('INSERT OR IGNORE INTO wing_profile_likes VALUES (?,?,?)')
      .run(actor,target,Math.floor(Date.now()/1000)).changes;
  });
  return {read,run:(id,action)=>run.immediate(uid(id),action),like:(...args)=>like.immediate(...args),
    liked:id=>db.prepare('SELECT target FROM wing_profile_likes WHERE actor=? ORDER BY created_at DESC,target').all(uid(id)).map(r=>r.target),
    likeCount:id=>db.prepare('SELECT count(*) AS n FROM wing_profile_likes WHERE target=?').get(uid(id)).n};
}
let store;
function current() {
  if(require('../../config/default').postgres?.url)throw new Error('pending114 requires the deployed SQLite account store');
  return store ||= createStore(require('../db/accounts').db);
}
function notify(ctx,id) {
  const bus=require('../bus/instance').getBus();
  if(bus)bus.publishPS('player.updated','PlayerUpdated',{account_id:id}).catch(e=>ctx.logger.warn(`[pending114] ${e.message}`));
}
function mutate(ctx, action) {
  const id=uid(ctx.account?.uid||ctx.account?.account_id),out=current().run(id,action);
  // Already committed from the latest DB row. Never re-save the router snapshot.
  if(out.changed){ctx.account=out.account;notify(ctx,id);}
  return out.result;
}
function owned(a,id,subtype) {
  if(!id)return;
  const entry=known(id);if(subtype && (entry[0]!==9||entry[1]!==subtype))fail('Tipo de item incorreto');
  if(id===901000276&&!a.admin_cosmetics?.angelical_banner)fail('Item não concedido',403);
  if(id===902000306&&!a.admin_cosmetics?.angelical_avatar)fail('Item não concedido',403);
  const now=Math.floor(Date.now()/1000);
  const sources=[...globalItems,...(a.backpack?.items||[]),...(a.prime_owned_items||[]),...(a.commerce_owned_items||[])];
  const found=sources.some(i=>Number(i.id)===id && Number(i.cnt)>0 && (!Number(i.expire_time)||Number(i.expire_time)>now));
  if(!found) {
    const inventory=require('../handlers/OB50BooyahPass').getStore().inventory(a.uid||a.account_id);
    if(!inventory.some(i=>Number(i.id)===id&&Number(i.cnt)>0&&(!Number(i.expire_time)||Number(i.expire_time)>now)))fail('Item não possuído',403);
  }
}
const quickIds=new Set(catalog.quick_chat.rows.filter(r=>/^\d+$/.test(r.id)).map(r=>Number(r.id)));
for(const d of catalog.quick_defaults)for(const id of [...d.list,...d.roulette])quickIds.add(id);
function quickSettings(a) { return copy(a.selected_items?.quick_msg_settings||{voice:0,mode_settings:catalog.quick_defaults}); }
function validateQuick(settings) {
  if(!settings)fail('Configuração ausente');uint(settings.voice);
  if(!Array.isArray(settings.mode_settings)||settings.mode_settings.length>catalog.quick_defaults.length)fail('Categorias inválidas');
  const modes=new Set();
  const result={voice:settings.voice,mode_settings:settings.mode_settings.map(s=>{
    if(modes.has(s.mode))fail('Categoria repetida');modes.add(s.mode);
    const def=catalog.quick_defaults.find(d=>d.mode===s.mode);if(!def)fail('Categoria desconhecida');
    const slots=(values,max)=>{
      if(!Array.isArray(values)||values.length>max)fail('Lista de mensagens inválida');
      return values.map(uint); // Keep duplicate/empty slots in their selected positions.
    };
    const list=slots(s.list||[],def.list.length),roulette=slots(s.roulette||[],def.roulette.length);
    if([...list,...roulette].some(id=>id&&!quickIds.has(id)))fail('Mensagem desconhecida');
    return {mode:s.mode,list,roulette};
  })};
  return result;
}
module.exports={catalog,copy,fail,uint,ids,uid,known,createStore,current,mutate,notify,owned,quickSettings,validateQuick};
