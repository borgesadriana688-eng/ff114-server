'use strict';

// Battle Royale handoff only. The Contra Squad allocator remains in
// matchmaker.js and is never imported or reimplemented here.
const config = require('../../config/default');
const brConfig = require('../../config/battle-royale.json');
const { getLocalIp } = require('../utils/address');

let fallbackHost = '127.0.0.1';
getLocalIp().then((ip) => { if (ip) fallbackHost = ip; }).catch(() => {});

const gameModes = new Set(
  (Array.isArray(brConfig.game_modes) ? brConfig.game_modes : [1])
    .map(Number)
    .filter(Number.isFinite)
);

function isBattleRoyale(mode) {
  return brConfig.enabled !== false && gameModes.has(Number(mode && mode.game_mode));
}

function serverAddr() {
  const host = (config.domains && config.domains.match) || fallbackHost;
  const port = Number(brConfig.port) || 9001;
  return `${host}:${port}`;
}

// Supplied 1.114 MapLayer/MapLayerSpecialConfig: BR Bermuda layer 1 is
// ExchangeA (Naruto village + base1 Peak); layer 0 is the ordinary map.
function mapLayerId(mode) {
  return brConfig.naruto_theme_114 === true && isBattleRoyale(mode) &&
    Number(mode.game_mode) === 1 && Number(mode.map_id) === 1 ? 1 : 0;
}

module.exports = { isBattleRoyale, serverAddr, mapLayerId, port: () => Number(brConfig.port) || 9001 };
