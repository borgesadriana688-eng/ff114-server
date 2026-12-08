'use strict';
const presentation = require('./rankPresentation114');
const bounds = require('./csRankBounds114.json');

// OBB 1.114.1 CSRank.csv: ranking_points is cumulative; the database stores
// the star count within a tier. Native SetOldRankUIGroup subtracts LowerBound
// without clamping before casting to uint32 (2 - 13 became 4294967285).
function points(account, stars, tier) {
  const a = tier === undefined ? account : {...account, cs_rank_tier:tier};
  const id = presentation.clientRank(a, 'cs');
  const row = bounds[id];
  if (!row) throw new Error('Missing client CS rank bounds: ' + id);
  const value = stars ?? a?.cs_rank_star ?? a?.cs_rank_rp ?? 0;
  const n = Number(value);
  return row.lower + Math.max(0, Math.min(1000000, Number.isFinite(n) ? Math.trunc(n) : 0));
}
module.exports = {points, bounds};
