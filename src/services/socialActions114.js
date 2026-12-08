'use strict';

const p = require('./pending114');
const {getRepo} = require('../db/repo');
const list = (a,key) => [...new Set((Array.isArray(a?.[key]) ? a[key] : []).map(Number).filter(x=>Number.isSafeInteger(x)&&x>0))];
const has = (a,key,id) => list(a,key).includes(id);
const remove = (a,key,id) => { a[key]=list(a,key).filter(x=>x!==id); };
const add = (a,key,id) => { a[key]=[...new Set([...list(a,key),id])]; };
function own(ctx) { return p.uid(ctx.account?.uid || ctx.account?.account_id); }
function peer(ctx,value) { const id=p.uid(value);if(id===own(ctx))p.fail('A conta de destino deve ser outro jogador');return id; }
function actor(ctx,value) { if(Number(value) && p.uid(value)!==own(ctx))p.fail('Remetente inválido',403); }
function pairBlocked(a,b) { return has(a,'blocked_players',Number(b.uid||b.account_id)) || has(b,'blocked_players',Number(a.uid||a.account_id)); }

// Deployed account store is SQLite. Read and commit both sides in one immediate
// transaction, so requests, acceptances and blocks cannot race one another.
// No calls to ctx.savePlayer(): its login snapshot may predate this transaction.
function transaction(ctx,other,action) {
  p.current(); // Explicit backend guard, shared with the other 1.114 services.
  const db=require('../db/accounts').db,id=own(ctx);
  const read=db.prepare('SELECT state FROM accounts WHERE account_id=?');
  const write=db.prepare('UPDATE accounts SET state=? WHERE account_id=?');
  const changed=[];
  const result=db.transaction(()=>{
    const ids=[...new Set([id,...(other ? [p.uid(other)] : [])])];
    const rows=ids.map(uid=>{
      const row=read.get(uid);if(!row)p.fail('Jogador não encontrado',404);
      const a=JSON.parse(row.state);return {uid,a,before:row.state};
    });
    const result=action(rows[0].a,rows[1]?.a);
    for(const row of rows){const after=JSON.stringify(row.a);if(after!==row.before){write.run(after,row.uid);changed.push(row.uid);}}
    ctx.account=rows[0].a;return result;
  }).immediate();
  for(const uid of changed)p.notify(ctx,uid);
  return result;
}
function requireFriend(a,id) { if(!has(a,'friends',id))p.fail('Jogador não está na lista de amigos',409); }
function metadata(a) {
  const friends=new Set(list(a,'friends'));
  return {star_friends:list(a,'star_friends').filter(id=>friends.has(id)),
    friends_alias_info:(Array.isArray(a?.friends_alias_info)?a.friends_alias_info:[]).filter(x=>x&&friends.has(Number(x.account_id)))
      .map(x=>({account_id:Number(x.account_id),alias:String(x.alias)}))};
}
function alias(ctx,id,value) {
  id=peer(ctx,id);
  // Local validation policy, not a purported native text-length constant.
  if(value!==null && (typeof value!=='string'||!value.trim()||Buffer.byteLength(value,'utf8')>128||/[\x00-\x1f\x7f<>]/.test(value)))p.fail('Apelido inválido');
  transaction(ctx,id,a=>{requireFriend(a,id);
    a.friends_alias_info=metadata(a).friends_alias_info.filter(x=>x.account_id!==id);
    if(value!==null)a.friends_alias_info.push({account_id:id,alias:value.trim()});
  });
}
function star(ctx,id,enabled) {
  id=peer(ctx,id);transaction(ctx,id,a=>{requireFriend(a,id);(enabled?add:remove)(a,'star_friends',id);});return {};
}
function block(ctx,id,enabled) {
  id=peer(ctx,id);transaction(ctx,id,(a,b)=>{
    (enabled?add:remove)(a,'blocked_players',id);
    if(enabled){remove(a,'requests',id);remove(b,'requests',own(ctx));}
  });return {};
}
async function blockList(ctx) {
  const a=await getRepo().getById(own(ctx));
  const ids=list(a,'blocked_players'),infos=[];
  for(let i=0;i<ids.length;i+=128){
    const info=await require('./socialBatch114').accounts({account_ids:ids.slice(i,i+128)},ctx);
    infos.push(...info.account_info_basic);
  }
  return {infos};
}
async function blockedIDs(ctx) {
  return {blocked_list:list(await getRepo().getById(own(ctx)),'blocked_players')};
}
async function isBlocked(a,b) {
  const rows=await getRepo().getByIds([p.uid(a),p.uid(b)]);
  return rows.length!==2 || pairBlocked(rows[0],rows[1]);
}
function request(ctx,r) {
  actor(ctx,r.adder);const id=peer(ctx,r.addee);
  return transaction(ctx,id,(a,b)=>{
    if(pairBlocked(a,b))p.fail('Contato bloqueado',403);
    if(has(a,'friends',id))return false;
    const fresh=!has(b,'requests',own(ctx));add(b,'requests',own(ctx));return fresh;
  });
}
function confirm(ctx,r) {
  actor(ctx,r.addee);const id=peer(ctx,r.adder);
  transaction(ctx,id,(a,b)=>{
    if(pairBlocked(a,b))p.fail('Contato bloqueado',403);
    const already=has(a,'friends',id)&&has(b,'friends',own(ctx));
    if(!already&&!has(a,'requests',id))p.fail('Solicitação de amizade não encontrada',409);
    add(a,'friends',id);add(b,'friends',own(ctx));remove(a,'requests',id);remove(b,'requests',own(ctx));
  });return id;
}
function unfriend(ctx,r) {
  actor(ctx,r.remover);const id=peer(ctx,r.removee);
  transaction(ctx,id,(a,b)=>{for(const [account,target] of [[a,id],[b,own(ctx)]]){
    remove(account,'friends',target);remove(account,'star_friends',target);remove(account,'requests',target);
    account.friends_alias_info=metadata(account).friends_alias_info;
  }});return id;
}
function declineAll(ctx) { transaction(ctx,null,a=>{a.requests=[];});return {}; }
module.exports={metadata,alias,star,block,blockList,blockedIDs,isBlocked,request,confirm,unfriend,declineAll,transaction};
