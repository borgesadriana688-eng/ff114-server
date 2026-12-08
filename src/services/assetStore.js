'use strict';

/**
 * assetStore — fonte única de verdade dos assets visuais do jogo.
 *
 * Criado em 10/08/2026 para resolver a causa raiz do problema relatado:
 * o painel salvava as imagens, mas o servidor do jogo respondia ao cliente
 * com URLs fixas escritas no código dos handlers. Este store passa a ser
 * lido tanto pelo painel quanto pelos handlers do jogo.
 *
 * Decisões de projeto:
 *
 *  - ID ESTÁVEL: cada asset tem `id` numérico imutável e `slot` textual
 *    (ex.: 'outdoor_01'). O slot é o vínculo com o local exato dentro do jogo
 *    e NUNCA muda quando a imagem é substituída. Trocar a imagem preserva o
 *    ID, exatamente como pedido.
 *
 *  - VERSIONAMENTO (`rev`): incrementado a cada troca de imagem. As URLs
 *    entregues ao cliente recebem `?v=<rev>`, então o cache do dispositivo é
 *    invalidado sem precisar apagar arquivo nenhum no servidor.
 *
 *  - RESTAURAR PADRÃO: `default_image_url` guarda a imagem original de fábrica,
 *    permitindo voltar ao estado inicial sem perder o histórico.
 *
 *  - ESCRITA ATÔMICA: tmp + rename, igual ao announcementStore, para que um
 *    handler do jogo nunca leia um JSON pela metade.
 *
 *  - CACHE POR MTIME: os handlers do jogo chamam este módulo a cada request.
 *    Reler o disco toda vez seria desperdício, então o cache só é invalidado
 *    quando o mtime do arquivo muda — mesmo padrão já usado no serverSettings.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT_DIR = path.join(__dirname, '..', '..');
const STORE_PATH = process.env.ADMIN_ASSETS_STORE
  || path.join(ROOT_DIR, 'data', 'game_assets.json');

/**
 * Categorias pedidas pelo usuário. `target` documenta onde cada categoria é
 * consumida dentro do jogo, e é usado pelos handlers para filtrar.
 */
const CATEGORIES = Object.freeze({
  banner: {
    label: 'Banners',
    target: 'splash',
    description: 'Banners exibidos na tela de entrada e no lobby'
  },
  poster: {
    label: 'Posters',
    target: 'advert',
    description: 'Posters e cartazes promocionais do lobby'
  },
  outdoor: {
    label: 'Outdoors',
    target: 'billboard',
    description: 'Outdoors posicionados dentro do mapa'
  },
  news: {
    label: 'Imagens de novidades',
    target: 'announcement',
    description: 'Imagens da tela de novidades/anúncios'
  },
  event: {
    label: 'Imagens de eventos',
    target: 'announcement',
    description: 'Imagens de eventos e campanhas temporárias'
  },
  other: {
    label: 'Outras imagens do jogo',
    target: 'misc',
    description: 'Demais imagens gerenciadas pelo painel'
  }
});

const CATEGORY_KEYS = Object.freeze(Object.keys(CATEGORIES));
const DEFAULT_IMAGE = '/media/announcements/bem-vindo.png';

function nowIso() {
  return new Date().toISOString();
}

function nowSecs() {
  return Math.floor(Date.now() / 1000);
}

function clampInt(value, min, max, fallback = min) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function text(value, fallback = '', max = 200) {
  if (value === undefined || value === null) return fallback;
  return String(value).trim().slice(0, max);
}

function normalizeCategory(value, fallback = 'other') {
  const key = String(value || '').trim().toLowerCase();
  if (CATEGORY_KEYS.includes(key)) return key;
  return CATEGORY_KEYS.includes(fallback) ? fallback : 'other';
}

/**
 * Converte um nome livre em slug utilizável como slot.
 * Ex.: "Outdoor Praça Central 2" -> "outdoor-praca-central-2"
 */
function slugify(value, fallback = 'asset') {
  const slug = String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
    .slice(0, 48);
  return slug || fallback;
}

/**
 * Aceita as mesmas origens que o announcementStore, mantendo compatibilidade:
 *  - http(s) absoluto
 *  - /media/announcements/... e /media/admin/... servidos pelo painel
 *  - asset relativo do próprio cliente (ex.: OB17/Installment/foo.png)
 * Rejeita javascript:, data:, path traversal.
 */
