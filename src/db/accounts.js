const { BR_SEASON, CS_SEASON } = require('../services/rankSeasons');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Database = require('./sqlite-compat');

const config = require('../../config/default');
const logger = require('../logger');

// Account ids start at 10000001 (AUTOINCREMENT seeded to 10000000).
const ACCOUNT_ID_BASE = 10000000;

const DB_FILE =
  (config.db && config.db.file) ||
  path.join(__dirname, '..', '..', 'data', 'accounts.db');

// Ensure the data directory exists.
fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });

const db = new Database(DB_FILE);
db.pragma('journal_mode = WAL');
db.pragma('busy_timeout = 10000');

db.exec(`
  CREATE TABLE IF NOT EXISTS accounts (
    account_id     INTEGER PRIMARY KEY AUTOINCREMENT,
    open_id        TEXT UNIQUE,
    open_id_type   TEXT,
    nickname       TEXT,
    plat_id        INTEGER,
    region         TEXT,
    language       TEXT,
    device_id      TEXT,
    client_version TEXT,
    level          INTEGER DEFAULT 1,
    clan_id        INTEGER DEFAULT 0,
    created_at     INTEGER,
    last_login_at  INTEGER,
    raw_login      TEXT
  );
`);

// --- migration: add columns introduced by the player-state model ----------
// Safe, idempotent. Existing rows/columns are preserved; we only ADD columns
// that are missing. `state` holds the full player document as JSON (see
// src/db/player.js); token/token_created_at index the issued login token so
// player.getByToken() is a single indexed lookup.
const MIGRATION_COLUMNS = [
  ['token', 'TEXT'],
  ['token_created_at', 'INTEGER'],
  ['state', 'TEXT'],
  // V18 �?" modo ranqueado. Todas as colunas tA�m default 0 (unranked) e sA�o
  // seguras pra rows existentes. A migration equivalente em SQL fica em
  // migrations/003_add_ranked.sql pra referA�ncia / DBAs, mas Ac ESTE array que
  // Ac aplicado no boot; rodar o .sql A� mA�o Ac opcional.
  ['br_rank_tier',    'INTEGER NOT NULL DEFAULT 0'],
  ['br_rank_rp',      'INTEGER NOT NULL DEFAULT 0'],
  ['br_rank_peak',    'INTEGER NOT NULL DEFAULT 0'],
  ['br_rank_season',  `INTEGER NOT NULL DEFAULT ${BR_SEASON}`],
  ['br_rank_matches', 'INTEGER NOT NULL DEFAULT 0'],
  ['cs_rank_tier',    'INTEGER NOT NULL DEFAULT 0'],
  ['cs_rank_rp',      'INTEGER NOT NULL DEFAULT 0'],
  ['cs_rank_peak',    'INTEGER NOT NULL DEFAULT 0'],
  ['cs_rank_season',  `INTEGER NOT NULL DEFAULT ${CS_SEASON}`],
  ['cs_rank_matches', 'INTEGER NOT NULL DEFAULT 0'],
  ['cs_rank_star',    'INTEGER NOT NULL DEFAULT 0'],
  ['cs_rank_protect', 'INTEGER NOT NULL DEFAULT 0'],
  ['cs_rank_streak',  'INTEGER NOT NULL DEFAULT 0']
];
const migrateAccounts = db.transaction(function migrateAccounts() {
  const existing = new Set(
    db.prepare('PRAGMA table_info(accounts)').all().map((c) => c.name)
  );
  for (const [name, type] of MIGRATION_COLUMNS) {
    if (!existing.has(name)) {
      db.exec(`ALTER TABLE accounts ADD COLUMN ${name} ${type}`);
      logger.info(`[db] migrated accounts: added column ${name}`);
    }
  }
  // Index the token column for fast Bearer-token resolution.
  db.exec('CREATE INDEX IF NOT EXISTS idx_accounts_token ON accounts(token)');

  // V18 �?" histA3rico de partidas ranqueadas + views de leaderboard. Tudo
  // IF NOT EXISTS pra ser idempotente.
  db.exec(`
    CREATE TABLE IF NOT EXISTS rank_history (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      match_id     TEXT    NOT NULL,
      account_id   INTEGER NOT NULL,
      mode         TEXT    NOT NULL CHECK (mode IN ('cs', 'br')),
      rp_before    INTEGER NOT NULL,
      rp_delta     INTEGER NOT NULL,
      rp_after     INTEGER NOT NULL,
      tier_before  INTEGER NOT NULL,
      tier_after   INTEGER NOT NULL,
      kills        INTEGER NOT NULL DEFAULT 0,
      result       INTEGER NOT NULL,
      is_mvp       INTEGER NOT NULL DEFAULT 0,
      season       INTEGER NOT NULL,
      created_at   INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS rank_history_uq
      ON rank_history(match_id, account_id, mode);
    CREATE INDEX IF NOT EXISTS rank_history_by_account
      ON rank_history(account_id, created_at DESC);
  `);
  db.exec(`
    DROP VIEW IF EXISTS v_rank_leaderboard_cs;
    CREATE VIEW v_rank_leaderboard_cs AS
      SELECT account_id, nickname,
             cs_rank_tier AS tier, cs_rank_rp AS rp,
             cs_rank_peak AS peak, cs_rank_matches AS matches, cs_rank_season AS season
      FROM accounts
      WHERE cs_rank_matches > 0
      ORDER BY cs_rank_rp DESC, cs_rank_matches ASC;
    DROP VIEW IF EXISTS v_rank_leaderboard_br;
    CREATE VIEW v_rank_leaderboard_br AS
      SELECT account_id, nickname,
             br_rank_tier AS tier, br_rank_rp AS rp,
             br_rank_peak AS peak, br_rank_matches AS matches, br_rank_season AS season
      FROM accounts
      WHERE br_rank_season = ${BR_SEASON} AND (br_rank_matches > 0 OR br_rank_rp > 0 OR br_rank_tier > 1)
      ORDER BY br_rank_tier DESC, br_rank_rp DESC, account_id ASC;
    CREATE INDEX IF NOT EXISTS idx_rank_br_order ON accounts(br_rank_season, br_rank_tier DESC, br_rank_rp DESC, account_id ASC);
  `);
});

