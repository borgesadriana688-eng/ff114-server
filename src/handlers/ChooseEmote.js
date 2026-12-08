/**
 * ChooseEmote  (CSChooseEmoteReq -> CSGetSelectedItemsRes)
 *
 * Normaliza os dois formatos usados pelo painel e pelo cliente:
 *   - { emotes: [{ slot_id, emote_id }] }
 *   - [emote_id, ...]
 */

'use strict';

const { requireAccount, buildSelectedItems } = require('./_shared');

function normalizeEmoteList(selectedItems) {
  const current = selectedItems && selectedItems.emotes;
  if (current && !Array.isArray(current) && Array.isArray(current.emotes)) {
    current.emotes = current.emotes.filter((entry) => entry && typeof entry === 'object');
    return current.emotes;
  }

  const legacy = Array.isArray(current) ? current : [];
  const normalized = legacy
    .map((entry, index) => {
      if (entry && typeof entry === 'object') {
        return {
          slot_id: Number(entry.slot_id) || index,
          emote_id: Number(entry.emote_id) || 0
        };
      }
      return { slot_id: index, emote_id: Number(entry) || 0 };
    })
    .filter((entry) => entry.emote_id > 0);

  selectedItems.emotes = { emotes: normalized };
  return normalized;
}

function handleChooseEmote(reqObj, ctx) {
  const account = requireAccount(ctx);
  if (!account) return {};

  const batch = reqObj && reqObj.choosed_emotes;
  const updates = Array.isArray(batch) && batch.length
    ? batch
    : (reqObj && (reqObj.slot_id || reqObj.emote_id)) ? [reqObj] : [];
  // A missing batch must not erase slot zero because protobuf supplied defaults.
  if (!updates.length || updates.length > 12 || updates.some(entry =>
      !Number.isInteger(entry.slot_id) || entry.slot_id < 0 || entry.slot_id > 11 ||
      !Number.isInteger(entry.emote_id) || entry.emote_id < 0)) {
    return { items: buildSelectedItems(account) };
  }

  account.selected_items = account.selected_items || {};
  const list = normalizeEmoteList(account.selected_items);
  for (const { slot_id: slotId, emote_id: emoteId } of updates) {
    const existing = list.find((entry) => Number(entry.slot_id) === slotId);
    if (existing) existing.emote_id = emoteId;
    else list.push({ slot_id: slotId, emote_id: emoteId });
  }

  ctx.savePlayer();
  ctx.logger.info(`[ChooseEmote] uid=${account.uid} updated_slots=${updates.length}`);

  return { items: buildSelectedItems(account) };
}

module.exports = {
  endpoint: 'ChooseEmote',
  reqType: 'CSChooseEmoteReq',
  resType: 'CSGetSelectedItemsRes',
  handler: handleChooseEmote
};
