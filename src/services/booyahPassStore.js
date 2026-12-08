'use strict';

// Dedicated pass ledger is authoritative: another legacy handler serializing an
// old account document cannot clear claimed rewards or revive a purchase.
// The caller must supply the SAME Node.js built-in SQLite connection as db/accounts.js.
function createStore(db, pass) {
  db.exec(`CREATE TABLE IF NOT EXISTS wing_booyah_state (
    account_id INTEGER NOT NULL, event_id INTEGER NOT NULL, state TEXT NOT NULL,
    PRIMARY KEY(account_id, event_id));`);
  const selectAccount = db.prepare('SELECT state FROM accounts WHERE account_id = ?');
  const selectPass = db.prepare('SELECT state FROM wing_booyah_state WHERE account_id = ? AND event_id = ?');
  const writePass = db.prepare(`INSERT INTO wing_booyah_state(account_id,event_id,state) VALUES(?,?,?)
    ON CONFLICT(account_id,event_id) DO UPDATE SET state=excluded.state`);
  const writeAccount = db.prepare('UPDATE accounts SET state = ? WHERE account_id = ?');
  const transaction = db.transaction((uid, now, operation) => {
    const row = selectAccount.get(uid);
    if (!row) { const e = new Error('Conta inexistente'); e.status = 404; throw e; }
    // Do not initialize or replace a damaged production account document.
    const account = JSON.parse(row.state);
    if (!account || typeof account !== 'object' || Array.isArray(account)) throw new Error('Invalid account state');
    const stored = selectPass.get(uid, pass.config.eventId);
    const state = stored ? JSON.parse(stored.state) : pass.initial(account, now);
    pass.validate(state);
    const before = JSON.stringify(account), previousState = JSON.stringify(state);
    const result = operation(state, account, now);
    if (!stored || previousState !== JSON.stringify(state)) writePass.run(uid, pass.config.eventId, JSON.stringify(state));
    if (before !== JSON.stringify(account)) writeAccount.run(JSON.stringify(account), uid);
    return {result, account, state, changed: before !== JSON.stringify(account)};
  });
  function run(uid, now, operation) {
    if (!Number.isSafeInteger(uid) || uid < 1) throw new Error('Invalid account ID');
    return transaction.immediate(uid, now, operation);
  }
  function read(uid) {
    const row = selectPass.get(uid, pass.config.eventId);
    if (!row) return null;
    const state = JSON.parse(row.state); pass.validate(state); return state;
  }
  function inventory(uid) { return Object.values(read(uid)?.inventory || {}); }
  return {run, read, inventory};
}
module.exports = {createStore};
