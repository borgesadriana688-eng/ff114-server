'use strict';

/**
 * _adminAssets — ponte entre o servidor do jogo e os dados do painel.
 *
 * Criado em 10/08/2026 para corrigir a causa raiz do problema em que as imagens
 * trocadas no painel nunca apareciam no jogo. Os handlers de assets estavam com
 * as URLs escritas no próprio código (LoginGetSplash devolvia links fixos do
 * GitHub; GetAdvert/GetAds/Billboard devolviam listas vazias), portanto nada que
 * o painel salvasse tinha efeito.
 *
 * O prefixo `_` é intencional: o auto-loader de `src/handlers/` ignora arquivos
 * que começam com underscore, então este módulo é apenas um utilitário
 * compartilhado, e não um endpoint.
 *
 * Estratégia de leitura: lemos os JSONs escritos pelo painel diretamente do
 * disco, com cache invalidado por mtime. É o mesmo padrão já usado e validado em
 * LoginGetBroadcast.js. Assim o servidor do jogo não precisa importar código do
 * painel (os dois projetos vivem em diretórios separados, com node_modules
 * próprios) e uma alteração no painel reflete no próximo request, sem reiniciar
 * processo algum.
 *
 * Tolerância a falha: se qualquer arquivo estiver ausente ou corrompido, as
 * funções devolvem lista vazia em vez de lançar. Um erro aqui não pode derrubar
 * o login do jogo.
 */

const fs = require('fs');
const path = require('path');

const ADMIN_DATA_DIR = process.env.ADMIN_DATA_DIR
  || '/home/spart001/freefire_server/project_wing_admin/data';

const ASSETS_PATH = process.env.ADMIN_ASSETS_STORE
  || path.join(ADMIN_DATA_DIR, 'game_assets.json');

const ANNOUNCEMENTS_PATH = process.env.ADMIN_ANNOUNCEMENTS_STORE
  || path.join(ADMIN_DATA_DIR, 'announcements.json');

const MAINTENANCE_PATH = process.env.ADMIN_MAINTENANCE_PATH
  || '/home/spart001/freefire_server/cs_star_fix/data/maintenance.json';

/** Alvo de cada categoria dentro do jogo (espelha assetStore.CATEGORIES). */
const CATEGORY_TARGET = Object.freeze({
  banner: 'splash',
  poster: 'advert',
  outdoor: 'billboard',
  news: 'announcement',
  event: 'announcement',
  other: 'misc'
});

const caches = new Map();

function nowSecs() {
  return Math.floor(Date.now() / 1000);
}

/** Lê um JSON com cache por mtime. Nunca lança. */
function readJson(filePath, fallback) {
  let mtime = 0;
  try {
    mtime = fs.statSync(filePath).mtimeMs;
  } catch {
    caches.delete(filePath);
    return fallback;
  }
  const cached = caches.get(filePath);
  if (cached && cached.mtime === mtime) return cached.value;
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    caches.set(filePath, { mtime, value: parsed });
    return parsed;
  } catch {
    return fallback;
  }
}

/**
 * URL pública do painel, usada para prefixar caminhos /media/*.
 * O painel serve as imagens na própria porta 9001.
 */
function publicBaseUrl() {
  if (process.env.ADMIN_PUBLIC_URL) {
    return String(process.env.ADMIN_PUBLIC_URL).replace(/\/$/, '');
  }
  const host = process.env.TCP_PUBLIC_HOST || process.env.PUBLIC_HOST || '154.64.32.119';
  const port = Number(process.env.ADMIN_PORT || 9001);
  return `http://${host}:${port}`;
}

/**
 * Resolve a URL final entregue ao cliente, aplicando cache-busting `?v=<rev>`.
 * É o que garante que o jogador receba a imagem nova sem limpar cache.
 */
function resolveImage(value, rev, baseUrl) {
  const raw = value ? String(value) : '';
  if (!raw) return '';

  let resolved;
  if (/^https?:\/\//i.test(raw)) {
    resolved = raw;
  } else if (raw.startsWith('/')) {
    resolved = `${baseUrl}${raw}`;
  } else {
    // Asset que vive dentro do APK: entregue como está.
    return raw;
  }

  const version = Number(rev) || 0;
  if (!version) return resolved;
  const separator = resolved.includes('?') ? '&' : '?';
  return `${resolved}${separator}v=${version}`;
}

