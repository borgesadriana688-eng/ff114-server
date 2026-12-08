/**
 * GetUnlockedFittingSlots  (Empty -> CSGetUnlockedFittingSlotsRes)
 *
 * O armario 1.114 guarda os "looks" (conjuntos) em fitting slots. Este build
 * devolvia vazio, entao o cliente achava que nenhum slot existia e o look
 * equipado nunca era salvo/aplicado.
 */

'use strict';

const { requireAccount } = require('./_shared');

const DEFAULT_SLOTS = 6;

function handleGetUnlockedFittingSlots(reqObj, ctx) {
  const account = requireAccount(ctx);
  if (!account) return {};

  if (!account.fitting_slots || typeof account.fitting_slots !== 'object') account.fitting_slots = {};
  if (!Array.isArray(account.fitting_unlocked)) account.fitting_unlocked = [];
  for (let i = 0; i < DEFAULT_SLOTS; i += 1) {
    if (!account.fitting_unlocked.includes(i)) account.fitting_unlocked.push(i);
  }

  const profiles = (account.profile && account.profile.profiles) || [];
  const sel = profiles.find((p) => p.is_selected) || profiles[0] || null;
  const currentClothes = sel && Array.isArray(sel.clothes) ? sel.clothes.slice() : [];

  const slots = account.fitting_unlocked
    .slice()
    .sort((a, b) => a - b)
    .map((id) => {
      let items = Array.isArray(account.fitting_slots[id]) ? account.fitting_slots[id].slice() : [];
      if (!items.length && id === 0) items = currentClothes;
      return { slot_id: id, item_ids: items, invalid_item_ids: [] };
    });

  ctx.savePlayer();
  return { fitting_slot: slots };
}

module.exports = {
  endpoint: 'GetUnlockedFittingSlots',
  reqType: null,
  resType: 'CSGetUnlockedFittingSlotsRes',
  handler: handleGetUnlockedFittingSlots
};
