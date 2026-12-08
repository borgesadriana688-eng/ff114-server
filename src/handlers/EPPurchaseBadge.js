/**
 * EPPurchaseBadge (CSEPPurchaseBadgeReq -> CSEPPurchaseBadgeRes)
 *
 * Adds exactly the amount requested by the client and persists it. The total is
 * capped by ELITE_PASS_BADGE_LIMIT (999 by default, editable in the admin panel).
 */

'use strict';

const { requireAccount } = require('./_shared');
const {
  ELITE_PASS,
  clampBadgeCount,
  ensureElitePassActive
} = require('../elitePass');

function handleEPPurchaseBadge(reqObj, ctx) {
  const account = requireAccount(ctx);
  if (!account) return {};

  ensureElitePassActive(account);

  if (!account.elite_pass) {
    ctx.logger.warn(`[elite-pass] EPPurchaseBadge uid=${account.uid} denied: pass not owned`);
    ctx.savePlayer();
    return {};
  }

  const requested = Math.max(0, Math.floor(Number(reqObj && reqObj.count) || 0));
  if (requested <= 0) {
    ctx.logger.warn(`[elite-pass] EPPurchaseBadge uid=${account.uid} ignored: invalid count=${requested}`);
    ctx.savePlayer();
    return {};
  }

  const before = clampBadgeCount(account.ep_badge_count);
  const available = Math.max(0, ELITE_PASS.badgeLimit - before);
  const purchased = Math.min(requested, available);
  const after = before + purchased;
  const now = Math.floor(Date.now() / 1000);

  account.ep_badge_id = ELITE_PASS.badgeId;
  account.ep_badge_count = after;
  account.ep_badge_last_purchase_count = purchased;
  account.ep_badge_last_purchase_time = now;
  account.ep_badge_purchase_total = Math.max(0, Number(account.ep_badge_purchase_total) || 0) + purchased;

  ctx.savePlayer();
  ctx.logger.info(
    `[elite-pass] EPPurchaseBadge uid=${account.uid} requested=${requested} purchased=${purchased} count=${after}/${ELITE_PASS.badgeLimit}`
  );
  return {};
}

module.exports = {
  endpoint: 'EPPurchaseBadge',
  reqType: 'CSEPPurchaseBadgeReq',
  resType: 'CSEPPurchaseBadgeRes',
  handler: handleEPPurchaseBadge
};