function resolveLink(value, baseUrl) {
  const raw = value ? String(value) : '';
  if (!raw) return '';
  if (/^https?:\/\//i.test(raw)) return raw;
  if (raw.startsWith('/')) return `${baseUrl}${raw}`;
  return raw;
}

// --- Gerenciador de Assets -------------------------------------------------

function allAssets() {
  const rows = readJson(ASSETS_PATH, []);
  return Array.isArray(rows) ? rows : [];
}

/** Assets ativos e dentro da janela de exibição. */
function activeAssets(at = nowSecs()) {
  return allAssets().filter((item) => item
    && item.active
    && Number(item.start_time || 0) <= at
    && Number(item.end_time || 0) >= at);
}

function assetsByTarget(target, at = nowSecs()) {
  const wanted = String(target || '').toLowerCase();
  return activeAssets(at)
    .filter((item) => CATEGORY_TARGET[item.category] === wanted)
    .sort((a, b) => (Number(a.sort_order || 0) - Number(b.sort_order || 0))
      || (Number(a.id || 0) - Number(b.id || 0)));
}

// --- Novidades (announcementStore legado) ---------------------------------

/**
 * As novidades continuam no announcements.json para preservar o que o
 * administrador já cadastrou. `placement` controla onde cada uma aparece.
 */
function activeAnnouncements(at = nowSecs()) {
  const rows = readJson(ANNOUNCEMENTS_PATH, []);
  if (!Array.isArray(rows)) return [];
  return rows.filter((item) => item
    && item.active
    && Number(item.start_time || 0) <= at
    && Number(item.end_time || 0) >= at)
    .sort((a, b) => (Number(a.sort_order || 0) - Number(b.sort_order || 0))
      || (Number(a.id || 0) - Number(b.id || 0)));
}

function announcementsFor(placement, at = nowSecs()) {
  return activeAnnouncements(at).filter((item) => {
    const value = String(item.placement || 'popup').toLowerCase();
    return value === placement || value === 'both';
  });
}

// --- Conversores para os formatos do protocolo ----------------------------

function assetToAnnouncement(asset, baseUrl) {
  const image = resolveImage(asset.image_url, asset.rev, baseUrl);
  const link = resolveLink(asset.action_url, baseUrl);
  return {
    language: asset.language || 'pt-br',
    order_in_this_language: Number(asset.sort_order || 1),
    title: String(asset.name || ''),
    image_url: image,
    fb_page_id: '',
    image_url_for_lobby: image,
    link_url: link,
    desc: String(asset.description || ''),
    start_time: Number(asset.start_time || 0),
    end_time: Number(asset.end_time || 0),
    region: asset.region || 'BR',
    id: Number(asset.id || 0),
    use_embedded_browser: asset.embedded_browser !== false,
    platform: 0,
    country_code: asset.region || 'BR',
    gos_pos: 1,
    sub_go_pos: link,
    announcement_type: 0,
    table_title: String(asset.name || '')
  };
}

/** Novidade do announcements.json: não tem `rev`, usa updated_at como versão. */
function announcementToAnnouncement(item, baseUrl) {
  const rev = revFromTimestamp(item.updated_at);
  const image = resolveImage(item.image_url, rev, baseUrl);
  const link = resolveLink(item.action_url, baseUrl);
  return {
    language: item.language || 'pt-br',
    order_in_this_language: Number(item.sort_order || 1),
    title: String(item.title || ''),
    image_url: image,
    fb_page_id: '',
    image_url_for_lobby: image,
    link_url: link,
    desc: String(item.description || ''),
    start_time: Number(item.start_time || 0),
    end_time: Number(item.end_time || 0),
    region: item.region || 'BR',
    id: Number(item.id || 0),
    use_embedded_browser: item.embedded_browser !== false,
    platform: 0,
    country_code: item.region || 'BR',
    gos_pos: 1,
    sub_go_pos: link,
    announcement_type: 0,
    table_title: String(item.title || '')
  };
}

/**
 * Deriva uma versão numérica de um timestamp ISO, para que uma novidade
 * editada também fure o cache do cliente.
 */
function revFromTimestamp(value) {
  const parsed = Date.parse(value || '');
  if (!Number.isFinite(parsed)) return 0;
  return Math.floor(parsed / 1000);
}

function assetToSplashBanner(asset, baseUrl) {
  const image = resolveImage(asset.image_url, asset.rev, baseUrl);
  const link = resolveLink(asset.action_url, baseUrl);
  return {
    region: asset.region || 'BR',
    language: asset.language || 'pt-br',
    id: Number(asset.id || 0),
    name: String(asset.name || ''),
    sort_id: Number(asset.sort_order || 1),
    start_time: Number(asset.start_time || 0),
    end_time: Number(asset.end_time || 0),
    image_url: image,
    gos_pos: 1,
    gos_url: link,
    use_embedded_browser: asset.embedded_browser !== false,
    sub_go_pos: link,
    video_url: '',
    bg_img_url: image,
    type: 0,
    platform: 0,
    weight: 1,
    country_code: asset.region || 'BR',
    using_version: 0,
    active_phone_quality: 0,
    id_last_num: String(asset.id || 0).slice(-1)
  };
}

function announcementToSplashBanner(item, baseUrl) {
  const rev = revFromTimestamp(item.updated_at);
  const image = resolveImage(item.image_url, rev, baseUrl);
  const link = resolveLink(item.action_url, baseUrl);
  return {
    region: item.region || 'BR',
    language: item.language || 'pt-br',
    id: Number(item.id || 0),
    name: String(item.title || ''),
    sort_id: Number(item.sort_order || 1),
    start_time: Number(item.start_time || 0),
    end_time: Number(item.end_time || 0),
    image_url: image,
    gos_pos: 1,
    gos_url: link,
    use_embedded_browser: item.embedded_browser !== false,
    sub_go_pos: link,
    video_url: '',
    bg_img_url: image,
    type: 0,
    platform: 0,
    weight: 1,
    country_code: item.region || 'BR',
    using_version: 0,
    active_phone_quality: 0,
    id_last_num: String(item.id || 0).slice(-1)
  };
}

function assetToAdvert(asset, baseUrl) {
  return {
    id: Number(asset.id || 0),
    type: 0,
    sort_id: Number(asset.sort_order || 1),
    language: asset.language || 'pt-br',
    advertisment_url: resolveImage(asset.image_url, asset.rev, baseUrl),
    ad_start_time: Number(asset.start_time || 0),
    ad_end_time: Number(asset.end_time || 0),
    go_pos: 1,
    sub_type: 0,
    sub_go_pos: resolveLink(asset.action_url, baseUrl),
    external_for_official_website: asset.embedded_browser === false,
    go_to_switch: true,
    small_start_time: Number(asset.start_time || 0)
  };
}

function announcementToAdvert(item, baseUrl) {
  const rev = revFromTimestamp(item.updated_at);
  return {
    id: Number(item.id || 0),
    type: 0,
    sort_id: Number(item.sort_order || 1),
    language: item.language || 'pt-br',
    advertisment_url: resolveImage(item.image_url, rev, baseUrl),
    ad_start_time: Number(item.start_time || 0),
    ad_end_time: Number(item.end_time || 0),
    go_pos: 1,
    sub_type: 0,
    sub_go_pos: resolveLink(item.action_url, baseUrl),
    external_for_official_website: item.embedded_browser === false,
    go_to_switch: true,
    small_start_time: Number(item.start_time || 0)
  };
}

// KALLIX_FIX_TIMEOUT_BANNER_SIN_CDN_V3: imagen KALLIX disponible en las superficies del lobby.
// No elimina ni reemplaza assets existentes del panel.
const KALLIX_POSTER_URL = "";
const KALLIX_POSTER_ID = 990001;
const KALLIX_POSTER_START = 1700000000;
const KALLIX_POSTER_END = 2100000000;
function kallixRegion() { return process.env.DEFAULT_REGION || 'BR'; }
function withKallixPoster(items, field, make) {
  if (!KALLIX_POSTER_URL) return items;
  if (items.some(x => String((x && x[field]) || '').split('?')[0] === KALLIX_POSTER_URL)) return items;
  return [make(), ...items];
}
function makeKallixAnnouncement() {
  const region = kallixRegion();
  return { language: 'default', order_in_this_language: 1, title: '',
    image_url: KALLIX_POSTER_URL, fb_page_id: '', image_url_for_lobby: KALLIX_POSTER_URL,
    link_url: '', desc: '', start_time: KALLIX_POSTER_START, end_time: KALLIX_POSTER_END,
    region, id: KALLIX_POSTER_ID, use_embedded_browser: false, platform: 0,
    country_code: region, gos_pos: 1, sub_go_pos: '', announcement_type: 0, table_title: '' };
}
function makeKallixSplash() {
  const region = kallixRegion();
  return { region, language: 'default', id: KALLIX_POSTER_ID, name: '',
    sort_id: 1, start_time: KALLIX_POSTER_START, end_time: KALLIX_POSTER_END,
    image_url: KALLIX_POSTER_URL, gos_pos: 1, gos_url: '', use_embedded_browser: false,
    sub_go_pos: '', video_url: '', bg_img_url: KALLIX_POSTER_URL, type: 0,
    platform: 0, weight: 1, country_code: region, using_version: 0,
    active_phone_quality: 0, id_last_num: '1' };
}
function makeKallixAdvert() {
  return { id: KALLIX_POSTER_ID, type: 0, sort_id: 1, language: 'default',
    advertisment_url: KALLIX_POSTER_URL, ad_start_time: KALLIX_POSTER_START,
    ad_end_time: KALLIX_POSTER_END, go_pos: 1, sub_type: 0, sub_go_pos: '',
    external_for_official_website: false, go_to_switch: true, small_start_time: KALLIX_POSTER_START };
}

// --- Composições usadas pelos handlers ------------------------------------

/**
 * Novidades exibidas no popup do lobby: assets das categorias news/event
 * somados às novidades legadas marcadas como popup.
 */
function buildAnnouncements(baseUrl = publicBaseUrl()) {
  const fromAssets = assetsByTarget('announcement').map((asset) => assetToAnnouncement(asset, baseUrl));
  const fromLegacy = announcementsFor('popup').map((item) => announcementToAnnouncement(item, baseUrl));
  return withKallixPoster([...fromAssets, ...fromLegacy], 'image_url', makeKallixAnnouncement);
}

/** Banners da splash: categoria banner + novidades legadas de popup. */
function buildSplashBanners(baseUrl = publicBaseUrl()) {
  const fromAssets = assetsByTarget('splash').map((asset) => assetToSplashBanner(asset, baseUrl));
  const fromLegacy = announcementsFor('popup').map((item) => announcementToSplashBanner(item, baseUrl));
  return withKallixPoster([...fromAssets, ...fromLegacy], 'image_url', makeKallixSplash);
}

/**
 * Adverts: posters (categoria poster) + outdoors (categoria outdoor) +
 * novidades legadas marcadas como billboard. O cliente 1.70 usa a mesma
 * mensagem CSGetAdvertRes para os dois casos.
 */
function buildAdverts(baseUrl = publicBaseUrl()) {
  const posters = assetsByTarget('advert').map((asset) => assetToAdvert(asset, baseUrl));
  const outdoors = assetsByTarget('billboard').map((asset) => assetToAdvert(asset, baseUrl));
  const legacy = announcementsFor('billboard').map((item) => announcementToAdvert(item, baseUrl));
  return withKallixPoster([...posters, ...outdoors, ...legacy], 'advertisment_url', makeKallixAdvert);
}

/**
 * Outdoors no formato AdvertDesc (proto.proto:622).
 *
 * O protobuf não tem campo livre para identificador textual, então o vínculo
 * com o outdoor físico do mapa é feito por `id` + `sort_id` — ambos estáveis
 * no assetStore, preservados quando a imagem é substituída.
 */
function buildBillboards(baseUrl = publicBaseUrl()) {
  // Slots outdoor explícitos têm prioridade. Novidades legadas marcadas como
  // `billboard`/`both` também entram neste endpoint: é o caminho 0x0f usado
  // pelo cliente para atualizar os outdoors, enquanto GetAdvert atende uma
  // superfície de anúncios diferente em algumas versões.
  const fromAssets = assetsByTarget('billboard').map((asset) => ({
    id: Number(asset.id || 0),
    type: 0,
    sort_id: Number(asset.sort_order || 1),
    language: asset.language || 'pt-br',
    advertisment_url: resolveImage(asset.image_url, asset.rev, baseUrl),
    ad_start_time: Number(asset.start_time || 0),
    ad_end_time: Number(asset.end_time || 0),
    go_pos: 1,
    sub_type: 0,
    sub_go_pos: resolveLink(asset.action_url, baseUrl),
    external_for_official_website: asset.embedded_browser === false,
    go_to_switch: true,
    small_start_time: Number(asset.start_time || 0)
  }));
  const explicitIds = new Set(fromAssets.map((item) => item.id));
  const fromLegacy = announcementsFor('billboard')
    .map((item) => announcementToAdvert(item, baseUrl))
    .filter((item) => !explicitIds.has(item.id));
  return [...fromAssets, ...fromLegacy].sort(
    (a, b) => (Number(a.sort_id || 0) - Number(b.sort_id || 0))
      || (Number(a.id || 0) - Number(b.id || 0))
  );
}

// --- Manutenção ------------------------------------------------------------

function maintenance() {
  const config = readJson(MAINTENANCE_PATH, null);
  if (!config || typeof config !== 'object') {
    return { enabled: false, title: '', message: '', image_url: '', eta: '' };
  }
  return {
    enabled: config.enabled === true,
    title: String(config.title || ''),
    message: String(config.message || ''),
    image_url: config.image_url ? resolveLink(config.image_url, publicBaseUrl()) : '',
    eta: String(config.eta || ''),
    allow_admins: config.allow_admins !== false
  };
}

module.exports = {
  ASSETS_PATH,
  ANNOUNCEMENTS_PATH,
  MAINTENANCE_PATH,
  CATEGORY_TARGET,
  publicBaseUrl,
  resolveImage,
  resolveLink,
  allAssets,
  activeAssets,
  assetsByTarget,
  activeAnnouncements,
  announcementsFor,
  buildAnnouncements,
  buildSplashBanners,
  buildAdverts,
  buildBillboards,
  maintenance,
  nowSecs
};


// KALLIX_BANNER_SOLO_LOBBY_V2_20261102
// Overlay de banner, sin cambiar login, partidas, .env, CDN ni puertos.
;(() => {
  const URL = '';
  // Version en URL para evitar una imagen vieja almacenada por el cliente.
  const IMG = URL + '?v=20261102b';
  const ID = 20190712;
  const OLD_ID = 990001;
  const START = 1700000000;
  const END = 2100000000;
  const region = () => String(process.env.DEFAULT_REGION || 'BR').toUpperCase();
  const isKallix = (value) => String(value || '').split('?')[0] === URL;
  const onlyOther = (items, key, isAdvert) => (Array.isArray(items) ? items : []).filter((item) => {
    if (!item || typeof item !== 'object') return true;
    // Reserva el slot original de tipo 25; los otros anuncios de panel permanecen.
    if (isAdvert && Number(item.id) === ID && Number(item.type) === 25) return false;
    if ((Number(item.id) === ID || Number(item.id) === OLD_ID) &&
        (isKallix(item[key]) || String(item.name || item.title || '').toUpperCase() === '')) return false;
    if (isKallix(item[key])) return false;
    return true;
  });
  function addBanner(exportName, key, make, isAdvert = false) {
    const previous = module.exports[exportName];
    if (typeof previous !== 'function') throw Error('Falta ' + exportName);
    module.exports[exportName] = function (...args) {
      const list = onlyOther(previous.apply(this, args), key, isAdvert);
      return [make(), ...list];
    };
  }
  addBanner('buildAnnouncements', 'image_url_for_lobby', () => ({
    language: 'default', order_in_this_language: 1, title: '',
    image_url: IMG, image_url_for_lobby: IMG, fb_page_id: '', link_url: '', desc: '',
    start_time: START, end_time: END, region: region(), country_code: region(),
    id: ID, use_embedded_browser: false, platform: 0, gos_pos: 1, sub_go_pos: '',
    announcement_type: 0, table_title: ''
  }));
  addBanner('buildSplashBanners', 'image_url', () => ({
    region: region(), country_code: region(), language: 'default',
    id: ID, name: '', sort_id: 1,
    start_time: START, end_time: END, image_url: IMG, bg_img_url: IMG,
    gos_pos: 1, gos_url: '', use_embedded_browser: false, sub_go_pos: '',
    video_url: '', type: 0, platform: 0, weight: 100,
    using_version: 0, active_phone_quality: 0, id_last_num: '2'
  }));
  addBanner('buildAdverts', 'advertisment_url', () => ({
    id: ID, type: 25, sort_id: 2, language: 'default', advertisment_url: IMG,
    ad_start_time: START, ad_end_time: END, go_pos: 1, sub_type: 0,
    sub_go_pos: '', external_for_official_website: false,
    go_to_switch: true, small_start_time: START
  }), true);
})();
