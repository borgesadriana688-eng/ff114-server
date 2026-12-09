/**
 * ChangeClothes  (CSChangeClothesReq -> CSChangeClothesRes)
 *
 * reference: change_clothes @ htpp.py:2732. Find the profile for the requested
 * avatar (or the currently-selected one when avatar_id is omitted), apply the
 * new clothes/skin_color, sync selected_items when it is the selected profile,
 * persist, and return the updated AvatarProfile wrapped in CSChangeClothesRes.
 */

'use strict';

const { requireAccount, mapProfileToAvatarProfile, syncSelectedItemsFromProfile } = require('./_shared');

function handleChangeClothes(reqObj, ctx) {
  const account = requireAccount(ctx);
  if (!account) return {};

  const profiles = (account.profile && account.profile.profiles) || [];
  let avatarId = reqObj && reqObj.avatar_id;

  // avatar_id omitted -> use the currently-selected profile.
  if (!avatarId) {
    const sel = profiles.find((p) => p.is_selected);
    if (sel) avatarId = sel.avatar_id;
  }

  let profile = profiles.find((p) => p.avatar_id === avatarId);
  if (!profile) {
    // If not found in user profiles yet, create it on demand so clothes change succeeds
    profile = {
      avatar_id: avatarId || 102000004,
      clothes: [],
      equiped_skills: [{ skill_id: avatarId || 102000004, slot_id: 0 }],
      is_selected: profiles.length === 0,
      skin_color: 5,
      unlocked_level: 6
    };
    profiles.push(profile);
    if (!account.profile) account.profile = {};
    account.profile.profiles = profiles;
  }

  // Igual ao servidor 1.70 que equipa de verdade: lista vazia NAO apaga o que
  // ja estava equipado. O cliente manda clothes:[] em varias telas e isso
  // zerava o visual.
  if (Array.isArray(reqObj && reqObj.clothes) && reqObj.clothes.length > 0) {
    profile.clothes = reqObj.clothes.slice();
  }
  if (reqObj && reqObj.skin_color != null) {
    profile.skin_color = reqObj.skin_color;
  }

  // Sync selected_items from the selected profile so lobby and matches render the new look
  if (profile.is_selected) {
    syncSelectedItemsFromProfile(account, profile);
  }

  ctx.savePlayer();
  ctx.logger.info(`[vault] ChangeClothes uid=${account.uid} avatar=${avatarId} clothesCount=${(profile.clothes || []).length}`);

  return { profile: mapProfileToAvatarProfile(profile) };
}

module.exports = {
  endpoint: 'ChangeClothes',
  reqType: 'CSChangeClothesReq',
  resType: 'CSChangeClothesRes',
  handler: handleChangeClothes
};
