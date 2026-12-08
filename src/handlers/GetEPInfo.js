/**
 * GetEPInfo  (Empty -> CSGetEPInfoRes)
 *
 * Ported verbatim from ported_5.js (handleGetEPInfo).
 * reference: build_get_ep_info_protobuf @ htpp.py:3260.
 */

'use strict';

const { requireAccount } = require('./_shared');
const { ensureElitePassActive, getElitePassState } = require('../elitePass');

function handleGetEPInfo(reqObj, ctx) {
  const account = requireAccount(ctx);
  if (!account) return {};

  if (ensureElitePassActive(account)) ctx.savePlayer();

  const now = Math.floor(Date.now() / 1000);
  const elitePass = getElitePassState(account);
  const epEventId = elitePass.eventId;
  const count = elitePass.badgeCount;

  const rewards = [];
  for (let level = 1; level <= 50; level++) {
    rewards.push({ unlock_id: level, is_ep: 0 });
    rewards.push({ unlock_id: level + 100, is_ep: 1 });
  }

  const challenges = [
    { challenge_id: 1, update_time: now, count_type: 3 },
    { challenge_id: 2, update_time: now, count_type: 16 }
  ];

  return {
    owned_pass: elitePass.ownedPass,
    owned_fp_challenge: elitePass.ownedFpChallenge,
    ep_event_id: epEventId,
    start_time: elitePass.startTime,
    end_time: elitePass.endTime,
    ep_badge: elitePass.badgeId,
    gold_limit_improved: count,
    fp_challenge_item: count,
    purchase_badge_count_today: count,
    week: count,
    daily_reset_time: (Math.floor((now + 86400) / 86400)) * 86400,
    epid_preorder: account.epid_preorder || 0,
    ep_preorder_start_time: account.ep_preorder_start_time || 0,
    ep_preorder_end_time: account.ep_preorder_end_time || 0,
    purchase_ep_count: elitePass.ownedPass ? Math.max(1, Number(account.ep_purchase_count) || 1) : 0,
    rewards,
    challenges
  };
}

module.exports = {
  endpoint: 'GetEPInfo',
  reqType: 'Empty',
  resType: 'CSGetEPInfoRes',
  handler: handleGetEPInfo
};
