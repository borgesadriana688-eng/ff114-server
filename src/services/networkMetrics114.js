'use strict';

// Native 1.114.1 NetworkMetricEvent: NONE, GS network/loading timeout,
// GS disconnect, CDN download failure and GCS upload failure (0..5).
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const uint = value => {
  if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) fail('Métrica de rede inválida');
  return value;
};

function createStore(db, clock = Date.now) {
  db.exec(`CREATE TABLE IF NOT EXISTS wing_network_metrics (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    event INTEGER NOT NULL,
    detail TEXT NOT NULL,
    match_mode INTEGER NOT NULL, game_mode INTEGER NOT NULL,
    group_mode INTEGER NOT NULL, map_id INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS wing_network_metrics_account ON wing_network_metrics(account_id,id);
  CREATE INDEX IF NOT EXISTS wing_network_metrics_time ON wing_network_metrics(created_at);`);
  const exists = db.prepare('SELECT 1 FROM accounts WHERE account_id=?');
  const insert = db.prepare(`INSERT INTO wing_network_metrics
    (account_id,created_at,event,detail,match_mode,game_mode,group_mode,map_id) VALUES (?,?,?,?,?,?,?,?)`);
  const expire = db.prepare('DELETE FROM wing_network_metrics WHERE created_at<?');
  // Local retention policies: 30 days, latest 100 per account, latest 5000 total.
  const trimAccount = db.prepare(`DELETE FROM wing_network_metrics WHERE id IN
    (SELECT id FROM wing_network_metrics WHERE account_id=? ORDER BY id DESC LIMIT -1 OFFSET 100)`);
  const trimGlobal = db.prepare(`DELETE FROM wing_network_metrics WHERE id IN
    (SELECT id FROM wing_network_metrics ORDER BY id DESC LIMIT -1 OFFSET 5000)`);
  const commit = db.transaction((uid, row) => {
    if (!exists.get(uid)) fail('Conta indisponível', 401);
    const now = Math.floor(clock() / 1000);
    insert.run(uid, now, row.event, row.detail, ...row.modes);
    expire.run(now - 30 * 86400);
    trimAccount.run(uid);
    trimGlobal.run();
    return {};
  });
  return {
    record(uid, req) {
      if (!Number.isSafeInteger(uid) || uid < 1) fail('Autenticação necessária', 401);
      const event = req.network_metric_event ?? 0, detail = req.network_detail ?? '';
      if (!Number.isInteger(event) || event < 0 || event > 5) fail('Evento de rede inválido');
      if (typeof detail !== 'string' || Buffer.byteLength(detail, 'utf8') > 8192) fail('Detalhe de rede inválido');
      const modes = ['match_mode', 'game_mode', 'group_mode', 'map_id'].map(key => uint(req[key] ?? 0));
      // A storage error propagates; the client receives no false success.
      return commit.immediate(uid, { event, detail, modes });
    }
  };
}

let live;
function report(req, ctx) {
  if (!ctx.account) fail('Autenticação necessária', 401);
  live ||= createStore(require('../db/accounts').db);
  return live.record(Number(ctx.account.uid || ctx.account.account_id), req);
}
module.exports = { createStore, report };
