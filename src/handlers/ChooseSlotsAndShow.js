'use strict';

const { requireAccount, buildSelectedItems } = require('./_shared');

function itemIds(value) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some(id => !Number.isInteger(id) || id < 0 || id > 0xffffffff)) {
    throw new TypeError('Invalid equipment IDs');
  }
  return value.slice();
}

function handler(req, ctx) {
  const account = requireAccount(ctx);
  if (!account) return {};
  // Both lists are a complete snapshot, including empty lists for unequipping.
  // Validate before mutation; the router persists once and publishes player.updated.
  const slots = itemIds(req.slots);
  const shows = itemIds(req.shows);
  const selected = account.selected_items || (account.selected_items = {});
  selected.slots = slots;
  selected.shows = shows;
  const items = buildSelectedItems(account);
  ctx.savePlayer();
  return { items };
}

module.exports = {
  endpoint: 'ChooseSlotsAndShow',
  reqType: 'CSChooseSlotsAndShowReq',
  resType: 'CSGetSelectedItemsRes',
  handler
};
