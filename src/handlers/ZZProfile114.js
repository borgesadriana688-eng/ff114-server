'use strict';
const stats=require('../services/profileStats114');
const seasons=require('../services/rankSeasons');
const {buildSelectedItems}=require('./_shared');
const type=n=>n?'wing114.proto_'+n:null;
const route=(endpoint,req,res,handler)=>({endpoint,reqType:type(req),resType:type(res),handler});
const own=c=>Number(c.account?.uid || c.account?.account_id);
// uint64 defaults are decoded as the truthy string "0" by the router.
const uid=(r,c)=>Number(r.account_id)||own(c);
module.exports={endpoints:[
  route('GetPlayerStats','CSGetPlayerStatsReq','CSGetPlayerStatsRes',(r,c)=>stats.current().overview(uid(r,c),r.match_mode)),
  route('GetPlayerTCStats','CSGetPlayerTCStatsReq','CSGetPlayerTCStatsRes',(r,c)=>stats.current().cs(uid(r,c),r.match_mode,r.season_id)),
  route('GetMatchStatsHistory','AccountIDReq','CSGetMatchStatsListRes',(r,c)=>({match_stats_list:stats.current().history(uid(r,c))})),
  route('GetPlayerRankingSeasonStats','CSPlayerRankingSeasonStatsReq','CSPlayerRankingSeasonStatsRes',(r,c)=>stats.current().seasonStats(own(c),Number(r.season_id)||seasons.BR_SEASON)),
  route('GetPlayerCSRankingSeasonStats','CSPlayerCSRankingSeasonStatsReq','CSPlayerCSRankingSeasonStatsRes',(r,c)=>{
    const season=Number(r.season_id)||seasons.CS_SEASON;
    return {season_id:season,ranking_stats:stats.current().cs(uid(r,c),6,season).cs_stats};
  }),
  route('GetAccountWeaponPowerTitleRecord','CSGetAccountWeaponPowerTitleRecordReq','CSGetAccountWeaponPowerTitleRecordRes',async(r,c)=>{
    const a=await require('../db/repo').getRepo().getById(uid(r,c));
    return {records:{records:a?.weapon_power_title_records || []},weapon_exp_info_list:a?.weapon_exp_info_list || [],
      items:{...(a?.selected_items || {}),...buildSelectedItems(a || {})},weapon_award_info_list:a?.weapon_award_info_list || []};
  })
]};
