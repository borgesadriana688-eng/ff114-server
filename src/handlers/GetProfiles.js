/**
 * GetProfiles  (AvatarProfile -> CSGetProfileListRes)
 *
 * Returns the player's complete character roster with all characters unlocked,
 * maximum level 6, and 4 operational skill slots.
 */

'use strict';

const { requireAccount, buildAvatarProfile, syncSelectedItemsFromProfile } = require('./_shared');
const { ensureRosterComplete } = require('../services/characterRoster');

function handleGetProfiles(reqObj, ctx) {
  const account = requireAccount(ctx);
  if (!account) return {};

  const changed = ensureRosterComplete(account);

  const profiles = (account.profile && account.profile.profiles) || [];

  // Ensure a selected profile exists
  let sel = profiles.find((p) => p.is_selected);
  if (!sel && profiles.length > 0) {
    profiles[0].is_selected = true;
    sel = profiles[0];
  }

  if (sel) {
    syncSelectedItemsFromProfile(account, sel);
  }

  ctx.savePlayer();

  ctx.logger.info(
    `[character] GetProfiles uid=${account.uid} totalAvatars=${profiles.length} selected=${sel ? sel.avatar_id : 0}`
  );

  return {
    profiles: profiles.map(buildAvatarProfile)
  };
}

module.exports = {
  endpoint: 'GetProfiles',
  reqType: null,
  resType: 'CSGetProfileListRes',
  handler: handleGetProfiles
};
