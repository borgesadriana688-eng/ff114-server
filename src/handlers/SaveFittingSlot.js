/**
 * SaveFittingSlot  (CSSaveFittingSlotReq -> CSSaveFittingSlotRes)
 *
 * Salva o look no slot. O slot 0 e o look em uso, entao ele tambem e aplicado
 * no perfil selecionado pra o lobby renderizar a roupa.
 */

'use strict';

const { requireAccount, syncSelectedItemsFromProfile } = require('./_shared');

function handleSaveFittingSlot(reqObj, ctx) {
  const account = requireAccount(ctx);
  if (!account) return {};

  const slotId = Number(reqObj && reqObj.slot_id) || 0;
  const items = Array.isArray(reqObj && reqObj.item_ids)
    ? reqObj.item_ids.map(Number).filter((n) => Number.isFinite(n) && n > 0)
    : [];

  if (!account.fitting_slots || typeof account.fitting_slots !== 'object') account.fitting_slots = {};
  if (!Array.isArray(account.fitting_unlocked)) account.fitting_unlocked = [];

  account.fitting_slots[slotId] = items.slice();
  if (!account.fitting_unlocked.includes(slotId)) account.fitting_unlocked.push(slotId);

  if (slotId === 0 && items.length) {
    const profiles = (account.profile && account.profile.profiles) || [];
    const sel = profiles.find((p) => p.is_selected) || profiles[0];
    if (sel) {
      sel.clothes = items.slice();
      syncSelectedItemsFromProfile(account, sel);
    }
  }

  ctx.savePlayer();
  ctx.logger.info(`[vault] SaveFittingSlot uid=${account.uid} slot=${slotId} itens=${items.length}`);

  return { slot_id: slotId, item_ids: items };
}

module.exports = {
  endpoint: 'SaveFittingSlot',
  reqType: 'CSSaveFittingSlotReq',
  resType: 'CSSaveFittingSlotRes',
  handler: handleSaveFittingSlot
};
