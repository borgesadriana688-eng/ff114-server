/**
 * Player-state store.
 *
 * Mirrors the reference (1.43 Flask) MongoDB account document, but persists it
 * as a single JSON `state` column on the existing sqlite `accounts` row (see
 * src/db/accounts.js). A handful of columns (account_id, open_id, nickname,
 * region, level, clan_id, token, token_created_at) are denormalised out of the
 * JSON purely so they can be indexed/queried; `state` is the source of truth
 * for everything game-related.
 *
 * The "account" object handed to handlers is the rich player document:
 *   {
 *     uid, account_id, open_id, open_id_type, nickname, device_id,
 *     client_version, token, token_created_at, account_type,
 *     region, language,
 *     level, exp, rank, ranking_points, coins, gems,
 *     skateboard_id, elite_pass, ep_badge_count, ep_badge_id, game_server_id,
 *     wallet: { coins, gems },
 *     selected_items: { avatar_id, skin_color, clothes[], banner_id, head_pic,
 *                       loadouts[], slots[] },
 *     profile: { profiles: [ { avatar_id, clothes[], equiped_skills[],
 *                              is_selected, skin_color, unlocked_level } ] },
 *     backpack: { items: [] },
 *     friends: [], requests: [], mails: [],
 *     clan: { id, name, role, rank, points, members: [] },
 *     created_at, last_login_at
 *   }
 *
 * uid === account_id (the sqlite AUTOINCREMENT primary key). Both names are
 * populated so handlers can use either (the reference uses `uid`).
 */

'use strict';

const crypto = require('crypto');

const accounts = require('./accounts');
const logger = require('../logger');
const { ROSTER_DEFINITIONS, buildCharacterProfile, ensureRosterComplete } = require('../services/characterRoster');

const db = accounts.db;
const verification = require('../verified');

const DEFAULT_REGION = ''; // empty => client prompts for region selection

