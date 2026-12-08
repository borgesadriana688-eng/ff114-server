'use strict';
const boards = require('../services/rankLeaderboard');
const br = require('./GetPlayerRankingInfo').handler;
const cs = require('./_rankPayload').buildCSRankingPayload;
const rank = require('../db/rank');
const type = n => n ? 'wing114.proto_' + n : null;
const route = (endpoint, req, res, handler) => ({ endpoint, reqType: type(req), resType: type(res), handler });
const uid = ctx => Number(ctx.account?.uid || ctx.account?.account_id);
function brInfo(r, ctx) { return { ...br(r, ctx), peak_rank_pos: boards.current().peakPosition(uid(ctx)) }; }
function csInfo(r, ctx) { return { ...cs(ctx.account), peak_rank_pos: boards.current('cs').peakPosition(uid(ctx)) }; }
function board(r, ctx) {
  if ([28,29,30].includes(Number(r.main_type))) return boards.primeBoard(r,uid(ctx));
  if (![1, 13].includes(Number(r.main_type))) return { items: [], leaderboard_size: 0 };
  return boards.current(Number(r.main_type) === 13 ? 'cs' : 'br').board(r, uid(ctx));
}
function positions(kind, ctx) {
  return { items: boards.current(kind).peakItems() };
}
module.exports = { endpoints: [
  route('Leaderboard', 'CSLeaderboardReq', 'AccountLeaderboardRes', board),
  route('MajorGetGlobalLeaderboard', 'CSLeaderboardReq', 'AccountLeaderboardRes', board),
  route('GetPlayerRankingInfo', 'CSPlayerRankingInfoReq', 'CSPlayerRankingInfoRes', brInfo),
  route('GetBRRankingInfo', null, 'CSGetBRRankingInfoRes', (r, ctx) => ({ rank_info: brInfo(r, ctx), ranking_peak_threshold: rank.clientRP(rank.TIER_MIN[rank.TIER.CHALLENGER_1]) })),
  route('GetPlayerCSRankingInfo', null, 'CSPlayerCSRankingInfoRes', csInfo),
  route('GetPlayerRecentMaxRank', null, 'CSGetPlayerRecentMaxRankRes', (r, ctx) => ({ recent_max_rank: require('../services/rankPresentation114').clientPeak(ctx.account) })),
  route('GetRankingMatchGrandmasterPositions', null, 'CSGetLeaderboardPositionsRes', (r, ctx) => positions('br', ctx)),
  route('GetCSRankingMatchGrandmasterPositions', null, 'CSGetLeaderboardPositionsRes', (r, ctx) => positions('cs', ctx)),
  // This private server does not award regional/weapon titles or ranking tasks.
  // Return their native empty collections, not fabricated points or HTTP 404.
  route('GetRankingTaskList', null, 'CSGetRankingTaskListRes', () => ({ tasks: [] })),
  route('GetCSRankingTaskList', null, 'CSGetCSRankingTaskListRes', () => ({ tasks: [] })),
  route('GetAreaLeaderboardDesc', null, 'CSGetAreaLeaderboardDescRes', () => ({ region_area_desc: {}, weapon_power_leaderboard_desc: {}, area_leaderboard_desc: {}, cs_peak_leaderboard_desc: {} })),
  route('GetWeaponPowerLeaderboardDesc', null, 'CSWeaponPowerLeaderboardDescRes', () => ({ awards: [], titles: [], switches: [], region_descs: [] })),
  route('GetClanAreaLeaderboardDesc', null, 'CSClanAreaLeaderboardDescRes', () => ({ awards: [], titles: [], region_desc: [] })),
  route('GetRankingAreaLeaderboardInfo', null, 'CSGetRankingAreaLeaderboardInfoRes', () => ({ area_id: 0, area_leaderboard_info: { titles: [], leaderboards: [] } })),
  route('GetCSPeakLeaderboardInfo', null, 'CSGetCSPeakLeaderboardInfoRes', () => ({ area_id: 0, area_leaderboard_info: {}, region_titles: [] })),
  route('GetAreaLeaderboardInfo', null, 'CSGetAreaLeaderboardInfoRes', () => ({ area_id: 0, weapon_power_leaderboard_info: {}, clan_area_leaderboard_info: {}, area_leaderboard_info: {}, cs_peak_leaderboard_info: {} })),
  route('GetAccountWeaponPower', null, 'CSGetAccountWeaponPowerInfoRes', () => ({ br_weapon_power_list: [], cs_weapon_power_list: [] })),
  route('GetPlayerHippoRankingInfo', null, 'CSPlayerHippoRankingInfoRes', (r, ctx) => ({ account_id: uid(ctx), show_rank: false, rank: 0, games_played: 0 }))
] };
