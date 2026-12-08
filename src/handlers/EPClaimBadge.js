/**
 * EPClaimBadge (CSEPClaimBadgeReq -> CSEPClaimBadgeRes)
 * Challenge rewards also respect the configured badge limit.
 */

'use strict';

const { requireAccount } = require('./_shared');
const { clampBadgeCount, ensureElitePassActive } = require('../elitePass');

function handleEPClaimBadge(reqObj, ctx) {
  const account = requireAccount(ctx);
  if (!account) return {};

  ensureElitePassActive(account);
  const before = clampBadgeCount(account.ep_badge_count);
  account.ep_badge_count = clampBadgeCount(before + 10);
  ctx.savePlayer();
  ctx.logger.info(
    `[elite-pass] EPClaimBadge uid=${account.uid} badge_count=${account.ep_badge_count}`
  );
  return {};
}

module.exports = {
  endpoint: 'EPClaimBadge',
  reqType: 'CSEPClaimBadgeReq',
  resType: 'CSEPClaimBadgeRes',
  handler: handleEPClaimBadge
};