function normalizeUrl(value, fallback = '') {
  const raw = text(value, fallback, 2048);
  if (!raw) return '';
  if (/^(javascript|data|vbscript|file):/i.test(raw)) return fallback;
  if (raw.includes('..')) return fallback;
  if (/^https?:\/\//i.test(raw)) return raw;
  if (/^\/media\/(announcements|admin)\/[^/\\]+$/.test(raw)) return raw;
  if (/^[A-Za-z0-9][A-Za-z0-9._/-]*\.(png|jpe?g|webp|gif)$/i.test(raw)) return raw;
  return fallback;
}

function normalizeAsset(input = {}, existing = null) {
  const base = existing || {};
  const category = normalizeCategory(input.category, base.category || 'other');
  const name = text(input.name, base.name || CATEGORIES[category].label, 120)
    || CATEGORIES[category].label;

  // O slot é o vínculo com o local dentro do jogo: definido na criação e
  // preservado em toda atualização posterior.
  const slot = base.slot || slugify(input.slot || name, `${category}-${Date.now()}`);

  const imageUrl = normalizeUrl(input.image_url, base.image_url || DEFAULT_IMAGE)
    || DEFAULT_IMAGE;
  const defaultUrl = normalizeUrl(
    input.default_image_url,
    base.default_image_url || imageUrl
  ) || DEFAULT_IMAGE;

  // rev só avança quando a imagem realmente muda: é o que invalida o cache.
  const imageChanged = !!existing && existing.image_url !== imageUrl;
  const rev = existing
    ? clampInt(existing.rev, 1, 2147483647, 1) + (imageChanged ? 1 : 0)
    : 1;

  const start = Number.isFinite(Number(input.start_time))
    ? Math.floor(Number(input.start_time))
    : (Number.isFinite(Number(base.start_time)) ? base.start_time : nowSecs() - 60);
  const end = Number.isFinite(Number(input.end_time))
    ? Math.floor(Number(input.end_time))
    : (Number.isFinite(Number(base.end_time)) ? base.end_time : nowSecs() + (86400 * 3650));

  return {
    id: clampInt(input.id ?? base.id, 1, 2147483647, 1),
    slot,
    category,
    name,
    description: text(input.description, base.description || '', 500),
    image_url: imageUrl,
    default_image_url: defaultUrl,
    action_url: normalizeUrl(input.action_url, base.action_url || ''),
    active: input.active === undefined
      ? (base.active === undefined ? true : !!base.active)
      : !!input.active,
    sort_order: Number.isFinite(Number(input.sort_order))
      ? Math.floor(Number(input.sort_order))
      : (Number.isFinite(Number(base.sort_order)) ? base.sort_order : 1),
    rev,
    language: text(input.language, base.language || 'pt-BR', 20) || 'pt-BR',
    region: (text(input.region, base.region || 'BR', 12) || 'BR').toUpperCase(),
    embedded_browser: input.embedded_browser === undefined
      ? (base.embedded_browser === undefined ? true : !!base.embedded_browser)
      : !!input.embedded_browser,
    start_time: start,
    end_time: Math.max(start + 60, end),
    created_at: base.created_at || nowIso(),
    updated_at: nowIso(),
    updated_by: text(input.updated_by, base.updated_by || 'sistema', 60)
  };
}

/**
 * Assets de fábrica. Criados apenas na primeira execução, para que o painel
 * abra já com slots reais em vez de uma lista vazia. Os slots de outdoor
 * seguem a numeração usada pelo mapa.
 */
function seedAssets() {
  const secs = nowSecs();
  const rows = [];
  let id = 1;

  const push = (category, slot, name, sortOrder) => {
    rows.push(normalizeAsset({
      id: id++,
      slot,
      category,
      name,
      image_url: DEFAULT_IMAGE,
      default_image_url: DEFAULT_IMAGE,
      active: true,
      sort_order: sortOrder,
      start_time: secs - 60,
      end_time: secs + (86400 * 3650),
      updated_by: 'sistema'
    }));
  };

  push('banner', 'banner_01', 'Banner principal', 1);
  push('banner', 'banner_02', 'Banner secundário', 2);
  push('poster', 'poster_01', 'Poster do lobby', 1);
  for (let index = 1; index <= 4; index += 1) {
    push('outdoor', `outdoor_0${index}`, `Outdoor ${index} do mapa`, index);
  }
  push('news', 'news_01', 'Novidade principal', 1);
  push('event', 'event_01', 'Evento em destaque', 1);

  return rows;
}

function ensureStore() {
  fs.mkdirSync(path.dirname(STORE_PATH), { recursive: true });
  if (!fs.existsSync(STORE_PATH)) writeAll(seedAssets());
}

let cache = null;
let cacheMtimeMs = -1;

function currentMtimeMs() {
  try {
    return fs.statSync(STORE_PATH).mtimeMs;
  } catch {
    return 0;
  }
}

function readAll({ force = false } = {}) {
  ensureStore();
  const mtime = currentMtimeMs();
  if (!force && cache && mtime === cacheMtimeMs) return cache.map((item) => ({ ...item }));
  let rows = [];
  try {
    const parsed = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
    if (!Array.isArray(parsed)) throw new Error('Formato inválido');
    // Normaliza passando o próprio item como `existing` para não inflar `rev`.
    rows = parsed.map((item) => normalizeAsset(item, item));
  } catch {
    try {
      fs.copyFileSync(STORE_PATH, `${STORE_PATH}.corrupt.${Date.now()}`);
    } catch {}
    rows = seedAssets();
    writeAll(rows);
  }
  cache = rows;
  cacheMtimeMs = currentMtimeMs();
  return rows.map((item) => ({ ...item }));
}

function writeAll(rows) {
  fs.mkdirSync(path.dirname(STORE_PATH), { recursive: true });
  const sorted = sortRows(rows);
  const temporary = `${STORE_PATH}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(sorted, null, 2)}\n`, { mode: 0o664 });
  fs.renameSync(temporary, STORE_PATH);
  cache = sorted;
  cacheMtimeMs = currentMtimeMs();
  return sorted;
}

