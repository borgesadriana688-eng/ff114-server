/**
 * OpenTreasureBox  (CSOpenTreasureBoxReq -> CSOpenTreasureBoxRes)
 *
 * Handles opening loot boxes, weapon crates, and item crates from the Vault (Cofre).
 * Generates rewards, adds them to player inventory / wallet, and persists state.
 */

'use strict';

const { requireAccount } = require('./_shared');

// Curated high-tier rewards for crate openings (weapons, character fragments, diamonds, tokens)
const BONUS_REWARD_ITEMS = [
  { id: 901000276, cnt: 1 },  // Angelical Banner
  { id: 902000306, cnt: 1 },  // Angelical Avatar
  { id: 801039059, cnt: 10 }, // Magic Cube Fragments
  { id: 800000001, cnt: 5 },  // Diamond Royale Voucher
  { id: 800000002, cnt: 5 },  // Weapon Royale Voucher
  { id: 800000003, cnt: 5 },  // Incubator Voucher
  { id: 1001000045, cnt: 20 }, // EP Badges
  { id: 103000001, cnt: 1 },  // Classic Jacket
  { id: 104000001, cnt: 1 },  // Classic Pants
  { id: 105000001, cnt: 1 }   // Classic Shoes
];

function handleOpenTreasureBox(reqObj, ctx) {
  const account = requireAccount(ctx);
  if (!account) return {};

  const treasureId = (reqObj && reqObj.treasure_id) || 0;
  const count = Math.max(1, (reqObj && reqObj.item_cnt) || 1);

  ctx.logger.info(`[vault] OpenTreasureBox uid=${account.uid} box=${treasureId} count=${count}`);

  // Generate rewarded items
  const rewardedItems = [];
  const coinsAwarded = count * 500;
  const gemsAwarded = count > 5 ? count * 10 : 0;

  // Pick rewards based on count
  for (let i = 0; i < count; i++) {
    const rewardIdx = (treasureId + i) % BONUS_REWARD_ITEMS.length;
    const baseReward = BONUS_REWARD_ITEMS[rewardIdx];
    rewardedItems.push({
      id: baseReward.id,
      cnt: baseReward.cnt,
      expire_time: 0,
      left_use_times: -1,
      history_owned_cnt: baseReward.cnt,
      item_status: 1,
      left_expire_time: 0,
      is_new: true,
      acquire_time: Date.now()
    });
  }

  // Update wallet
  if (!account.wallet) {
    account.wallet = { coins: account.coins || 0, gems: account.gems || 0 };
  }
  account.wallet.coins = (account.wallet.coins || 0) + coinsAwarded;
  account.coins = account.wallet.coins;
  if (gemsAwarded > 0) {
    account.wallet.gems = (account.wallet.gems || 0) + gemsAwarded;
    account.gems = account.wallet.gems;
  }

  ctx.savePlayer();

  return {
    awards: {
      items: rewardedItems,
      coins: coinsAwarded,
      gems: gemsAwarded,
      exps: count * 100,
      activeness: count * 10,
      accelerators: 0
    },
    left_box_num: 0,
    exchangedAwards: []
  };
}

module.exports = {
  endpoint: 'OpenTreasureBox',
  reqType: 'CSOpenTreasureBoxReq',
  resType: 'CSOpenTreasureBoxRes',
  handler: handleOpenTreasureBox
};
