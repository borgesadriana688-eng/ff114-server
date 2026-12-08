'use strict';

// Protocol boundary for 1.114.1: OBB Rank/CSRank IDs are not engine TierID.
// Keep the deployed engine's 1..30 values and points untouched. The panel's
// explicit native selection is stored with its engine tier and stops applying
// as soon as gameplay changes that tier. No competitive position is inferred.
const catalog = require('./rankCatalog114.json');
const legacyBR = [301,302,303,304,305,306,307,308,309,310,311,312,313,314,
  316,317,318,319,321,322,323,324,323,323,324,325,326,327,328,329];
const legacyCS = [301,302,303,304,305,306,307,308,309,310,311,312,313,314,
  316,317,318,319,321,321,321,321,322,322,322,322,323,323,324,324];
function list(kind) { if (!catalog[kind]) throw new Error('Invalid rank mode'); return catalog[kind]; }
function legacyId(tier, kind) {
  const n = Number(tier);
  if (list(kind).some(r => r.value === n)) return n;
  return (kind === 'br' ? legacyBR : legacyCS)[n - 1] || 301;
}
function engineTier(a, kind) { return Number(a?.[`${kind}_rank_tier`] ?? (kind === 'br' ? a?.rank : 1)) || 1; }
function clientRank(a, kind = 'br') {
  const tier = engineTier(a, kind), selected = a?.rank_presentation?.[kind];
  if (Number(selected?.tier) === tier && list(kind).some(r => r.value === Number(selected.id))) return Number(selected.id);
  return legacyId(tier, kind);
}
function clientPeak(a, kind = 'br') {
  const peak = Math.max(engineTier(a, kind), Number(a?.[`${kind}_rank_peak`]) || 0);
  const selected = a?.rank_presentation?.[`${kind}_peak`];
  const previous = Number(selected?.tier) === peak && list(kind).some(r => r.value === Number(selected.id))
    ? Number(selected.id) : legacyId(peak, kind);
  return Math.max(clientRank(a, kind), previous);
}
function selection(value, a, kind) {
  if (value === undefined) return { id: clientRank(a, kind), tier: engineTier(a, kind) };
  const n = Number(value);
  // Existing integrations can still send the old internal IDs. Arbitrary or
  // out-of-range values must not be silently clamped to another badge.
  if (!Number.isInteger(n) || !(n >= 0 && n <= 30 || list(kind).some(r => r.value === n))) {
    const error = new Error('Patente inválida para o cliente 1.114.1'); error.status = 400; throw error;
  }
  const native = list(kind).find(r => r.value === n);
  return native ? {id:n,tier:native.engineTier} : {id:legacyId(n,kind),tier:n};
}
function remember(state, kind, selected, previous) {
  const oldPeak = clientPeak(previous, kind);
  state.rank_presentation = {...state.rank_presentation,
    [kind]: {id:selected.id,tier:selected.tier},
    [`${kind}_peak`]: {id:Math.max(oldPeak,selected.id),tier:Math.max(Number(previous?.[`${kind}_rank_peak`])||0,selected.tier)}};
}
function sqlRank(kind, hasState = true) {
  const column = `${kind}_rank_tier`, ids = list(kind).map(r => r.value).join(',');
  const legacy = `CASE ${column} ${Array.from({length:30}, (_,i) => `WHEN ${i+1} THEN ${legacyId(i+1,kind)}`).join(' ')} ELSE 301 END`;
  if (!hasState) return legacy;
  const state = "CASE WHEN json_valid(state) THEN state ELSE '{}' END";
  const id = `json_extract(${state}, '$.rank_presentation.${kind}.id')`;
  const tier = `json_extract(${state}, '$.rank_presentation.${kind}.tier')`;
  return `(CASE WHEN ${tier} = ${column} AND ${id} IN (${ids}) THEN ${id} ELSE ${legacy} END)`;
}
function panelLeaderboard(db, kind, onlineSet, limit) {
  const view = kind === 'cs' ? 'v_rank_leaderboard_cs' : 'v_rank_leaderboard_br';
  const order = sqlRank(kind);
  return db.prepare(`SELECT * FROM accounts WHERE account_id IN (SELECT account_id FROM ${view}) ORDER BY ${order} DESC, ${kind}_rank_rp DESC, account_id ASC LIMIT ?`)
    .all(limit).map((row, index) => {
      let state = {}; try { state = JSON.parse(row.state || '{}'); } catch (_) {}
      const a = {...state,...row};
      return {position:index+1,uid:Number(row.account_id),nickname:String(row.nickname||'Player'),
        tier:clientRank(a,kind),rp:Number(row[`${kind}_rank_rp`]||0),peak:clientPeak(a,kind),
        matches:Number(row[`${kind}_rank_matches`]||0),season:Number(row[`${kind}_rank_season`]||0),online:onlineSet.has(Number(row.account_id))};
    });
}
module.exports = { catalog, list, legacyId, clientRank, clientPeak, selection, remember, sqlRank, panelLeaderboard };
