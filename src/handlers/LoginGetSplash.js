/**
 * LoginGetSplash  (CSAnnouncementReq -> LoginSplashRes)  [public handshake]
 *
 * Ported from ported_6.js (handleLoginGetSplash). reference: login_get_splash @
 * htpp.py:2531 -> build_login_splash_protobuf @ htpp.py:2423. Returns a single
 * announcement, a single splash banner and a few activity-info entries.
 */

'use strict';

const { nowSecs } = require('./_shared');

function handleLoginGetSplash(reqObj, ctx) {
  const t = nowSecs();
  ctx.logger.info('[ported_6] LoginGetSplash');

  return {
    accouncement_res: {
      announcements: [
        {
          language: 'en',
          order_in_this_language: 1,
          title: '',
          image_url: '',
          fb_page_id: '',
          image_url_for_lobby: '',
          link_url: '',
          desc: '',
          start_time: t - 86400 * 30,
          end_time: t + 86400 * 30,
          region: 'ME',
          id: 1,
          use_embedded_browser: true
        },
        {
          language: 'en',
          order_in_this_language: 2,
          title: '',
          image_url: '',
          fb_page_id: '',
          image_url_for_lobby: '',
          link_url: '',
          desc: '',
          start_time: t - 86400 * 30,
          end_time: t + 86400 * 30,
          region: 'ME',
          id: 2,
          use_embedded_browser: true
        },
        {
          language: 'en',
          order_in_this_language: 3,
          title: '',
          image_url: '',
          fb_page_id: '',
          image_url_for_lobby: '',
          link_url: '',
          desc: '',
          start_time: t - 86400 * 30,
          end_time: t + 86400 * 30,
          region: 'ME',
          id: 3,
          use_embedded_browser: true
        },
        {
          language: 'en',
          order_in_this_language: 4,
          title: '',
          image_url: '',
          fb_page_id: '',
          image_url_for_lobby: '',
          link_url: '',
          desc: '',
          start_time: t - 86400 * 30,
          end_time: t + 86400 * 30,
          region: 'ME',
          id: 4,
          use_embedded_browser: true
        }
      ]
    },
    splash_res: {
      splashBanners: [
        {
          region: 'ME',
          language: 'en',
          id: 1,
          name: 'Banner Principal',
          sort_id: 1,
          start_time: t - 86400 * 30,
          end_time: t + 86400 * 30,
          image_url: '',
          gos_pos: 1,
          gos_url: '',
          use_embedded_browser: true,
          sub_go_pos: '',
          video_url: '',
          bg_img_url: '',
          type: 0,
          platform: 0,
          weight: 1,
          country_code: 'ME',
          using_version: 0,
          active_phone_quality: 0,
          id_last_num: ''
        }
      ]
    },
    activity_info_res: {
      activitys: [
        { id: 1, data: 100, state: 1 },
        { id: 2, data: 200, state: 2 },
        { id: 3, data: 300, state: 3 },
        { id: 4, data: 400, state: 4 }
      ]
    }
  };
}

module.exports = {
  endpoint: 'LoginGetSplash',
  reqType: 'CSAnnouncementReq',
  resType: 'LoginSplashRes',
  handler: handleLoginGetSplash
};


