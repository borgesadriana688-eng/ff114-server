'use strict';

const IMAGE_URL = '';
const ID = 20190712;
const OLD_ID = 990001;
const START = 1700000000;
const END = 2100000000;

function getLanguage(request = {}) {
  const fromRequest = String(request && request.language || '').trim();
  const raw = fromRequest || String(process.env.DEFAULT_LANGUAGE || 'es').trim();
  if (!raw || raw.length > 32 || !/^[A-Za-z]{2,12}(?:[-_][A-Za-z0-9]{2,12})?$/.test(raw)) {
    return 'es';
  }
  return raw.replace('_', '-').toLowerCase();
}

function getRegion(request = {}) {
  const raw = String(request.country_code || request.region || process.env.DEFAULT_REGION || 'BR').toUpperCase();
  return /^[A-Z]{2,3}$/.test(raw) ? raw : 'BR';
}

function isKallix(item) {
  if (!item || typeof item !== 'object') return false;
  const url = String(item.image_url || item.image_url_for_lobby || item.advertisment_url || '').split('?')[0];
  return url === IMAGE_URL.split('?')[0] || [ID, OLD_ID].includes(Number(item.id));
}

function keepOther(items) {
  return (Array.isArray(items) ? items : []).filter(item => !isKallix(item));
}

function announcement(request) {
  const region = getRegion(request);
  return {
    language: getLanguage(request), order_in_this_language: 1, title: 'KALLIX',
    image_url: IMAGE_URL, image_url_for_lobby: IMAGE_URL,
    fb_page_id: '', link_url: '', desc: '',
    start_time: START, end_time: END, region, country_code: region,
    id: ID, use_embedded_browser: false, platform: 0
  };
}

function splash(request) {
  const region = getRegion(request);
  return {
    region, country_code: region, language: getLanguage(request), id: ID,
    name: 'KALLIX', sort_id: 1, start_time: START, end_time: END,
    image_url: IMAGE_URL, bg_img_url: IMAGE_URL,
    gos_pos: 1, gos_url: '', sub_go_pos: '', use_embedded_browser: false,
    video_url: '', type: 0, platform: 0, weight: 100,
    using_version: 0, active_phone_quality: 0, id_last_num: '2'
  };
}

function advert(request) {
  return {
    id: ID, type: 11, sort_id: 1, language: getLanguage(request),
    advertisment_url: IMAGE_URL, ad_start_time: START, ad_end_time: END,
    go_pos: 1, sub_type: 0, sub_go_pos: '',
    external_for_official_website: false, go_to_switch: false,
    small_start_time: START
  };
}

function splashPayload(announcements, splashBanners, request) {
  if (!IMAGE_URL) return { announcements: keepOther(announcements), splashBanners: keepOther(splashBanners) };
  return {
    announcements: [announcement(request), ...keepOther(announcements)],
    splashBanners: [splash(request), ...keepOther(splashBanners)]
  };
}

function advertsPayload(adverts, request) {
  if (!IMAGE_URL) return keepOther(adverts);
  return [advert(request), ...keepOther(adverts)];
}

module.exports = { BASE_URL: IMAGE_URL, IMAGE_URL, ID, getLanguage, getRegion,
  announcement, splash, advert, splashPayload, advertsPayload };
