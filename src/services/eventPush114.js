'use strict';

// Registration lifecycle only. No external notification is sent here.
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
function text(value, max, required) {
  if (typeof value !== 'string' || (required && !value.trim()) || Buffer.byteLength(value, 'utf8') > max || value.includes('\0'))
    fail('Registro de dispositivo inválido');
  return value;
}
function accountID(uid) {
  if (!Number.isSafeInteger(uid) || uid < 1) fail('Autenticação necessária', 401);
  return uid;
}

function createStore(db, clock = Date.now) {
  db.exec(`CREATE TABLE IF NOT EXISTS wing_event_push_devices (
    account_id INTEGER NOT NULL, device_id TEXT NOT NULL,
    token TEXT NOT NULL UNIQUE, language TEXT NOT NULL,
    group_invite_push_switch INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    PRIMARY KEY(account_id,device_id)
  )`);
  const exists = db.prepare('SELECT 1 FROM accounts WHERE account_id=?');
  const moveToken = db.prepare('DELETE FROM wing_event_push_devices WHERE token=? AND (account_id<>? OR device_id<>?)');
  const save = db.prepare(`INSERT INTO wing_event_push_devices VALUES (?,?,?,?,?,?)
    ON CONFLICT(account_id,device_id) DO UPDATE SET token=excluded.token,
    language=excluded.language,group_invite_push_switch=excluded.group_invite_push_switch,updated_at=excluded.updated_at`);
  // Local bound, not a value extracted from EventPushSettingDesc.
  const trim = db.prepare(`DELETE FROM wing_event_push_devices WHERE account_id=? AND device_id IN
    (SELECT device_id FROM wing_event_push_devices WHERE account_id=? ORDER BY updated_at DESC,rowid DESC LIMIT -1 OFFSET 16)`);
  const remove = db.prepare('DELETE FROM wing_event_push_devices WHERE account_id=? AND device_id=?');
  const register = db.transaction((uid, req) => {
    if (!exists.get(uid)) fail('Conta indisponível', 401);
    // A token can only address one account/device, including after account changes.
    moveToken.run(req.token, uid, req.device_id);
    save.run(uid, req.device_id, req.token, req.language, Number(req.group_invite_push_switch), Math.floor(clock() / 1000));
    trim.run(uid, uid);
    return {};
  });
  return {
    register(uid, req) {
      accountID(uid);
      const token = text(req.token, 4096, true), device_id = text(req.device_id, 256, true);
      const language = text(req.language ?? '', 64, false), enabled = req.group_invite_push_switch ?? false;
      if (typeof enabled !== 'boolean') fail('Preferência de notificação inválida');
      return register.immediate(uid, { token, device_id, language, group_invite_push_switch: enabled });
    },
    revoke(uid, req) {
      accountID(uid);
      const device = text(req.device_id, 256, true);
      if (!exists.get(uid)) fail('Conta indisponível', 401);
      remove.run(uid, device);
      return {};
    }
  };
}

let live;
function execute(action, req, ctx) {
  if (!ctx.account) fail('Autenticação necessária', 401);
  live ||= createStore(require('../db/accounts').db);
  const uid = Number(ctx.account.uid || ctx.account.account_id);
  return live[action](uid, req);
}
module.exports = { createStore, execute };
