'use strict';

// Sem banner padrao. Para usar um banner proprio, defina KALLIX_LOBBY_BANNER_URL.
const IMAGE_URLS = [process.env.KALLIX_LOBBY_BANNER_URL].filter(Boolean);

const BASE = IMAGE_URLS[0] || '';
const IMAGE_URL = BASE;
const BASE_ID = 20190712;
const LEGACY_ID = 990001;
const START = 1700000000;
const END = 2100000000;
const LOBBY_AD_TYPE = 110;

function language(req) {
  let raw = String(req && req.language || process.env.DEFAULT_LANGUAGE || 'es').trim().toLowerCase();
  raw = raw.replace(/_/g, '-');
  if (!/^[a-z]{2,12}(?:-[a-z0-9]{2,12})?$/.test(raw)) return 'es';
  return raw;
}

function region(req) {
  const raw = String(req && (req.country_code || req.region) || process.env.DEFAULT_REGION || 'BR').trim().toUpperCase();
  return /^[A-Z]{2,3}$/.test(raw) ? raw : 'BR';
}

function isKallix(row) {
  if (!row || typeof row !== 'object') return false;
  const rowId = Number(row.id || row.activity_id);
  
  if (rowId >= BASE_ID && rowId < BASE_ID + 100) return true;
  if (rowId === LEGACY_ID) return true;

  const url = String(row.advertisment_url || row.image_url_for_lobby || row.image_url || row.bg_img_url || '').split('?')[0];
  return IMAGE_URLS.some(img => img.split('?')[0] === url);
}

function removeOld(rows) {
  return (Array.isArray(rows) ? rows : []).filter(row => !isKallix(row));
}

function makeAdverts(req) {
  return IMAGE_URLS.map((url, index) => ({
    id: BASE_ID + index,
    type: LOBBY_AD_TYPE,
    sort_id: index + 1,
    language: language(req),
    advertisment_url: url,
    ad_start_time: START,
    ad_end_time: END,
    go_pos: 3,
    sub_type: 0,
    sub_go_pos: 'luck_royale',
    external_for_official_website: false,
    go_to_switch: true,
    small_start_time: START
  }));
}

function adverts(rows, req) { 
  return [...makeAdverts(req), ...removeOld(rows)]; 
}

function makeActivities(req) {
  return IMAGE_URLS.map((url, index) => ({
    group_id: LEGACY_ID,
    activity_id: BASE_ID + index,
    act_title: 'LUCK ROYALE',
    act_text: 'Kallix Luck Royale',
    image_url: url,
    image_url_for_lobby: url,
    award_context: '',
    activity_type: 0,
    sort_id: index + 1,
    is_process_show: 1,
    gos_pos: 3,
    start_time: START,
    end_time: END,
    show_time: START
  }));
}

function activities(rows, req) { 
  return [...makeActivities(req), ...removeOld(rows)]; 
}

function makeAnnouncements(req) {
  const country = region(req);
  return IMAGE_URLS.map((url, index) => ({
    language: language(req),
    order_in_this_language: index + 1,
    title: 'LUCK ROYALE',
    image_url: url,
    image_url_for_lobby: url,
    fb_page_id: '',
    link_url: '',
    desc: '',
    region: country,
    id: BASE_ID + index,
    start_time: START,
    end_time: END,
    use_embedded_browser: false,
    platform: 0,
    country_code: country,
    gos_pos: 3,
    sub_go_pos: 'luck_royale',
    announcement_type: 0,
    table_title: 'LUCK ROYALE'
  }));
}

function announcements(rows, req) { 
  return [...makeAnnouncements(req), ...removeOld(rows)]; 
}

function makeSplashes(req) {
  const country = region(req);
  return IMAGE_URLS.map((url, index) => ({
    region: country,
    country_code: country,
    language: language(req),
    id: BASE_ID + index,
    name: 'LUCK ROYALE',
    sort_id: index + 1,
    start_time: START,
    end_time: END,
    image_url: url,
    bg_img_url: url,
    gos_pos: 3,
    gos_url: '',
    use_embedded_browser: false,
    sub_go_pos: 'luck_royale',
    video_url: '',
    type: 0,
    platform: 0,
    weight: 100,
    using_version: 0,
    active_phone_quality: 0,
    id_last_num: '2'
  }));
}

function splashes(rows, req) { 
  return [...makeSplashes(req), ...removeOld(rows)]; 
}

function log(ctx, endpoint, req, qty) {
  if (ctx && ctx.logger && typeof ctx.logger.info === 'function') {
    ctx.logger.info('[KALLIX-LOBBY] ' + endpoint + ' language=' + language(req) +
      ' type=' + LOBBY_AD_TYPE + ' id=' + BASE_ID + ' ads=' + qty);
  }
}

module.exports = { 
  BASE, IMAGE_URL, IMAGE_URLS, ID: BASE_ID, START, END, LOBBY_AD_TYPE,
  language, region, isKallix, adverts, activities, announcements, splashes, log 
};
