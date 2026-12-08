/**
 * UnlockSkillSlot  (CSUnlockSkillSlotReq -> CSUnlockSkillSlotRes)
 *
 * Handles unlocking extra skill slots (slots 1, 2, 3) on a character.
 */

'use strict';

const { requireAccount, buildAvatarProfile, syncSelectedItemsFromProfile } = require('./_shared');
const { ROSTER_DEFINITIONS, buildCharacterProfile } = require('../services/characterRoster');

function handleUnlockSkillSlot(reqObj, ctx) {
  const account = requireAccount(ctx);
  if (!account) return {};

  const avatarId = reqObj && reqObj.avatar_id;
  const slotId = (reqObj && reqObj.slot_id) != null ? reqObj.slot_id : 1;

  if (!account.profile) account.profile = {};
  if (!Array.isArray(account.profile.profiles)) account.profile.profiles = [];
  const profiles = account.profile.profiles;

  let prof = profiles.find((p) => p.avatar_id === avatarId);
  if (!prof) {
    const def = ROSTER_DEFINITIONS.find((d) => d.id === avatarId) || { id: avatarId, skill: avatarId };
    prof = buildCharacterProfile(def, false);
    profiles.push(prof);
  }

  prof.equiped_skills = prof.equiped_skills || [];
  const existingSlot = prof.equiped_skills.find((s) => Number(s.slot_id) === Number(slotId));
  if (!existingSlot) {
    // Fill default passive (e.g. 506 Kelly speed or 1606 Hayato)
    const defaultSkill = slotId === 1 ? 506 : slotId === 2 ? 1606 : 906;
    prof.equiped_skills.push({ slot_id: slotId, skill_id: defaultSkill });
  }

  if (prof.is_selected) {
    syncSelectedItemsFromProfile(account, prof);
  }

  ctx.savePlayer();
  ctx.logger.info(`[character] UnlockSkillSlot uid=${account.uid} avatar=${avatarId} slot=${slotId}`);

  return {
    change_data: {
      trans_id: Date.now(),
      coins_delta: 0,
      gems_delta: 0
    },
    profiles: profiles.map(buildAvatarProfile)
  };
}

module.exports = {
  endpoint: 'UnlockSkillSlot',
  reqType: 'CSUnlockSkillSlotReq',
  resType: 'CSUnlockSkillSlotRes',
  handler: handleUnlockSkillSlot
};
