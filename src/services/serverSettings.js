'use strict';

/**
 * serverSettings â€” fonte Ãºnica de verdade das configuraÃ§Ãµes do servidor.
 *
 * Criado em 10/08/2026. Resolve trÃªs problemas encontrados na auditoria:
 *
 * 1. O arquivo admin_settings.json nunca existia no disco, entÃ£o tanto o painel
 *    quanto LoginGetBroadcast.js caÃ­am em valores fixos e a barra deslizante
 *    jamais mudava.
 * 2. O frontend enviava `lobby_marquee` e o backend sÃ³ aceitava `scroll_marquee`.
 *    Agora as duas chaves sÃ£o aliases da mesma configuraÃ§Ã£o.
 * 3. `max_level` e `default_likes` existiam numa versÃ£o antiga, foram perdidos
 *    numa regressÃ£o e o frontend continuava referenciando-os.
 *
 * Escrita atÃ´mica (tmp + rename) e cache com verificaÃ§Ã£o de mtime, para que os
 * handlers do jogo enxerguem alteraÃ§Ãµes do painel sem precisar reiniciar.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT_DIR = path.join(__dirname, '..', '..');
const SETTINGS_PATH = process.env.ADMIN_SETTINGS_PATH
  || path.join(ROOT_DIR, 'data', 'admin_settings.json');

const DEFAULTS = Object.freeze({
  server_name: 'Project Wing',
  server_version: '1.114.1',
  ban_message: 'VocÃª foi banido deste servidor. Motivo: {reason}',
  welcome_message: 'Bem-vindo ao servidor!',
  maintenance_mode: false,
  maintenance_message: 'Servidor em manutenÃ§Ã£o. Voltamos em breve!',
  max_players: 100,
  max_level: 1000,
  default_level: 1,
  default_coins: 0,
  default_gems: 0,
  default_likes: 0,
  auto_elite_pass: false,
  scroll_marquee: 'DEVS GABZ Union Project',
  marquee_enabled: true,
  broadcast_enabled: true
});

/** Limites rÃ­gidos expostos ao frontend para montar os formulÃ¡rios. */
const LIMITS = Object.freeze({
  level_hard_cap: 1000,
  likes_hard_cap: 999999999,
  cs_star_hard_cap: 999,
  rank_points_hard_cap: 999999,
  currency_hard_cap: 999999999,
  marquee_max_length: 200
});

let cache = null;
let cacheMtimeMs = 0;

function clampInt(value, min, max, fallback = min) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function text(value, fallback, max) {
  if (value === undefined || value === null) return fallback;
  return String(value).trim().slice(0, max);
}

function normalize(raw = {}) {
  const merged = { ...DEFAULTS, ...(raw && typeof raw === 'object' ? raw : {}) };
  // `lobby_marquee` Ã© aceito como alias histÃ³rico de `scroll_marquee`.
  if (raw && raw.lobby_marquee !== undefined) {
    merged.scroll_marquee = raw.lobby_marquee;
  }
  return {
    server_name: text(merged.server_name, DEFAULTS.server_name, 80) || DEFAULTS.server_name,
    server_version: text(merged.server_version, DEFAULTS.server_version, 30) || DEFAULTS.server_version,
    ban_message: text(merged.ban_message, DEFAULTS.ban_message, 500),
    welcome_message: text(merged.welcome_message, DEFAULTS.welcome_message, 500),
    maintenance_mode: !!merged.maintenance_mode,
    maintenance_message: text(merged.maintenance_message, DEFAULTS.maintenance_message, 500),
    max_players: clampInt(merged.max_players, 1, 10000, DEFAULTS.max_players),
    max_level: clampInt(merged.max_level, 1, LIMITS.level_hard_cap, DEFAULTS.max_level),
    default_level: clampInt(merged.default_level, 1, LIMITS.level_hard_cap, DEFAULTS.default_level),
    default_coins: clampInt(merged.default_coins, 0, LIMITS.currency_hard_cap, DEFAULTS.default_coins),
    default_gems: clampInt(merged.default_gems, 0, LIMITS.currency_hard_cap, DEFAULTS.default_gems),
    default_likes: clampInt(merged.default_likes, 0, LIMITS.likes_hard_cap, DEFAULTS.default_likes),
    auto_elite_pass: !!merged.auto_elite_pass,
    scroll_marquee: text(merged.scroll_marquee, DEFAULTS.scroll_marquee, LIMITS.marquee_max_length),
    marquee_enabled: merged.marquee_enabled === undefined ? true : !!merged.marquee_enabled,
    broadcast_enabled: merged.broadcast_enabled === undefined ? true : !!merged.broadcast_enabled
  };
}

function currentMtimeMs() {
  try {
    return fs.statSync(SETTINGS_PATH).mtimeMs;
  } catch {
    return 0;
  }
}

/** LÃª do disco, aproveitando o cache quando o arquivo nÃ£o mudou. */
function load({ force = false } = {}) {
  const mtime = currentMtimeMs();
  if (!force && cache && mtime === cacheMtimeMs) return { ...cache };
  let raw = {};
  try {
    if (mtime) raw = JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf8'));
  } catch (error) {
    // Arquivo corrompido: preserva uma cÃ³pia para inspeÃ§Ã£o e segue com os padrÃµes.
    try {
      fs.copyFileSync(SETTINGS_PATH, `${SETTINGS_PATH}.corrupt.${Date.now()}`);
    } catch {}
    raw = {};
  }
  cache = normalize(raw);
  cacheMtimeMs = mtime;
  return { ...cache };
}

function save(partial = {}) {
  const incoming = partial && typeof partial === 'object' ? { ...partial } : {};
  // O alias precisa ser resolvido ANTES do merge: `load()` jÃ¡ devolve
  // `scroll_marquee` normalizado e sobrescreveria o valor recebido.
  if (incoming.lobby_marquee !== undefined) {
    if (incoming.scroll_marquee === undefined) incoming.scroll_marquee = incoming.lobby_marquee;
    delete incoming.lobby_marquee;
  }
  const next = normalize({ ...load(), ...incoming });
  fs.mkdirSync(path.dirname(SETTINGS_PATH), { recursive: true });
  const temporary = `${SETTINGS_PATH}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o664 });
  fs.renameSync(temporary, SETTINGS_PATH);
  cache = next;
  cacheMtimeMs = currentMtimeMs();
  return { ...next };
}

/** Garante que o arquivo exista, sem sobrescrever valores jÃ¡ configurados. */
function ensureFile() {
  if (!currentMtimeMs()) return save({});
  return load({ force: true });
}

/** Texto da barra deslizante usado pelos handlers do jogo. */
function marqueeText() {
  const settings = load();
  if (!settings.marquee_enabled) return '';
  return settings.scroll_marquee || DEFAULTS.scroll_marquee;
}

module.exports = {
  SETTINGS_PATH,
  DEFAULTS,
  LIMITS,
  load,
  save,
  ensureFile,
  marqueeText,
  normalize
};
