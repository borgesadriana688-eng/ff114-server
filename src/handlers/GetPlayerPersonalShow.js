/**
 * GetPlayerPersonalShow (AccountIDReq -> AccountPersonalShowInfo)
 *
 * MantÃ©m o histÃ³rico pÃºblico de Elite Pass compatÃ­vel com o CS-Starfix:
 * vinte temporadas histÃ³ricas, cada uma com event_id e badge prÃ³prios.
 * O estado do passe atual continua sendo entregue por Login/GetEPInfo.
 */

'use strict';

const { getRepo } = require('../db/repo');
const { requireAccount, buildAccountInfoBasic, accountToBasic, selectedProfile } = require('./_shared');
const { clanInfoFromAccount } = require('./_clan');

// A referÃªncia CS-Starfix expÃµe as temporadas 20..1 no perfil pÃºblico.
// O Set abaixo garante que nenhuma alteraÃ§Ã£o futura introduza duplicatas.
const HISTORY_EVENT_IDS = Object.freeze(Array.from({ length: 20 }, (_, index) => 20 - index));

function buildHistoricalPasses() {
  const seen = new Set();
  const history = [];
  for (const eventId of HISTORY_EVENT_IDS) {
    if (seen.has(eventId)) continue;
    seen.add(eventId);
    history.push({
      ep_event_id: eventId,
      owned_pass: true,
      ep_badge: 1001000000 + eventId,
      badge_cnt: 999
    });
  }
  return history;
}

async function handleGetPlayerPersonalShow(reqObj, ctx) {
  const account = requireAccount(ctx);
  if (!account) return {};

  const targetId = reqObj.account_id || 0;
  const acc = targetId ? (await getRepo().getById(targetId)) || account : account;

  const res = {
    basic_info: buildAccountInfoBasic(acc),
    social_info: require('./OB50ProfileEditing').socialInfo(acc),
    ranking_leaderboard_pos: require('../services/rankLeaderboard').current().position(acc.uid || acc.account_id),
    news: [],
    history_ep_info: buildHistoricalPasses()
  };
  // OB50's RequestShowBoardData reads basic_info.account_prefers.hide_my_lobby
  // without checking for null after loading the local player's profile.
  res.basic_info.account_prefers = {
    hide_my_lobby: !!(acc.account_prefers && acc.account_prefers.hide_my_lobby),
    pregame_show_choices: (acc.account_prefers && acc.account_prefers.pregame_show_choices) || [],
    br_pregame_show_choices: (acc.account_prefers && acc.account_prefers.br_pregame_show_choices) || [],
    hide_personal_info: !!(acc.account_prefers && acc.account_prefers.hide_personal_info),
    disable_friend_spectate: !!(acc.account_prefers && acc.account_prefers.disable_friend_spectate),
    hide_occupation: !!(acc.account_prefers && acc.account_prefers.hide_occupation),
  };

  const prof = selectedProfile(acc);
  if (prof) {
    res.profile_info = {
      avatar_id: prof.avatar_id || 0,
      unlocked_level: prof.unlocked_level || 1,
      skin_color: prof.skin_color || 5,
      is_selected: true,
      clothes: Array.isArray(prof.clothes) ? prof.clothes : [],
      equiped_skills: Array.isArray(prof.equiped_skills) ? prof.equiped_skills : []
    };
  }

  const clanInfo = clanInfoFromAccount(acc);
  if (clanInfo) {
    // AccountPersonalShowInfo has two separate guild fields. The client uses
    // clan_basic_info for the guild row and captain_basic_info for the leader
    // card/avatar; omitting the latter makes the UI fall back to placeholders.
    res.clan_basic_info = {
      clan_id: clanInfo.clan_id,
      clan_name: clanInfo.clan_name,
      captain_id: clanInfo.captain_id,
      clan_level: clanInfo.clan_level,
      capacity: clanInfo.capacity,
      member_num: clanInfo.member_num,
      honor_point: clanInfo.honor_point
    };
    const captain = (Number(clanInfo.captain_id) === Number(acc.uid))
      ? acc
      : await getRepo().getById(clanInfo.captain_id);
    if (captain) {
      const captainBasic = accountToBasic(captain);
      captainBasic.clan_name = clanInfo.clan_name;
      captainBasic.role = 3;
      res.captain_basic_info = captainBasic;
    }
  }

  return res;
}

module.exports = {
  endpoint: 'GetPlayerPersonalShow',
  reqType: 'AccountIDReq',
  resType: 'AccountPersonalShowInfo',
  handler: handleGetPlayerPersonalShow,
  buildHistoricalPasses,
  HISTORY_EVENT_IDS
};

