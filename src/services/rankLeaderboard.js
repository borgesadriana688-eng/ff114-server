'use strict';
const presentation = require('./rankPresentation114');
const master = require('./rankMaster114');

// Read the authoritative rank columns, not the cached login document. Sorting
// and position calculation share the same season/filter and deterministic tie.
function createLeaderboard(db, getPlayer, basicInfo, clientRP, season, kind = 'br') {
  if (!['br', 'cs'].includes(kind)) throw new Error('Invalid rank mode');
  const eligible = `${kind}_rank_season = ? AND (${kind}_rank_matches > 0 OR ${kind}_rank_rp > 0 OR ${kind}_rank_tier > 1)`;
  const rankOrder = presentation.sqlRank(kind, db.prepare('PRAGMA table_info(accounts)').all().some(c => c.name === 'state'));
  const order = `${rankOrder} DESC, ${kind}_rank_rp DESC, account_id ASC`;
  const count = db.prepare(`SELECT count(*) AS n FROM accounts WHERE ${eligible}`);
  const rows = db.prepare(`SELECT account_id, ${kind}_rank_tier AS tier, ${kind}_rank_rp AS rp FROM accounts WHERE ${eligible} ORDER BY ${order} LIMIT ? OFFSET ?`);
  const own = db.prepare(`SELECT * FROM (SELECT account_id, ${kind}_rank_tier AS tier, ${kind}_rank_rp AS rp, ROW_NUMBER() OVER (ORDER BY ${order}) AS pos FROM accounts WHERE ${eligible}) WHERE account_id = ?`);
  const grants = db.prepare(`SELECT account_id, ${kind}_rank_tier AS tier, ${kind}_rank_rp AS rp FROM accounts WHERE ${eligible} AND json_extract(CASE WHEN json_valid(state) THEN state ELSE '{}' END, '$.rank_presentation.${kind}_master.level') BETWEEN 1 AND 7 ORDER BY ${order}`);
  const clamp = (v, fallback, low, high) => Number.isFinite(Number(v)) && Number(v) >= low ? Math.min(high, Math.trunc(Number(v))) : fallback;
  function item(row, pos) {
    const account = getPlayer(row.account_id);
    const rank = presentation.clientRank({...account, [`${kind}_rank_tier`]: Number(row.tier)}, kind);
    const score = kind === 'cs' ? require('./csRankPoints114').points(account, row.rp, row.tier) : clientRP(row.rp);
    const basic = basicInfo(account || { uid: row.account_id });
    // These values must come from this DB snapshot even if a repository caches.
    if (kind === 'br') { basic.rank = rank; basic.ranking_points = score; basic.season_id = season; }
    else { basic.cs_rank = rank; basic.cs_ranking_points = score; }
    // SetLeaderBoardInfo @4F18918/@4F18AC0 reads both nested objects.
    basic.account_prefers = { ...(account?.account_prefers || {}) };
    basic.prime_privilege_detail = { account_id: row.account_id,
      prime_level: Math.max(0, Math.min(8, Number(account?.prime_level) || 0)) };
    return { account_id: row.account_id, score, pos,
      account_profile: { basic_info: basic, stat: {}, rank, ranking_points: score } };
  }
  function position(uid) { return Number(own.get(season, uid)?.pos || -1); }
  // A leaderboard position is not a grandmaster title. Require qualification
  // under this server's configured ladder before publishing the title map.
  function peakItems() {
    const model = require('../db/rank');
    const minTier = model.TIER.CHALLENGER_1;
    const candidates = new Map(rows.all(season, 100, 0).map(r => [r.account_id, r]));
    for (const r of grants.all(season)) {
      if (master.explicitLevel(getPlayer(r.account_id), kind)) candidates.set(r.account_id, r);
    }
    return [...candidates.values()]
      .filter(r => master.explicitLevel(getPlayer(r.account_id), kind) || r.tier >= minTier && (kind !== 'br' || r.rp >= model.TIER_MIN[minTier]))
      .map((r, i) => {
        const level = master.explicitLevel(getPlayer(r.account_id), kind);
        const score = kind === 'cs' ? require('./csRankPoints114').points(getPlayer(r.account_id), r.rp, r.tier) : clientRP(r.rp);
        return { unique_id: r.account_id, score, pos: level ? master.positionForLevel(level) : i + 1 };
      });
  }
  function peakPosition(uid) {
    const level = master.explicitLevel(getPlayer(uid), kind);
    return level ? master.positionForLevel(level) : peakItems().find(r => Number(r.unique_id) === Number(uid))?.pos || 0;
  }
  function board(req = {}, uid) {
    // ELeaderboard.Leaderboard_RANKING_SCORE=1 in the supplied 1.114 dump.
    // Other boards keep their existing empty behavior; do not mislabel BR as CS.
    if (Number(req.main_type) !== (kind === 'br' ? 1 : 13) || (Number(req.main_key) && Number(req.main_key) !== season)) return { items: [], leaderboard_size: 0 };
    const size = clamp(req.page_size, 100, 1, 100);
    const page = clamp(req.page_index, 0, 0, 100000);
    const offset = page * size;
    const result = { items: rows.all(season, size, offset).map((r, i) => item(r, offset + i + 1)), leaderboard_size: count.get(season).n };
    if (req.get_self) {
      const row = own.get(season, uid);
      result.self = row ? item(row, Number(row.pos)) : { account_id: uid, pos: -1 };
    }
    return result;
  }
  return { board, position, peakItems, peakPosition };
}

