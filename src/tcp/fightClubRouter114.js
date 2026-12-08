'use strict';
// APK/OBB MapConfig: game 43, CrossRoad map 11, solo/duo. EVIDENCE-V62.md.
function isFightClub(mode) { return Number(mode?.game_mode) === 43; }
function teamSize(mode) {
  if (!isFightClub(mode) || Number(mode.map_id) !== 11 || ![0, 1].includes(Number(mode.group_mode || 0))) {
    throw new Error('Gladiadores requer Coliseu de Aço e Solo ou Dupla');
  }
  return Number(mode.group_mode || 0) + 1;
}
function serverAddr(fallbackHost) {
  const hostname = process.env.FIGHTCLUB_PUBLIC_HOST || process.env.MATCH_PUBLIC_HOST || fallbackHost;
  return `${hostname}:${process.env.GAME_SERVER_PORT || '10100'}`;
}
function plan(entries) {
  if (!entries.length) return { entries: [], teams: new Map() };
  const size = teamSize(entries[0].mode), units = new Map(), fill = [0, 0];
  const selected = [], teams = new Map();
  for (const e of entries) {
    // Solo always separates players, including a party left over from a duo lobby.
    const key = size > 1 && e.party?.id ? `p:${e.party.id}` : `s:${e.accountId}`;
    if (!units.has(key)) units.set(key, []);
    units.get(key).push(e);
  }
  for (const unit of units.values()) {
    const target = fill.findIndex(n => n + unit.length <= size);
    if (target < 0) continue; // leave a party intact in queue for the next match
    for (const e of unit) { selected.push(e); teams.set(e.accountId, target + 1); }
    fill[target] += unit.length;
  }
  return { entries: selected, teams };
}
module.exports = { isFightClub, teamSize, serverAddr, plan };
