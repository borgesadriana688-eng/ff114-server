'use strict';

/**
 * Compatibilidade do armazenamento legado de novidades do Painel Wing.
 *
 * O backup do backend recebido referencia este módulo, mas não o inclui.
 * Ele mantém o mesmo contrato usado por ff_admin_panel.js e separa as
 * novidades legadas dos slots visuais gerenciados por assetStore.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT_DIR = path.join(__dirname, '..', '..');
const STORE_PATH = process.env.ADMIN_ANNOUNCEMENTS_STORE
  || path.join(ROOT_DIR, 'data', 'announcements.json');
const PLACEMENTS = Object.freeze(['popup', 'billboard', 'both']);
const DEFAULT_IMAGE = '/media/announcements/bem-vindo.png';

function nowSecs() {
  return Math.floor(Date.now() / 1000);
}

function text(value, fallback = '', max = 2000) {
  if (value === undefined || value === null) return fallback;
  return String(value).trim().slice(0, max);
}

function clampInt(value, min, max, fallback) {
  const number = Number.parseInt(value, 10);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
}

function normalizePlacement(value, fallback = 'popup') {
  const key = String(value || '').trim().toLowerCase();
  return PLACEMENTS.includes(key) ? key : fallback;
}

function normalizeUrl(value, fallback = '') {
  const raw = text(value, fallback, 2048);
  if (!raw || /^(javascript|data|vbscript|file):/i.test(raw) || raw.includes('..')) return fallback;
  if (/^https?:\/\//i.test(raw)) return raw;
  if (/^\/media\/(announcements|admin)\/[^/\\]+$/i.test(raw)) return raw;
  if (/^[A-Za-z0-9][A-Za-z0-9._/-]*\.(png|jpe?g|webp|gif)$/i.test(raw)) return raw;
  return fallback;
}

function normalize(input = {}, existing = null) {
  const base = existing || {};
  const start = Number.isFinite(Number(input.start_time))
    ? Math.floor(Number(input.start_time))
    : (Number.isFinite(Number(base.start_time)) ? base.start_time : nowSecs() - 60);
  const end = Number.isFinite(Number(input.end_time))
    ? Math.floor(Number(input.end_time))
    : (Number.isFinite(Number(base.end_time)) ? base.end_time : nowSecs() + 3650 * 86400);
  const image = normalizeUrl(input.image_url, base.image_url || DEFAULT_IMAGE) || DEFAULT_IMAGE;
  return {
    id: clampInt(input.id ?? base.id, 1, 2147483647, 1),
    title: text(input.title, base.title || '', 160),
    description: text(input.description, base.description || '', 2000),
    image_url: image,
    action_url: normalizeUrl(input.action_url, base.action_url || ''),
    placement: normalizePlacement(input.placement, base.placement || 'popup'),
    active: input.active === undefined ? (base.active === undefined ? true : !!base.active) : !!input.active,
    embedded_browser: input.embedded_browser === undefined
      ? (base.embedded_browser === undefined ? true : !!base.embedded_browser)
      : !!input.embedded_browser,
    start_time: start,
    end_time: Math.max(start + 60, end),
    language: text(input.language, base.language || 'pt-BR', 20) || 'pt-BR',
    region: (text(input.region, base.region || 'BR', 12) || 'BR').toUpperCase(),
    sort_order: clampInt(input.sort_order ?? base.sort_order, 1, 2147483647, 1),
    created_at: base.created_at || new Date().toISOString(),
    updated_at: new Date().toISOString(),
    updated_by: text(input.updated_by, base.updated_by || 'sistema', 80)
  };
}

function sortRows(rows) {
  return [...rows].sort((a, b) => (a.sort_order - b.sort_order) || (a.id - b.id));
}

function writeAll(rows) {
  fs.mkdirSync(path.dirname(STORE_PATH), { recursive: true });
  const temporary = `${STORE_PATH}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(sortRows(rows), null, 2)}\n`, { mode: 0o664 });
  fs.renameSync(temporary, STORE_PATH);
  cache = sortRows(rows);
  cacheMtimeMs = currentMtimeMs();
  return cache.map((item) => ({ ...item }));
}

function currentMtimeMs() {
  try { return fs.statSync(STORE_PATH).mtimeMs; } catch { return 0; }
}

function ensureStore() {
  fs.mkdirSync(path.dirname(STORE_PATH), { recursive: true });
  if (!fs.existsSync(STORE_PATH)) writeAll([]);
}

let cache = null;
let cacheMtimeMs = -1;

function readAll({ force = false } = {}) {
  ensureStore();
  const mtime = currentMtimeMs();
  if (!force && cache && mtime === cacheMtimeMs) return cache.map((item) => ({ ...item }));
  let rows = [];
  try {
    const parsed = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
    if (!Array.isArray(parsed)) throw new Error('Formato inválido');
    rows = parsed.map((item) => normalize(item, item));
  } catch {
    try { fs.copyFileSync(STORE_PATH, `${STORE_PATH}.corrupt.${Date.now()}`); } catch {}
    rows = [];
    writeAll(rows);
  }
  cache = sortRows(rows);
  cacheMtimeMs = currentMtimeMs();
  return cache.map((item) => ({ ...item }));
}

function activeRows(rows, at = nowSecs()) {
  return rows.filter((item) => item.active && item.start_time <= at && item.end_time >= at);
}

function nextId(rows) {
  return rows.reduce((max, item) => Math.max(max, Number(item.id) || 0), 0) + 1;
}

function list() {
  return readAll();
}

function listActive({ at = nowSecs() } = {}) {
  return activeRows(readAll(), at);
}

function listPopups({ at = nowSecs() } = {}) {
  return activeRows(readAll(), at).filter((item) => item.placement === 'popup' || item.placement === 'both');
}

function listBillboards({ at = nowSecs() } = {}) {
  return activeRows(readAll(), at).filter((item) => item.placement === 'billboard' || item.placement === 'both');
}

function create(input = {}) {
  const rows = readAll();
  const item = normalize({ ...input, id: nextId(rows) });
  if (!item.title) throw new Error('Informe o título da novidade');
  rows.push(item);
  writeAll(rows);
  return item;
}

function update(id, input = {}) {
  const rows = readAll();
  const index = rows.findIndex((item) => item.id === Number(id));
  if (index < 0) return null;
  rows[index] = normalize({ ...input, id: rows[index].id }, rows[index]);
  writeAll(rows);
  return rows[index];
}

function remove(id) {
  const rows = readAll();
  const index = rows.findIndex((item) => item.id === Number(id));
  if (index < 0) return null;
  const [removed] = rows.splice(index, 1);
  writeAll(rows);
  return removed;
}

function reorder(items) {
  const rows = readAll();
  const order = new Map((Array.isArray(items) ? items : [])
    .map((item) => [Number(item.id), Number(item.sort_order)])
    .filter(([id, sortOrder]) => Number.isFinite(id) && Number.isFinite(sortOrder)));
  for (const row of rows) {
    if (order.has(row.id)) row.sort_order = clampInt(order.get(row.id), 1, 2147483647, row.sort_order);
  }
  return writeAll(rows);
}

function duplicate(id) {
  const source = readAll().find((item) => item.id === Number(id));
  if (!source) return null;
  return create({
    ...source,
    id: undefined,
    title: `${source.title} (cópia)`,
    sort_order: source.sort_order + 1,
    created_at: undefined,
    updated_at: undefined
  });
}

module.exports = {
  STORE_PATH,
  PLACEMENTS,
  normalizePlacement,
  list,
  listActive,
  listPopups,
  listBillboards,
  create,
  update,
  remove,
  reorder,
  duplicate
};

ensureStore();
