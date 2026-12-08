'use strict';

// The 1.114.1 private-server ladder uses the same sequential IDs as the
// match engine: 1..30 (Bronze I through Challenger IV).  Keep every award
// entry present so the client never dereferences a missing rank description.
const CLIENT_RANKS = Object.freeze(Array.from({ length: 30 }, (_, i) => i + 1));

function rankAwards() {
  // Each tier must be represented to build the complete ladder. Item rewards
  // are currently unconfigured, so keep the reward lists empty.
  return CLIENT_RANKS.map(rank => ({ rank }));
}

module.exports = { CLIENT_RANKS, rankAwards };
