'use strict';
const { BR_SEASON, CS_SEASON } = require('./rankSeasons');
// Seven native RankingTopMaster divisions; bands are existing server policy.
const divisions = Object.freeze(['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'].map((n, i) => Object.freeze({
  value: i + 1, label: `Desafiante ${n}`, lower: i * 5,
  upper: i === 6 ? 0xFFFFFFFF : (i + 1) * 5 - 1
})));
const seasonFor = kind => kind === 'br' ? BR_SEASON : CS_SEASON;
const baseFor = kind => kind === 'br' ? 330 : 324;
function levelForPosition(position) {
  const n = Number(position);
  return Number.isInteger(n) && n > 0 ? divisions.find(d => n >= d.lower && n <= d.upper)?.value || 0 : 0;
}
function positionForLevel(level) {
  const d = divisions.find(d => d.value === Number(level));
  return d ? Math.max(1, d.lower) : 0;
}
function explicitLevel(a, kind = 'br') {
  const grant = a?.rank_presentation?.[`${kind}_master`];
  if (!grant || !divisions.some(d => d.value === grant.level)) return 0;
  if (Number(a[`${kind}_rank_season`]) !== seasonFor(kind) || grant.season !== seasonFor(kind)) return 0;
  const chosen = a.rank_presentation[kind];
  if (Number(a[`${kind}_rank_tier`]) !== grant.tier || Number(chosen?.id) !== grant.rank || Number(chosen?.tier) !== grant.tier) return 0;
  return grant.level;
}
function requestedLevel(value) {
  const n = Number(value);
  if (!['number', 'string'].includes(typeof value) || value === '' || !Number.isInteger(n) || n < 0 || n > 7) {
    const error = new Error('Divisão Desafiante inválida: escolha I a VII ou automático.'); error.status = 400; throw error;
  }
  return n;
}
function remember(state, kind, value, chosen, previous) {
  const key = `${kind}_master`;
  const level = value === undefined
    ? (Number(previous?.rank_presentation?.[kind]?.id) === chosen.id ? explicitLevel(previous, kind) : 0)
    : requestedLevel(value);
  if (!level) { delete state.rank_presentation[key]; return; }
  state.rank_presentation[key] = { level, tier: chosen.tier, rank: chosen.id, season: seasonFor(kind) };
}
function levels(season, max = 7) {
  return divisions.slice(0, Math.min(7, Math.max(1, Number(max) || 7))).map(d => ({
    rank_master_level: d.value, lower_bound: d.lower, upper_bound: d.upper, season_id: Number(season) || 1
  }));
}
module.exports = { divisions, seasonFor, baseFor, levelForPosition, positionForLevel, explicitLevel, requestedLevel, remember, levels };
