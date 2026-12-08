/**
 * GetTreasureBox  (-> CSGetTreasureBoxRes)
 *
 * Provides crate and treasure box descriptions for Vault and Store.
 */

'use strict';

const { requireAccount } = require('./_shared');

function handleGetTreasureBox(reqObj, ctx) {
  const account = requireAccount(ctx);
  if (!account) return { boxes: [], crates: [] };

  return {
    boxes: [
      {
        id: 400046065,
        treasure_boxes: [
          {
            award_id: 1307000001,
            is_preview: true,
            is_big_reward: true,
            award_num: 2
          }
        ]
      }
    ],
    crates: []
  };
}

module.exports = {
  endpoint: 'GetTreasureBox',
  reqType: null,
  resType: 'CSGetTreasureBoxRes',
  handler: handleGetTreasureBox
};
