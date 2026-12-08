/**
 * GetAwakenAvatarByAwakenComic  (CSGetAwakenAvatarByAwakenComicReq -> CSGetAwakenAvatarByAwakenComicRes)
 *
 * Handles claiming the awakened character after completing awakening.
 */

'use strict';

const { requireAccount, syncSelectedItemsFromProfile } = require('./_shared');
const { AWAKENING_PAIRS, ROSTER_DEFINITIONS, buildCharacterProfile } = require('../services/characterRoster');

function handleGetAwakenAvatarByAwakenComic(reqObj, ctx) {
  const account = requireAccount(ctx);
  if (!account) return { awards: { items: [], coins: 0, gems: 0 } };

  const originalId = (reqObj && reqObj.original_avatar_id) || 0;
  const pair = AWAKENING_PAIRS.find((p) => p.original_id === originalId);
  const awakenId = pair ? pair.awaken_id : originalId + 10;

  if (!account.profile) account.profile = {};
  if (!Array.isArray(account.profile.profiles)) account.profile.profiles = [];
  const profiles = account.profile.profiles;

  let awakenProf = profiles.find((p) => p.avatar_id === awakenId);
  if (!awakenProf) {
    const def = ROSTER_DEFINITIONS.find((d) => d.id === awakenId) || { id: awakenId, skill: awakenId };
    awakenProf = buildCharacterProfile(def, false);
    profiles.push(awakenProf);
  } else {
    awakenProf.unlocked_level = 6;
  }

  ctx.savePlayer();
  ctx.logger.info(`[character] GetAwakenAvatarByAwakenComic uid=${account.uid} original=${originalId} awaken=${awakenId}`);

  return {
    awards: {
      items: [
        {
          id: awakenId,
          cnt: 1,
          expire_time: 0,
          left_use_times: -1,
          history_owned_cnt: 1,
          item_status: 1,
          left_expire_time: 0,
          is_new: true,
          acquire_time: Date.now()
        }
      ],
      coins: 1000,
      gems: 0,
      exps: 500,
      activeness: 50,
      accelerators: 0
    }
  };
}

module.exports = {
  endpoint: 'GetAwakenAvatarByAwakenComic',
  reqType: 'CSGetAwakenAvatarByAwakenComicReq',
  resType: 'CSGetAwakenAvatarByAwakenComicRes',
  handler: handleGetAwakenAvatarByAwakenComic
};
