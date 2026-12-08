/**
 * UnlockProfile (CSUnlockProfileReq -> CSUnlockProfileRes)
 *
 * Handles unlocking a character in the character UI.
 * Creates/levels the avatar profile to max level (level 6) with all 4 skill slots.
 */

'use strict';

const { requireAccount, buildAvatarProfile, syncSelectedItemsFromProfile } = require('./_shared');
const { ROSTER_DEFINITIONS, buildCharacterProfile } = require('../services/characterRoster');

function handleUnlockProfile(reqObj, ctx) {
  const account = requireAccount(ctx);
  if (!account) return {};

  const avatarId = (reqObj && reqObj.avatar_id) || 102000004;

  if (!account.profile) account.profile = {};
  if (!Array.isArray(account.profile.profiles)) account.profile.profiles = [];
  const profiles = account.profile.profiles;

  let prof = profiles.find((p) => p.avatar_id === avatarId);
  if (!prof) {
    const def = ROSTER_DEFINITIONS.find((d) => d.id === avatarId) || { id: avatarId, skill: avatarId };
    prof = buildCharacterProfile(def, profiles.length === 0);
    profiles.push(prof);
  } else {
    prof.unlocked_level = 6;
  }

  if (prof.is_selected) {
    syncSelectedItemsFromProfile(account, prof);
  }

  ctx.savePlayer();
  ctx.logger.info(`[character] UnlockProfile uid=${account.uid} avatar_id=${avatarId}`);

  return {
    affected_profiles: [buildAvatarProfile(prof)],
    award_items: []
  };
}

module.exports = {
  endpoint: 'UnlockProfile',
  reqType: 'CSUnlockProfileReq',
  resType: 'CSUnlockProfileRes',
  handler: handleUnlockProfile
};