function sortRows(rows) {
  return [...rows].sort((a, b) => {
    const categoryDiff = CATEGORY_KEYS.indexOf(a.category) - CATEGORY_KEYS.indexOf(b.category);
    if (categoryDiff) return categoryDiff;
    return (a.sort_order - b.sort_order) || (a.id - b.id);
  });
}

function nextId(rows) {
  return rows.reduce((max, item) => Math.max(max, Number(item.id) || 0), 0) + 1;
}

// --- API pública -----------------------------------------------------------

function list({ category = null } = {}) {
  const rows = readAll();
  if (!category) return rows;
  const key = normalizeCategory(category);
  return rows.filter((item) => item.category === key);
}

function get(id) {
  return readAll().find((item) => item.id === Number(id)) || null;
}

function getBySlot(slot) {
  const key = String(slot || '').trim().toLowerCase();
  return readAll().find((item) => item.slot === key) || null;
}

/** Ativos e dentro da janela de exibição. */
function listActive({ category = null, at = nowSecs() } = {}) {
  return list({ category }).filter((item) => item.active
    && item.start_time <= at
    && item.end_time >= at);
}

/** Assets ativos cuja categoria alimenta um determinado alvo do jogo. */
function listByTarget(target, at = nowSecs()) {
  const wanted = String(target || '').trim().toLowerCase();
  return listActive({ at }).filter((item) => CATEGORIES[item.category].target === wanted);
}

function create(input = {}) {
  const rows = readAll();
  const slot = slugify(input.slot || input.name, `asset-${Date.now()}`);
  if (rows.some((item) => item.slot === slot)) {
    throw new Error(`Já existe um asset com o identificador "${slot}"`);
  }
  const asset = normalizeAsset({ ...input, id: nextId(rows), slot });
  rows.push(asset);
  writeAll(rows);
  return asset;
}

function update(id, input = {}) {
  const rows = readAll();
  const index = rows.findIndex((item) => item.id === Number(id));
  if (index < 0) return null;
  // id e slot são preservados: trocar imagem nunca muda o vínculo com o jogo.
  rows[index] = normalizeAsset(
    { ...input, id: rows[index].id, slot: rows[index].slot },
    rows[index]
  );
  writeAll(rows);
  return rows[index];
}

/** Volta a imagem ao padrão de fábrica, incrementando `rev` para furar o cache. */
function restoreDefault(id, updatedBy = 'sistema') {
  const asset = get(id);
  if (!asset) return null;
  return update(id, { image_url: asset.default_image_url, updated_by: updatedBy });
}

/** Define a imagem atual como o novo padrão de fábrica. */
function setAsDefault(id, updatedBy = 'sistema') {
  const asset = get(id);
  if (!asset) return null;
  return update(id, { default_image_url: asset.image_url, updated_by: updatedBy });
}

function remove(id) {
  const rows = readAll();
  const index = rows.findIndex((item) => item.id === Number(id));
  if (index < 0) return null;
  const [removed] = rows.splice(index, 1);
  writeAll(rows);
  return removed;
}

function reorder(pairs) {
  if (!Array.isArray(pairs) || !pairs.length) return list();
  const rows = readAll();
  const map = new Map(pairs
    .map((pair) => [Number(pair.id), Number(pair.sort_order)])
    .filter(([id, order]) => Number.isFinite(id) && Number.isFinite(order)));
  for (const item of rows) {
    if (map.has(item.id)) {
      item.sort_order = map.get(item.id);
      item.updated_at = nowIso();
    }
  }
  return writeAll(rows);
}

// --- Entrega ao cliente do jogo -------------------------------------------

/**
 * Resolve a URL final entregue ao cliente, com cache-busting.
 *
 * `?v=<rev>` é o que garante que o jogador veja a imagem nova sem que
 * ninguém precise limpar cache ou apagar arquivos no servidor.
 */