const live = {};
function current(kind = 'br') {
  if (!live[kind]) live[kind] = createLeaderboard(require('../db/accounts').db,
    require('../db/player').getById, require('../handlers/_shared').buildAccountInfoBasic,
    kind === 'br' ? require('../db/rank').clientRP : Number,
    kind === 'br' ? require('./rankSeasons').BR_SEASON : require('./rankSeasons').CS_SEASON, kind);
  return live[kind];
}

function primeDetail(a) {
  const prime=require('./primeService');const currentMonth=prime.monthId();
  return {account_id:a.uid || a.account_id,prime_level:prime.normalizeLevel(a.prime_level),
    privilege_id_list:prime.unlockedPrivileges(a.prime_level),
    monthly_points:Number(a.prime_month_id)===currentMonth?Math.max(0,Number(a.prime_monthly_points)||0):0,
    annually_points:Math.max(0,Number(a.prime_annually_points)||0),
    sum_points:Math.max(0,Number(a.prime_sum_points ?? a.prime_points)||0)};
}
function createPrimeLeaderboard(db,getPlayer,basicInfo) {
  return (req={},uid)=>{
    const key={28:'sum_points',29:'annually_points',30:'monthly_points'}[req.main_type];
    if (!key) return {items:[],leaderboard_size:0};
    const size=Math.min(100,Math.max(1,Number(req.page_size)||100)),page=Math.max(0,Number(req.page_index)||0);
    const entries=db.prepare('SELECT account_id FROM accounts ORDER BY account_id').all().map(r=>getPlayer(r.account_id))
      .filter(a=>a && Number(a.prime_level)>0).map(a=>({a,p:primeDetail(a)}))
      .sort((x,y)=>y.p[key]-x.p[key] || Number(x.a.uid)-Number(y.a.uid));
    const items=entries.map(({a,p},i)=>{const basic=basicInfo(a);basic.account_prefers={...(a.account_prefers||{})};basic.prime_privilege_detail=p;
      return {account_id:Number(a.uid || a.account_id),score:p[key],pos:i+1,account_profile:{basic_info:basic,stat:{},rank:basic.rank,ranking_points:basic.ranking_points}};});
    return {items:items.slice(page*size,(page+1)*size),leaderboard_size:items.length,
      ...(req.get_self?{self:items.find(x=>x.account_id===uid)||{account_id:uid,pos:-1}}:{})};
  };
}
let primeLive;function primeBoard(req,uid) {
  primeLive ||= createPrimeLeaderboard(require('../db/accounts').db,require('../db/player').getById,require('../handlers/_shared').buildAccountInfoBasic);
  return primeLive(req,uid);
}
module.exports = { createLeaderboard, current, primeDetail, createPrimeLeaderboard, primeBoard };