// ---------------------------------------------------------------------------
// DEFAULT_PLAYER template
//
// Faithful port of the reference account document created on PlatformRegister
// (htpp.py ~line 1937): sensible, non-empty defaults so the client boots
// straight into the lobby with a usable roster, wallet and selected items.
// Returned via a factory so every new account gets its own deep copy (no
// shared array/object references between accounts).
// ---------------------------------------------------------------------------
function DEFAULT_PLAYER() {
  return {
    uid: 0,
    account_id: 0,
    open_id: null,
    open_id_type: null,
    nickname: 'Player',
    device_id: null,
    client_version: null,
    token: null,
    token_created_at: 0,

    banned: false,
    account_type: 0,
    region: null,
    language: null,

    level: 90,
    exp: 9990632,
    rank: 1,
    ranking_points: 1000,
    coins: 1000000,
    gems: 50000000,
    role: 1,

    skateboard_id: 0,
    elite_pass: false,
    ep_event_id: 45,
    ep_start_time: 1609459200,
    ep_end_time: 2147483647,
    ep_badge_count: 0,
    ep_badge_id: 1001000045,
    owned_fp_challenge: false,
    ep_purchase_state_version: 1,
    game_server_id: '',

    // Keep wallet in sync with the headline coins/gems above so the lobby
    // currency (GetLoginData) matches the wallet/backpack (GetWallet/GetBackpack).
    wallet: { coins: 1000000, gems: 50000000 },

    profile: {
      profiles: ROSTER_DEFINITIONS.map((def, idx) => buildCharacterProfile(def, idx === 3))
    },

    // selected_items: avatar_id/skin_color/clothes are synced from the selected
    // profile on demand (reference: sync_selected_items_from_profile). We seed
    // the selected profile's values so the lobby renders immediately.
    selected_items: {
      avatar_id: 102000004,
      skin_color: 5,
      clothes: [203000001, 211000000, 204000001, 205000001],
      banner_id: 900000014,
      head_pic: 902000003,
      loadouts: [102000004, 102000005],
      slots: [102000004, 406, 506, 1606, 906, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      game_bag_show: 0,
      pin_id: 0,
      pve_primary_weapon_skin: 0
    },

    backpack: { items: [] },
    friends: [],
    requests: [],
    mails: [],
    clan: { id: 0, name: null, role: 'none', rank: 0, points: 0, members: [] },

    created_at: 0,
    last_login_at: 0
  };
}

// ---------------------------------------------------------------------------
// prepared statements
// ---------------------------------------------------------------------------
const selByTokenStmt = db.prepare('SELECT * FROM accounts WHERE token = ?');
const selByIdStmt = db.prepare('SELECT * FROM accounts WHERE account_id = ?');
const selByOpenIdStmt = db.prepare('SELECT * FROM accounts WHERE open_id = ?');

const insertStmt = db.prepare(`
  INSERT INTO accounts
    (open_id, open_id_type, nickname, region, language, device_id,
     client_version, level, clan_id, created_at, last_login_at,
     token, token_created_at, raw_login, state)
  VALUES
    (@open_id, @open_id_type, @nickname, @region, @language, @device_id,
     @client_version, @level, @clan_id, @created_at, @last_login_at,
     @token, @token_created_at, @raw_login, @state)
`);

const updateStmt = db.prepare(`
  UPDATE accounts SET
    open_id          = COALESCE(@open_id, open_id),
    open_id_type     = @open_id_type,
    nickname         = @nickname,
    region           = @region,
    language         = @language,
    device_id        = @device_id,
    client_version   = @client_version,
    level            = @level,
    clan_id          = @clan_id,
    last_login_at    = @last_login_at,
    token            = @token,
    token_created_at = @token_created_at,
    state            = @state
  WHERE account_id = @account_id
`);

// ---------------------------------------------------------------------------
// row <-> account mapping
// ---------------------------------------------------------------------------
// The platform open_id is THE account key. It is present in both LoginReq
// (field 22) and PlatformRegisterReq (field 3), so register and the subsequent
// login resolve to the same account. The client (UIModelLogin.RequestLogin /
// CreateLoginReqInfoData) only fills open_id/login_token when a real Garena SDK
// login happened; on a guest / no-SDK client they arrive EMPTY, and the request
// carries NO per-device identity shared with the register request.
//
// In that case fall back to a single DETERMINISTIC guest id (configurable via
// GUEST_OPEN_ID) â€” never a random one. A random fallback was the bug: each call
// derived a different open_id, so the account created at MajorRegister could
// never be found at the next MajorLogin. With a fixed guest id, register and
// login agree. (For multiple distinct accounts the client must supply a real,
// non-empty open_id, e.g. via the Garena SDK.)
const GUEST_OPEN_ID = process.env.GUEST_OPEN_ID || 'guest-default';

function deriveOpenId(obj) {
  obj = obj || {};
  const oid = obj.open_id;
  if (oid != null && String(oid).trim() !== '') return String(oid);
  return GUEST_OPEN_ID;
}

/**
 * Turn a sqlite row into the rich player document. `state` JSON is the source
 * of truth; the indexed columns (PK, token) are overlaid so they stay
 * authoritative even if the JSON drifts.
 */
function rowToAccount(row) {
  if (!row) return null;
  let acc;
  try {
    acc = row.state ? JSON.parse(row.state) : DEFAULT_PLAYER();
  } catch (err) {
    logger.warn(`[player] corrupt state for account_id=${row.account_id}: ${err.message}`);
    acc = DEFAULT_PLAYER();
  }
  verification.applyRow(acc, row);
  acc.uid = row.account_id;
  acc.account_id = row.account_id;
  ensureRosterComplete(acc);
  if (row.open_id != null) acc.open_id = row.open_id;
  if (row.token != null) acc.token = row.token;
  if (row.token_created_at != null) acc.token_created_at = row.token_created_at;
  // V18 â€” rank vive nas colunas dedicadas (nÃ£o no state JSON) porque Ã©
  // atualizado pelo settlement worker via UPDATE atÃ´mico, e o state Ã©
  // reescrito inteiro no player.save() (o que causaria uma race). Overlay:
  acc.cs_rank_tier    = row.cs_rank_tier    | 0;
  acc.cs_rank_rp      = row.cs_rank_rp      | 0;
  acc.cs_rank_peak    = row.cs_rank_peak    | 0;
  acc.cs_rank_season  = row.cs_rank_season  | 0 || 1;
  acc.cs_rank_matches = row.cs_rank_matches | 0;
  acc.br_rank_tier    = row.br_rank_tier    | 0;
  acc.br_rank_rp      = row.br_rank_rp      | 0;
  acc.br_rank_peak    = row.br_rank_peak    | 0;
  acc.br_rank_season  = row.br_rank_season  | 0 || 1;
  acc.br_rank_matches = row.br_rank_matches | 0;
  return acc;
}

/**
 * Persist a player document. Serialises the whole doc into `state` and syncs
 * the denormalised index columns. Returns the account (unchanged).
 */
function save(account) { return db.transaction(() => saveLocked(account)).immediate(); }
function saveLocked(account) {
  if (!account) return account;
  const accountId = account.uid || account.account_id;
  if (!accountId) {
    throw new Error('player.save: account has no uid/account_id');
  }
  account.uid = accountId;
  account.account_id = accountId;
  account.last_login_at = account.last_login_at || Date.now();
  const badgeRow = selByIdStmt.get(accountId);
  if (badgeRow && badgeRow.profile_role_flags != null) verification.applyRow(account, badgeRow);
  else verification.persist(db, accountId, account);

  updateStmt.run({
    account_id: accountId,
    open_id: account.open_id ?? null,
    open_id_type: account.open_id_type ?? null,
    nickname: account.nickname ?? null,
    region: account.region ?? null,
    language: account.language ?? null,
    device_id: account.device_id ?? null,
    client_version: account.client_version ?? null,
    level: account.level ?? 1,
    clan_id: (account.clan && account.clan.id) || account.clan_id || 0,
    last_login_at: account.last_login_at,
    token: account.token ?? null,
    token_created_at: account.token_created_at ?? 0,
    state: JSON.stringify(account)
  });
  return account;
}

// ---------------------------------------------------------------------------
// public API
// ---------------------------------------------------------------------------

/** Resolve a player by its issued login token (Bearer). */
function getByToken(token) {
  if (!token) return null;
  return rowToAccount(selByTokenStmt.get(token));
}

/** Resolve a player by uid / account_id. */
function getById(uid) {
  if (!uid) return null;
  return rowToAccount(selByIdStmt.get(uid));
}

/** Resolve a player by platform open_id. */
function getByOpenId(openId) {
  if (!openId) return null;
  return rowToAccount(selByOpenIdStmt.get(openId));
}

/**
 * Create (or fetch) a player from a decoded login/register request object.
 *
 * If an account already exists for the request's open_id, its identity fields
 * are refreshed from the request and it is returned. Otherwise a fresh account
 * is minted from DEFAULT_PLAYER with identity seeded from the request.
 *
 * @param {object} loginReqObj decoded LoginReq / PlatformRegisterReq plain object
 * @returns {object} the rich player document (with a real uid)
 */
function createFromLogin(loginReqObj) {
  const req = loginReqObj || {};
  const openId = deriveOpenId(req);
  const now = Date.now();

  const existing = selByOpenIdStmt.get(openId);
  if (existing) {
    const acc = rowToAccount(existing);
    // Refresh identity from the incoming request (keep stored values otherwise).
    if (req.open_id_type != null) acc.open_id_type = String(req.open_id_type);
    if (req.nickname) acc.nickname = String(req.nickname);
    if (req.region) acc.region = String(req.region);
    if (req.language) acc.language = String(req.language);
    if (req.device_id) acc.device_id = String(req.device_id);
    if (req.client_version) acc.client_version = String(req.client_version);
    return save(acc);
  }

  // Insert a placeholder row to obtain the AUTOINCREMENT account_id (uid),
  // then build + persist the full default document keyed by that uid.
  const info = insertStmt.run({
    open_id: openId,
    open_id_type: req.open_id_type != null ? String(req.open_id_type) : null,
    nickname: req.nickname ? String(req.nickname) : 'Player',
    region: req.region ? String(req.region) : null,
    language: req.language ? String(req.language) : null,
    device_id: req.device_id ? String(req.device_id) : null,
    client_version: req.client_version ? String(req.client_version) : null,
    level: 100,
    clan_id: 0,
    created_at: now,
    last_login_at: now,
    token: null,
    token_created_at: 0,
    raw_login: JSON.stringify(req),
    state: '{}'
  });

  const acc = DEFAULT_PLAYER();
  acc.uid = info.lastInsertRowid;
  acc.account_id = info.lastInsertRowid;
  acc.open_id = openId;
  acc.open_id_type = req.open_id_type != null ? String(req.open_id_type) : null;
  if (req.nickname) acc.nickname = String(req.nickname);
  acc.region = req.region ? String(req.region) : null;
  acc.language = req.language ? String(req.language) : null;
  acc.device_id = req.device_id ? String(req.device_id) : null;
  acc.client_version = req.client_version ? String(req.client_version) : null;
  acc.created_at = now;
  acc.last_login_at = now;

  logger.info(`[player] created account uid=${acc.uid} open_id=${openId}`);
  return save(acc);
}

module.exports = {
  DEFAULT_PLAYER,
  DEFAULT_REGION,
  deriveOpenId,
  getByToken,
  getById,
  getByOpenId,
  createFromLogin,
  save
};
