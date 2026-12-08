/**
 * ChooseSlots  (CSChooseSlotsReq -> CSGetSelectedItemsRes)
 * reference: choose_slots @ htpp.py:2961 -> updates selected_items.slots and
 * returns the wrapped SelectedItems.
 */

'use strict';

const { requireAccount, buildSelectedItems } = require('./_shared');

function handleChooseSlots(reqObj, ctx) {
  const account = requireAccount(ctx);
  if (!account) return {};

  const slots = Array.isArray(reqObj && reqObj.slots) ? reqObj.slots : [];
  const sel = account.selected_items || (account.selected_items = {});
  sel.slots = slots;
  ctx.savePlayer();

  ctx.logger.info(`[vault] ChooseSlots uid=${account.uid} slots=${slots.length}`);

  return {
    items: buildSelectedItems(account)
  };
}

module.exports = {
  endpoint: 'ChooseSlots',
  reqType: 'CSChooseSlotsReq',
  resType: 'CSGetSelectedItemsRes',
  handler: handleChooseSlots
};
