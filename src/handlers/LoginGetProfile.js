/**
 * LoginGetProfile  (Empty -> LoginProfileRes)  [public LoginGet*]
 *
 * Provides the initial character roster, unlocked skills, and pet info
 * during login handshake.
 */

'use strict';

const { getRepo } = require('../db/repo');
const { buildAvatarProfile, syncSelectedItemsFromProfile } = require('./_shared');
const { ensureRosterComplete, getAllSkillIds } = require('../services/characterRoster');

async function accountFromToken(ctx) {
  const auth = (ctx.req && ctx.req.headers['authorization']) || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  return token ? getRepo().getByToken(token) : null;
}

async function handleLoginGetProfile(reqObj, ctx) {
  const account = ctx.account || (await accountFromToken(ctx));
  if (!account) return {};

  ensureRosterComplete(account);

  const profiles = (account.profile && account.profile.profiles) || [];
  const sel = profiles.find((p) => p.is_selected) || profiles[0];
  if (sel) {
    sel.is_selected = true;
    syncSelectedItemsFromProfile(account, sel);
  }

  const skills = getAllSkillIds();
  const pet = account.pet || {};

  return {
    profile_res: { profiles: profiles.map(buildAvatarProfile) },
    skill_res: { account_id: account.uid, skills },
    pet_info: {
      id: pet.id || 0,
      name: pet.name || '',
      level: pet.level || 0,
      exp: pet.exp || 0,
      is_selected: !!pet.is_selected
    }
  };
}

module.exports = {
  endpoint: 'LoginGetProfile',
  reqType: 'Empty',
  resType: 'LoginProfileRes',
  handler: handleLoginGetProfile
};