migrateAccounts.immediate();

// Seed the AUTOINCREMENT sequence so the first inserted account_id is 10000001.
// sqlite_sequence exists once an AUTOINCREMENT table has been created above.
try {
  db.prepare(
    `INSERT INTO sqlite_sequence (name, seq)
     SELECT 'accounts', ?
     WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'accounts')`
  ).run(ACCOUNT_ID_BASE);
} catch (err) {
  logger.warn(`[db] could not seed account_id sequence: ${err.message}`);
}

logger.info(`[db] accounts store ready at ${DB_FILE}`);

const selectByIdStmt = db.prepare('SELECT * FROM accounts WHERE account_id = ?');
const selectByOpenIdStmt = db.prepare('SELECT * FROM accounts WHERE open_id = ?');

const insertStmt = db.prepare(`
  INSERT INTO accounts
    (open_id, open_id_type, nickname, plat_id, region, language, device_id,
     client_version, level, clan_id, created_at, last_login_at, raw_login)
  VALUES
    (@open_id, @open_id_type, @nickname, @plat_id, @region, @language, @device_id,
     @client_version, @level, @clan_id, @created_at, @last_login_at, @raw_login)
`);

// On update we keep existing values when the incoming login omits a field.
const updateStmt = db.prepare(`
  UPDATE accounts SET
    open_id_type   = COALESCE(@open_id_type, open_id_type),
    nickname       = COALESCE(@nickname, nickname),
    plat_id        = COALESCE(@plat_id, plat_id),
    region         = COALESCE(@region, region),
    language       = COALESCE(@language, language),
    device_id      = COALESCE(@device_id, device_id),
    client_version = COALESCE(@client_version, client_version),
    level          = COALESCE(@level, level),
    clan_id        = COALESCE(@clan_id, clan_id),
    last_login_at  = @last_login_at,
    raw_login      = @raw_login
  WHERE open_id = @open_id
`);

function str(v) {
  if (v === undefined || v === null || v === '') return null;
  return String(v);
}

function num(v) {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

// Stable account key: prefer open_id, then device_id, else a generated anon id.
function deriveOpenId(obj) {
  return (
    str(obj.open_id) ||
    str(obj.external_id) ||
    str(obj.device_id) ||
    `anon-${crypto.randomUUID()}`
  );
}

/**
 * Map a LoginReq / PlatformRegisterReq-like object onto the accounts columns.
 */
function toRow(obj, now) {
  return {
    open_id: deriveOpenId(obj),
    open_id_type: str(obj.open_id_type) || str(obj.platform_type),
    nickname: str(obj.nickname),
    plat_id: num(obj.plat_id) ?? num(obj.platform_sdk_id),
    region: str(obj.region),
    language: str(obj.language),
    device_id: str(obj.device_id),
    client_version: str(obj.client_version),
    level: num(obj.level),
    clan_id: num(obj.clan_id),
    created_at: now,
    last_login_at: now,
    raw_login: JSON.stringify(obj || {})
  };
}

/**
 * Get an account row by primary key.
 * @param {number|bigint} accountId
 * @returns {object|undefined}
 */
function getById(accountId) {
  return selectByIdStmt.get(accountId);
}

/**
 * Get an account row by its open_id.
 * @param {string} openId
 * @returns {object|undefined}
 */
function getByOpenId(openId) {
  return selectByOpenIdStmt.get(openId);
}

/**
 * Create-or-update an account from a login/register request object.
 * Returns the resulting account row (including its account_id).
 * @param {object} loginReqObj decoded LoginReq / PlatformRegisterReq plain object
 * @returns {object} account row
 */
function upsertByOpenId(loginReqObj) {
  const now = Date.now();
  const row = toRow(loginReqObj || {}, now);

  const existing = selectByOpenIdStmt.get(row.open_id);
  if (existing) {
    updateStmt.run(row);
    return selectByOpenIdStmt.get(row.open_id);
  }

  const info = insertStmt.run(row);
  return selectByIdStmt.get(info.lastInsertRowid);
}

require('../verified').configureDatabase(db);

module.exports = {
  db,
  getById,
  getByOpenId,
  upsertByOpenId,
  ACCOUNT_ID_BASE
};

