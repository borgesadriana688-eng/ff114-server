/**
 * GetAvatarAwakenComicInfo  (-> CSGetAvatarAwakenComicInfoRes)
 *
 * Provides comic chapter unlock info for awakenable characters.
 */

'use strict';

const { requireAccount } = require('./_shared');
const { AWAKENING_PAIRS } = require('../services/characterRoster');

function handleGetAvatarAwakenComicInfo(reqObj, ctx) {
  const account = requireAccount(ctx);
  if (!account) return { awaken_comic_info: [] };

  const comics = [];
  for (const pair of AWAKENING_PAIRS) {
    for (let c = 1; c <= 4; c++) {
      comics.push({
        account_id: account.uid,
        original_avatar_id: pair.original_id,
        comic_id: c,
        unlock_num: 3
      });
    }
  }

  return {
    awaken_comic_info: comics
  };
}

module.exports = {
  endpoint: 'GetAvatarAwakenComicInfo',
  reqType: null,
  resType: 'CSGetAvatarAwakenComicInfoRes',
  handler: handleGetAvatarAwakenComicInfo
};
