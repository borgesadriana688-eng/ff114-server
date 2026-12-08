/**
 * UnlockAvatarAwakenComic  (CSUnlockAvatarAwakenComicReq -> Empty)
 *
 * Handles unlocking an awaken comic chapter.
 */

'use strict';

const { requireAccount } = require('./_shared');

function handleUnlockAvatarAwakenComic(reqObj, ctx) {
  const account = requireAccount(ctx);
  if (!account) return {};

  ctx.logger.info(`[character] UnlockAvatarAwakenComic uid=${account.uid} avatar=${reqObj && reqObj.original_avatar_id} comic=${reqObj && reqObj.comic_id}`);
  return {};
}

module.exports = {
  endpoint: 'UnlockAvatarAwakenComic',
  reqType: 'CSUnlockAvatarAwakenComicReq',
  resType: 'Empty',
  handler: handleUnlockAvatarAwakenComic
};