function publicUrl(asset, baseUrl = '', { bust = true } = {}) {
  const value = asset && asset.image_url ? String(asset.image_url) : '';
  if (!value) return '';

  let resolved;
  if (/^https?:\/\//i.test(value)) {
    resolved = value;
  } else if (value.startsWith('/')) {
    const base = String(baseUrl || '').replace(/\/$/, '');
    resolved = base ? `${base}${value}` : value;
  } else {
    // Asset relativo do próprio APK: entregue sem prefixo e sem cache-busting,
    // porque o arquivo vive dentro do cliente.
    return value;
  }

  if (!bust) return resolved;
  const separator = resolved.includes('?') ? '&' : '?';
  return `${resolved}${separator}v=${asset.rev || 1}`;
}

function resolveActionUrl(asset, baseUrl = '') {
  const value = asset && asset.action_url ? String(asset.action_url) : '';
  if (!value) return '';
  if (/^https?:\/\//i.test(value)) return value;
  if (!value.startsWith('/')) return value;
  const base = String(baseUrl || '').replace(/\/$/, '');
  return base ? `${base}${value}` : value;
}

/** Formato de anúncio consumido pela tela de novidades. */
function toAnnouncement(asset, baseUrl = '') {
  const image = publicUrl(asset, baseUrl);
  const action = resolveActionUrl(asset, baseUrl);
  return {
    language: asset.language,
    order_in_this_language: asset.sort_order,
    title: asset.name,
    image_url: image,
    fb_page_id: '',
    image_url_for_lobby: image,
    link_url: action,
    desc: asset.description,
    start_time: asset.start_time,
    end_time: asset.end_time,
    region: asset.region,
    id: asset.id,
    use_embedded_browser: asset.embedded_browser,
    platform: 0,
    country_code: asset.region,
    gos_pos: 1,
    sub_go_pos: action,
    announcement_type: 0,
    table_title: asset.name
  };
}

/** Formato de banner da splash screen. */
function toSplashBanner(asset, baseUrl = '') {
  const image = publicUrl(asset, baseUrl);
  const action = resolveActionUrl(asset, baseUrl);
  return {
    region: asset.region,
    language: asset.language,
    id: asset.id,
    name: asset.name,
    sort_id: asset.sort_order,
    start_time: asset.start_time,
    end_time: asset.end_time,
    image_url: image,
    gos_pos: 1,
    gos_url: action,
    use_embedded_browser: asset.embedded_browser,
    sub_go_pos: action,
    video_url: '',
    bg_img_url: image,
    type: 0,
    platform: 0,
    weight: 1,
    country_code: asset.region,
    using_version: 0,
    active_phone_quality: 0,
    id_last_num: String(asset.id).slice(-1)
  };
}

/** Formato de advert usado por posters e outdoors. */
function toAdvert(asset, baseUrl = '') {
  return {
    id: asset.id,
    type: 0,
    sort_id: asset.sort_order,
    language: asset.language,
    advertisment_url: publicUrl(asset, baseUrl),
    ad_start_time: asset.start_time,
    ad_end_time: asset.end_time,
    go_pos: 1,
    sub_type: 0,
    sub_go_pos: resolveActionUrl(asset, baseUrl),
    external_for_official_website: !asset.embedded_browser,
    go_to_switch: true,
    small_start_time: asset.start_time
  };
}

/**
 * Payload de outdoors do mapa. O `slot` acompanha cada item para que o
 * cliente/mapa aplique a imagem no outdoor correto — é o vínculo pedido
 * ("Outdoor ID 01 -> outdoor correspondente no mapa").
 */
function toBillboard(asset, baseUrl = '') {
  return {
    id: asset.id,
    slot: asset.slot,
    name: asset.name,
    image_url: publicUrl(asset, baseUrl),
    link_url: resolveActionUrl(asset, baseUrl),
    sort_id: asset.sort_order,
    start_time: asset.start_time,
    end_time: asset.end_time,
    region: asset.region,
    language: asset.language,
    rev: asset.rev
  };
}

/** Assinatura do conjunto de assets: muda sempre que qualquer imagem muda. */
function fingerprint() {
  const rows = readAll();
  const payload = rows.map((item) => `${item.id}:${item.rev}:${item.active ? 1 : 0}`).join('|');
  return crypto.createHash('sha1').update(payload).digest('hex').slice(0, 16);
}

module.exports = {
  STORE_PATH,
  CATEGORIES,
  CATEGORY_KEYS,
  DEFAULT_IMAGE,
  list,
  listActive,
  listByTarget,
  get,
  getBySlot,
  create,
  update,
  remove,
  reorder,
  restoreDefault,
  setAsDefault,
  publicUrl,
  resolveActionUrl,
  toAnnouncement,
  toSplashBanner,
  toAdvert,
  toBillboard,
  fingerprint,
  normalizeCategory,
  slugify,
  nowSecs
};
