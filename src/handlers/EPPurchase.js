/**
 * EPPurchase (CSEPPurchaseReq -> CSEPPurchaseRes)
 *
 * A successful purchase deducts diamonds once and permanently persists the
 * Elite Pass as owned. LoginRes/GetEPInfo then return owned_pass=true.
 */

'use strict';

const { requireAccount } = require('./_shared');
const {
  ELITE_PASS,
  PURCHASE_STATE_VERSION,
  ensureElitePassActive
} = require('../elitePass');

function currentGemBalance(account) {
  const walletGems = Number(account && account.wallet && account.wallet.gems);
  if (Number.isFinite(walletGems) && walletGems >= 0) return Math.floor(walletGems);

  const accountGems = Number(account && account.gems);
  return Number.isFinite(accountGems) && accountGems >= 0 ? Math.floor(accountGems) : 0;
}

function handleEPPurchase(reqObj, ctx) {
  const account = requireAccount(ctx);
  if (!account) return {};

  ensureElitePassActive(account);

  if (account.elite_pass) {
    ctx.logger.info(`[elite-pass] EPPurchase uid=${account.uid} ignored: already owned`);
    ctx.savePlayer();
    return {};
  }

  const isBundle = !!(reqObj && reqObj.is_bundle);
  const price = isBundle ? ELITE_PASS.bundlePrice : ELITE_PASS.normalPrice;
  const balance = currentGemBalance(account);

  if (balance < price) {
    ctx.logger.warn(
      `[elite-pass] EPPurchase uid=${account.uid} denied: gems=${balance} price=${price} bundle=${isBundle}`
    );
    ctx.savePlayer();
    return {};
  }

  const remaining = balance - price;
  const now = Math.floor(Date.now() / 1000);

  account.wallet = account.wallet || {};
  account.wallet.gems = remaining;
  account.gems = remaining;

  // Native state consumed by LoginRes and GetEPInfo.
  account.elite_pass = true;
  account.owned_fp_challenge = isBundle;
  account.ep_bundle = isBundle;
  account.ep_purchase_active = true;
  account.ep_purchase_price = price;
  account.ep_purchase_time = now;
  account.ep_purchase_count = Math.max(0, Number(account.ep_purchase_count) || 0) + 1;
  account.ep_purchase_state_version = PURCHASE_STATE_VERSION;

  ctx.savePlayer();
  ctx.logger.info(
    `[elite-pass] EPPurchase uid=${account.uid} success: owned=true price=${price} remaining=${remaining} bundle=${isBundle}`
  );
  return {};
}

module.exports = {
  endpoint: 'EPPurchase',
  reqType: 'CSEPPurchaseReq',
  resType: 'CSEPPurchaseRes',
  handler: handleEPPurchase
};
