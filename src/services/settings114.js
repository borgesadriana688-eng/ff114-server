'use strict';
const crypto=require('crypto');
const {fail,uid}=require('./pending114');
const STATUS={NONE:0,NOT_FOUND:1,DIFFERENT:2,SAME:3,CONFLICT:4};
const MAX_BYTES=1024*1024;
function version(v,required=true) {
  if(typeof v!=='string'||v.length>128||/[\x00-\x1f]/.test(v)||(required&&!v))fail('Versão de configurações inválida');
  return v;
}
function bytes(value,required=true) {
  if(!(value instanceof Uint8Array)&&!Array.isArray(value))fail('Configuração binária inválida');
  const b=Buffer.from(value);if(b.length>MAX_BYTES||(required&&!b.length))fail('Tamanho de configuração inválido');return b;
}
function transfer(v){if(!Number.isInteger(v)||v<0||v>4)fail('Estado de transferência inválido');return v;}
function createStore(db,types) {
  db.exec(`CREATE TABLE IF NOT EXISTS wing_settings114 (
    uid INTEGER PRIMARY KEY, version TEXT NOT NULL, payload BLOB NOT NULL,
    compressed INTEGER NOT NULL, revision INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS wing_hud_shares114 (
    uid INTEGER NOT NULL, hud_index INTEGER NOT NULL, code TEXT NOT NULL UNIQUE,
    version TEXT NOT NULL, payload BLOB NOT NULL, updated_at INTEGER NOT NULL,
    PRIMARY KEY(uid,hud_index));`);
  const account=db.prepare('SELECT nickname FROM accounts WHERE account_id=?');
  function owner(id){id=uid(id);if(!account.get(id))fail('Conta não encontrada',404);return id;}
  const read=db.prepare('SELECT * FROM wing_settings114 WHERE uid=?');
  function status(row,v){return !row?STATUS.NOT_FOUND:row.version===v?STATUS.SAME:STATUS.DIFFERENT;}
  function decode(type,b) {try{return types[type].decode(b);}catch {fail('Configuração protobuf inválida');}}
  const upload=db.transaction((id,r)=>{
    id=owner(id);const v=version(r.version),s=transfer(r.transfer_status||0),body=bytes(r.settings||[],false),row=read.get(id);
    if(!body.length)return {transfer_status:status(row,v),release_number:row?.revision||0};
    if(s===STATUS.NONE)fail('Upload precisa de confirmação de transferência');
    if(!Number.isInteger(r.release_number)||r.release_number<0)fail('Revisão inválida');
    const data=decode('settings',body);
    const compressed=['hud_1_zip','hud_2_zip','hud_3_zip','hud_vehicle_zip'].some(k=>data[k]?.length>0);
    if(row&&row.version===v&&body.equals(row.payload))return {transfer_status:STATUS.SAME,release_number:row.revision};
    if(row&&!r.force_update&&r.release_number!==row.revision)return {transfer_status:STATUS.CONFLICT,release_number:row.revision};
    const revision=(row?.revision||0)+1;if(revision>0x7fffffff)fail('Limite de revisão atingido',409);
    db.prepare(`INSERT INTO wing_settings114 VALUES (?,?,?,?,?,?) ON CONFLICT(uid) DO UPDATE SET
      version=excluded.version,payload=excluded.payload,compressed=excluded.compressed,revision=excluded.revision,updated_at=excluded.updated_at`)
      .run(id,v,body,Number(compressed),revision,Math.floor(Date.now()/1000));
    return {transfer_status:STATUS.SAME,release_number:revision};
  });
  function download(id,r) {
    id=owner(id);const v=version(r.version||'',false),s=transfer(r.transfer_status||0),row=read.get(id);
    if(!row)return {transfer_status:STATUS.NOT_FOUND,release_number:0};
    const result={version:row.version,release_number:row.revision,transfer_status:status(row,v)};
    if(s!==STATUS.NONE)Object.assign(result,{settings:row.payload,is_compressed:!!row.compressed,transfer_status:STATUS.SAME});
    return result;
  }
  const generate=db.transaction((id,r)=>{
    id=owner(id);const v=version(r.version),index=r.hud_index;
    if(!Number.isInteger(index)||index<0||index>2)fail('Slot de HUD inválido');
    const body=bytes(r.hud_settings),hud=decode('hud',body);
    try {const layout=JSON.parse(hud.hud_configs_json);if(!layout||typeof layout!=='object')throw new Error();}
    catch {fail('Layout de HUD inválido');}
    let code=db.prepare('SELECT code FROM wing_hud_shares114 WHERE uid=? AND hud_index=?').get(id,index)?.code;
    if(!code)do{code=crypto.randomBytes(8).toString('hex').toUpperCase();}while(db.prepare('SELECT 1 FROM wing_hud_shares114 WHERE code=?').get(code));
    db.prepare(`INSERT INTO wing_hud_shares114 VALUES (?,?,?,?,?,?) ON CONFLICT(uid,hud_index) DO UPDATE SET
      version=excluded.version,payload=excluded.payload,updated_at=excluded.updated_at`)
      .run(id,index,code,v,body,Math.floor(Date.now()/1000));
    return {share_code:code};
  });
  function use(id,r) {
    owner(id);const code=r.share_code;
    if(typeof code!=='string'||!/^[A-F0-9]{16}$/.test(code))fail('Código de HUD inválido');
    const row=db.prepare(`SELECT h.*,a.nickname FROM wing_hud_shares114 h
      JOIN accounts a ON a.account_id=h.uid WHERE h.code=?`).get(code);
    if(!row)fail('Código de HUD não encontrado',404);
    return {version:row.version,hud_settings:row.payload,share_author_id:row.uid,share_author_name:row.nickname};
  }
  return {upload:(...a)=>upload.immediate(...a),download,generate:(...a)=>generate.immediate(...a),use,
    list:id=>({share_code_info:db.prepare('SELECT hud_index,code AS share_code FROM wing_hud_shares114 WHERE uid=? ORDER BY hud_index').all(owner(id))})};
}
let store;
function current(types){return store ||= createStore(require('../db/accounts').db,types);}
module.exports={STATUS,createStore,current};
