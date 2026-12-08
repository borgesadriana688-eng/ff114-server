/**
 * UnlockFittingSlot  (CSUnlockFittingSlotReq -> Empty)
 *
 * Marca o slot como liberado. Sem isso o cliente nunca considera o slot valido.
 */

'use strict';

const { requireAccount } = require('./_shared');

function handleUnlockFittingSlot(reqObj, ctx) {
  const account = requireAccount(ctx);
  if (!account) return {};

  const slotId = Number(reqObj && reqObj.slot_id) || 0;
  if (!Array.isArray(account.fitting_unlocked)) account.fitting_unlocked = [];
  if (!account.fitting_unlocked.includes(slotId)) account.fitting_unlocked.push(slotId);
  if (!account.fitting_slots || typeof account.fitting_slots !== 'object') account.fitting_slots = {};

  ctx.savePlayer();
  ctx.logger.info(`[vault] UnlockFittingSlot uid=${account.uid} slot=${slotId}`);
  return {};
}

module.exports = {
  endpoint: 'UnlockFittingSlot',
  reqType: 'CSUnlockFittingSlotReq',
  resType: 'Empty',
  handler: handleUnlockFittingSlot
};
