'use strict';

const crypto = require('crypto');
const p = require('./pending114');
// Local retention policy, not a client/Garena constant. No raw token or IP is retained here.
const RETAINED_SESSIONS = 50;
function device(request) {
  const memory = Number(request.memory || 0);
  if (!Number.isInteger(memory) || memory < 0 || memory > 0xffffffff) p.fail('Memória do dispositivo inválida');
  const text = key => {
    const value = request[key] == null ? '' : String(request[key]);
    if (value.length > 512) p.fail('Descrição do dispositivo muito longa');
    return value;
  };
  const info = {memory, device_model:text('device_model'), cpu_hardware:text('cpu_hardware')};
  return {info, fingerprint:crypto.createHash('sha256').update(JSON.stringify(info)).digest('hex')};
}

function createStore(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS wing_login_sessions114 (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id INTEGER NOT NULL, session_hash TEXT NOT NULL, fingerprint TEXT NOT NULL,
    login_at INTEGER NOT NULL, memory INTEGER NOT NULL, device_model TEXT NOT NULL, cpu_hardware TEXT NOT NULL,
    UNIQUE(account_id,session_hash));
    CREATE INDEX IF NOT EXISTS wing_login_sessions114_account ON wing_login_sessions114(account_id,seq DESC);`);
  const record = db.transaction((account, request, at) => {
    const id = p.uid(account.uid || account.account_id), {info,fingerprint} = device(request);
    if (!info.device_model && !info.cpu_hardware && !info.memory) return false;
    if (!account.token) throw new Error('Login history requires a successfully issued session');
    if (!Number.isSafeInteger(at) || at <= 0) throw new Error('Invalid login timestamp');
    const session = crypto.createHash('sha256').update(account.token).digest('hex');
    const inserted = db.prepare(`INSERT OR IGNORE INTO wing_login_sessions114
      (account_id,session_hash,fingerprint,login_at,memory,device_model,cpu_hardware) VALUES (?,?,?,?,?,?,?)`)
      .run(id,session,fingerprint,at,info.memory,info.device_model,info.cpu_hardware).changes;
    db.prepare(`DELETE FROM wing_login_sessions114 WHERE account_id=? AND seq NOT IN
      (SELECT seq FROM wing_login_sessions114 WHERE account_id=? ORDER BY seq DESC LIMIT ?)`)
      .run(id,id,RETAINED_SESSIONS);
    return !!inserted;
  });
  function read(id, request) {
    const rows = db.prepare('SELECT * FROM wing_login_sessions114 WHERE account_id=? ORDER BY seq DESC').all(p.uid(id));
    const current = device(request), hasDevice = current.info.memory || current.info.device_model || current.info.cpu_hardware;
    const currentKey = hasDevice ? current.fingerprint : rows[0]?.fingerprint;
    const unique = new Map();
    for (const row of rows) if (!unique.has(row.fingerprint)) unique.set(row.fingerprint,row);
    return {
      login_history:[...unique.values()].map(row => ({login_at:row.login_at,memory:row.memory,
        device_model:row.device_model,cpu_hardware:row.cpu_hardware,
        // Native EDevice.State: USING=3; NONE=0. Frequency/trust labels need separate evidence.
        state:row.fingerprint===currentKey?3:0})),
      has_unknown_device:false,
      // Observed device change between the two latest successful sessions; no trust inference.
      is_different_device:rows.length>1 && rows[0].fingerprint!==rows[1].fingerprint
    };
  }
  return {record:(account,request,at)=>record.immediate(account,request,at),read};
}
let store;
function current() {
  if (require('../../config/default').postgres?.url) throw new Error('loginHistory114 requires SQLite');
  return store ||= createStore(require('../db/accounts').db);
}
module.exports = {createStore,current,device,RETAINED_SESSIONS};
