/**
 * GetSkills  (-> CSGetSkillListRes)
 *
 * Returns all available character skills (active and passive) so that the player
 * can equip and customize any skill combination across the 4 skill slots.
 */

'use strict';

const { requireAccount } = require('./_shared');
const { getAllSkillIds } = require('../services/characterRoster');

function handleGetSkills(reqObj, ctx) {
  const account = requireAccount(ctx);
  if (!account) return {};

  const allSkills = getAllSkillIds();

  // Also include any currently equipped skills to guarantee parity
  const profiles = (account.profile && account.profile.profiles) || [];
  for (const p of profiles) {
    for (const s of p.equiped_skills || []) {
      if (s.skill_id != null && !allSkills.includes(s.skill_id)) {
        allSkills.push(s.skill_id);
      }
    }
  }

  ctx.logger.info(`[character] GetSkills uid=${account.uid} totalSkills=${allSkills.length}`);

  return {
    account_id: account.uid,
    skills: allSkills
  };
}

module.exports = {
  endpoint: 'GetSkills',
  reqType: null,
  resType: 'CSGetSkillListRes',
  handler: handleGetSkills
};
