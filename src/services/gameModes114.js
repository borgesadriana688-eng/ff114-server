'use strict';
const { publicBaseUrl } = require('../handlers/_adminAssets');
function modeArt(mode) {
 const file = [15,43].includes(mode.game_mode) ? 'mode-combat-v63.png' : 'mode-br-v63.png';
 return `${publicBaseUrl()}/media/admin/${file}`;
}
// MapConfig resource extracted from the supplied 1.114.1 APK/OBB.
// Keep both transports on this one catalog. Do not advertise unimplemented
// match engines merely because a map exists among the client's resources.
const definitions = [
 {map_id:1,game_mode:1,match_mode:2,name:'PVP_Paradise',sort_id:0,player_count_limit:'1;2;4'},
 {map_id:1,game_mode:15,match_mode:6,name:'PVP_Paradise_CS',sort_id:1,player_count_limit:'4'},
 {map_id:1,game_mode:1,match_mode:1,name:'PVP_Paradise',sort_id:2,player_count_limit:'1;2;4'},
 {map_id:1,game_mode:15,match_mode:1,name:'PVP_Paradise_CS',sort_id:3,player_count_limit:'4'},
 {map_id:11,game_mode:43,match_mode:1,name:'PVP_CrossRoad_FightClub',sort_id:4,player_count_limit:'1;2'},
 // OB50 UIModelMapOpeningInfo.IsTrainingMode (0x31A3F04) requires
 // match_mode=5 AND MapConfig.mode_id=23. OnTrainingClick (0x4939A74)
 // reads TrainingMapInfoList[0]; CASUAL=1 incorrectly makes a large tile.
 {map_id:7,game_mode:23,match_mode:5,name:'PVP_AlphaIsland_Training',sort_id:5,player_count_limit:'1'}
];
function handler(req={},ctx={}) {
 const modes=definitions.map(mode=>({...mode,start_time:'00:00',end_time:'23:59',
  config_start_time:'2020-01-01 00:00:00',config_end_time:'2030-12-31 23:59:59',
  weekday:'1;2;3;4;5;6;7',version:'1.114.1',difficulty:'1',level_visual_style:0,
  is_new:false,tag:0,is_live_open:true,is_random:false,is_force_random:false,
  // Native SetMapModeUI reads visualMapUrl/match_mode_image; APK/OBB artwork.
  visual_map:modeArt(mode),match_mode_image:modeArt(mode),tips:'',tips_parameter:'',live_effects_id:0,max_only:false}));
 ctx.logger?.info('[GameOpeningInfo OB50] shared catalog modes='+modes.length+' artwork=apk-obb-v63');
 return {
  opening_info_list:{gameOpeningInfos:modes},timezone_offset_secs:-10800,
  game_mode_name_list:{game_mode_names:['pt','pt-br'].flatMap(language=>[
   {mode_id:1,language,translation:'BATTLE ROYALE'},{mode_id:15,language,translation:'CONTRA SQUAD'},
   {mode_id:23,language,translation:'TREINAMENTO'},{mode_id:43,language,translation:'GLADIADORES'}])},
  mode_level_limit_list:{mode_level_limits:[{map_id:1,game_mode:1,level:1},{map_id:1,game_mode:15,level:1},{map_id:11,game_mode:43,level:1},{map_id:7,game_mode:23,level:1}]},
  ranking_level_limit_list:{ranking_level_limits:[2,6].map(match_mode=>({match_mode,game_mode:match_mode===2?1:15,guest_level:1,normal_level:1,guest_register_need_time:0,normal_register_need_time:0}))}
 };
}
module.exports={handler};
