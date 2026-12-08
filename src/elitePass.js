/**
 * Elite Pass runtime state shared by lobby/login and Elite Pass endpoints.
 *
 * The event stays available in the lobby, while ownership and badge quantity
 * are persisted per player. Badge quantity is capped by an admin-configurable
 * limit (ELITE_PASS_BADGE_LIMIT, default 999).
 */

'use strict';

function envBool(name, fallback) {
  const value = process.env[name];
  if (value == null || String(value).trim() === '') return fallback;
  return !['0', 'false', 'off', 'no'].includes(String(value).trim().toLowerCase());
}

function envUInt(name, fallback) {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value >= 0 ? Math.floor(value) : fallback;
}

const EVENT_ID = envUInt('ELITE_PASS_EVENT_ID', 45);
const BADGE_ID = envUInt('ELITE_PASS_BADGE_ID', 1001000000 + EVENT_ID);
const PURCHASE_STATE_VERSION = 1;

const ELITE_PASS = Object.freeze({
  enabled: envBool('ELITE_PASS_ENABLED', true),
  eventId: EVENT_ID,
  badgeId: BADGE_ID,
  badgeCount: envUInt('ELITE_PASS_BADGE_COUNT', 0),
  badgeLimit: envUInt(
    'ELITE_PASS_BADGE_LIMIT',
    envUInt('ELITE_PASS_BADGE_COUNT', 999) || 999
  ),
  normalPrice: envUInt('ELITE_PASS_PRICE', 600),
  bundlePrice: envUInt('ELITE_PASS_BUNDLE_PRICE', 1200),
  startTime: envUInt('ELITE_PASS_START_TIME', 1609459200),
  endTime: envUInt('ELITE_PASS_END_TIME', 2147483647)
});

function clampBadgeCount(value) {
  const parsed = Number(value);
  const count = Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
  return Math.min(count, ELITE_PASS.badgeLimit);
}

/**
 * Keep only the native event metadata active so the entrance remains visible.
 * Ownership is never granted here: it is set only after EPPurchase succeeds or
 * when an administrator explicitly enables it for a player.
 */
function ensureElitePassActive(account) {
  if (!account || !ELITE_PASS.enabled) return false;

  let changed = false;
  const set = (key, value) => {
    if (account[key] !== value) {
      account[key] = value;
      changed = true;
    }
  };

  set('ep_event_id', ELITE_PASS.eventId);
  set('ep_start_time', ELITE_PASS.startTime);
  set('ep_end_time', ELITE_PASS.endTime);
  set('ep_badge_id', ELITE_PASS.badgeId);

  const storedVersion = account.ep_purchase_state_version;
  const hasStoredVersion = storedVersion !== undefined && storedVersion !== null && String(storedVersion).trim() !== '';
  const numericVersion = hasStoredVersion ? Number(storedVersion) : NaN;
  const isCompatibleVersion = Number.isFinite(numericVersion) && Math.floor(numericVersion) === PURCHASE_STATE_VERSION;
  if (hasStoredVersion && Number.isFinite(numericVersion) && Math.floor(numericVersion) !== PURCHASE_STATE_VERSION) {
    // Somente uma versão numérica explicitamente incompatível invalida o passe.
    // Valores legados ausentes, vazios ou serializados como texto preservam a posse.
    set('elite_pass', false);
    set('owned_fp_challenge', false);
    set('ep_badge_count', 0);
  }
  if (!isCompatibleVersion) {
    set('ep_purchase_state_version', PURCHASE_STATE_VERSION);
  }

  const normalizedBadgeCount = clampBadgeCount(account.ep_badge_count);
  if (Number(account.ep_badge_count) !== normalizedBadgeCount) {
    set('ep_badge_count', normalizedBadgeCount);
  }

  return changed;
}

function getElitePassState(account) {
  const count = clampBadgeCount(account && account.ep_badge_count);

  return {
    ownedPass: !!(account && account.elite_pass),
    ownedFpChallenge: !!(account && account.owned_fp_challenge),
    eventId: Number(account && account.ep_event_id) || ELITE_PASS.eventId,
    startTime: Number(account && account.ep_start_time) || ELITE_PASS.startTime,
    endTime: Number(account && account.ep_end_time) || ELITE_PASS.endTime,
    badgeId: Number(account && account.ep_badge_id) || ELITE_PASS.badgeId,
    badgeCount: count,
    badgeLimit: ELITE_PASS.badgeLimit
  };
}

module.exports = {
  ELITE_PASS,
  PURCHASE_STATE_VERSION,
  clampBadgeCount,
  ensureElitePassActive,
  getElitePassState
};

