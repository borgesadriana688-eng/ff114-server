/**
 * GetAllSwitchs  (-> CSGetAllSwitchsRes)
 *
 * Provides region and feature switches:
 * Enables Download Center, Expansion Pack auto-download and resume,
 * Lobby layout, Workshop, In-Game Chat, Fitting Room, Loadout, and probabilities.
 */

'use strict';

const ALL_SWITCHES = [
  { id: 1, is_open: true, content: 'lottery_pr' },
  { id: 2, is_open: true, content: 'treasure_box_pr' },
  { id: 3, is_open: true, content: 'special_store_icon' },
  { id: 7, is_open: true, content: 'ad_rewarded_video_entrance' },
  { id: 26, is_open: true, content: 'world_chat' },
  { id: 38, is_open: true, content: 'optionaldownload_autoresume' },
  { id: 51, is_open: true, content: 'optionaldownload_auto_download' },
  { id: 55, is_open: true, content: 'chat_report' },
  { id: 56, is_open: true, content: 'workshop' },
  { id: 70, is_open: true, content: 'world_chat_rejoin' },
  { id: 81, is_open: true, content: 'ingame_chat' },
  { id: 82, is_open: true, content: 'fitting_room' },
  { id: 86, is_open: true, content: 'fresh_entrance' },
  { id: 113, is_open: true, content: 'booyahpass_open' },
  { id: 114, is_open: true, content: 'map_access' },
  { id: 120, is_open: true, content: 'room_quick_join_count' },
  { id: 121, is_open: true, content: 'scene_edit_item' },
  { id: 122, is_open: true, content: 'ugc_api' },
  { id: 126, is_open: true, content: 'detailed_group_presence' },
  { id: 137, is_open: true, content: 'multi_map_bonus' },
  { id: 138, is_open: true, content: 'ugc_optional_res_partial_download' },
  { id: 139, is_open: true, content: 'loadout_is_open' },
  { id: 140, is_open: true, content: 'loadout_auto_switch' },
  { id: 143, is_open: true, content: 'force_prefer_hot_map' },
  { id: 145, is_open: true, content: 'necessary_respartial_download' },
  { id: 147, is_open: true, content: 'lobby_layout' },
  { id: 150, is_open: true, content: 'ingame_pet_display_option' },
  { id: 203, is_open: true, content: 'workshop_token' },
  { id: 204, is_open: true, content: 'external_icon_open' },
  { id: 303, is_open: true, content: 'show_quick_match_btn' }
];

function handleGetAllSwitchs(reqObj, ctx) {
  return {
    switchs: ALL_SWITCHES
  };
}

module.exports = {
  endpoint: 'GetAllSwitchs',
  reqType: null,
  resType: 'CSGetAllSwitchsRes',
  handler: handleGetAllSwitchs,
  ALL_SWITCHES
};
