'use strict';
const { catalog } = require('./commerce114');
const banners = ['dinos','special','criminal','gold','diamond'];
function base() {
  const origin = process.env.WING114_ASSET_URL || require('../../config/default').protocol.serverUrl;
  if (!origin) return '';
  return origin.replace(/\/$/, '') + '/wing114/';
}
function background() { return base() ? base() + 'hangar-v42.png' : ''; }
function adverts(existing = []) {
  if (!base()) return existing;
  const own = [];
  for (const [idx, c] of catalog.chests.entries()) {
    const common = { sort_id: idx + 1, language: 'pt-br', ad_start_time: 1767225600, ad_end_time: 1924991999 };
    const poster = base() + (c.art_file || banners[idx] + '-v42.png');
    // APK @52FE79C/@52FEF14/@52FE5DC reads AdvertDesc +0x28:
    // sub_type (protobuf tag 9), not go_pos (+0x24/tag 8).
    // type=3: <=99 is a poster, floor((sub_type-1)/100) is a tab.
    // type=57: sub_type identifies the chest's background.
    own.push({ ...common, id: 1144200 + idx*3, type: 3, sub_type: c.id, advertisment_url: poster });
    own.push({ ...common, id: 1144201 + idx*3, type: 3, sub_type: c.id*100 + 1, advertisment_url: poster });
    own.push({ ...common, id: 1144202 + idx*3, type: 57, sub_type: c.id, advertisment_url: c.art_file ? poster : background() });
  }
  const used = new Set(own.map(a => `${a.type}:${a.sub_type}`));
  const ids = new Set(own.map(a => a.id));
  return [...existing.filter(a => !ids.has(a.id) && !used.has(`${a.type}:${a.sub_type}`)), ...own];
}
function season(payload) {
  const s = payload.season_info;
  return { ...payload, season_info: { ...s,
    season_bg_url: background(), season_reward_bg_url: background(),
    season_award_preview_rank: [s.season_award_rank,s.season_peak_award_rank] } };
}
module.exports = { background, adverts, season };
