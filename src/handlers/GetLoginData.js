/**
 * GetLoginData  (LoginReq -> proto.LoginRes)  [Bearer auth]
 *
 * Ported verbatim from login.js (handleGetLoginData).
 *
 * Returns the full account snapshot the client needs to enter the lobby.
 * Resolved 1.70 response type: proto.LoginRes (the message in ServiceMessage-
 * TypeHTTP carrying account_id/nickname/level/region/clan_id/coins/gems/
 * notification_channel/rank_info/elite_pass_basic_info �?" see
 * protocol/protos/proto.proto:12169). (reference: get_login_data @ htpp.py:2295,
 * AccountResponseEncoder.)
 */

'use strict';
const { BR_SEASON, CS_SEASON } = require('../services/rankSeasons');

const rankModel = require('../db/rank');

const rankPresentation = require('../services/rankPresentation114');

const config = require('../../config/default');
const { getLocalIp } = require('../utils/address');
const gate = require('./_authGate');
const { requireAccount, nowSecs, serverUrl, DEFAULT_REGION } = require('./_shared');
const { getBadgeFields, getEffectiveRole, isVerifiedProfile, getDisplayBadge } = require('../verified');
const { ensureElitePassActive, getElitePassState } = require('../elitePass');

async function handleGetLoginData(reqObj, ctx) {
  const account = requireAccount(ctx);
  if (!account) return {}; // router already guards, but stay defensive.

  // Enforce the signature_md5 allow-list + account bans here too (the user asked
  // for signature_md5 checks on both /MajorLogin and /GetLoginData). Both gates
  // are OFF/safe by default �?" see config.auth.
  const sig = gate.checkSignature(reqObj);
  if (sig) return gate.reject(ctx, sig, account.uid);
  const banned = await gate.checkBan(account.open_id, account);
  if (banned) return gate.reject(ctx, banned, account.uid);

  const localIp = await getLocalIp();
  const region = account.region || DEFAULT_REGION;

  // Realtime endpoints the client connects to after login (LoginRes carries them).
  const p = (config.protocol) || {};
  const d = (config.domains) || {};
  // Fallback host when no public host is configured: the detected LAN IP, else the
  // request host, else localhost (local dev).
  const fallbackHost =
    localIp ||
    ((ctx.req.headers.host || '').split(':')[0]) ||
    '127.0.0.1';
  // Prefer the configured PUBLIC host so we never hand the client the container's
  // internal IP (e.g. 10.0.0.x behind the edge):
  //   TCP_PUBLIC_HOST   -> notification channel (the TCP gateway)
  //   MATCH_PUBLIC_HOST -> realtime UDP match server (+ its ping probe)
  const tcpHost = d.tcp || p.realtimeHost || fallbackHost;
  const chatHost = d.chat || d.tcp || p.realtimeHost || fallbackHost;
  const matchHost = d.match || p.realtimeHost || fallbackHost;
  const gameServerIp = `${matchHost}:${p.gameServerPort || '10100'}`;
  const chatAddr = `${chatHost}:${(config.ports && config.ports.chat) || p.chatPort || '10200'}`;
  // TCP gateway the client opens for server push �?" single-sourced from ports.tcp.
  const notificationChannel = `${tcpHost}:${(config.ports && config.ports.tcp) || p.notificationPort || '10300'}`;

  account.last_login_at = Date.now();
  ensureElitePassActive(account);
  ctx.savePlayer();
  const elitePass = getElitePassState(account);
  const badge = getBadgeFields(account);
  const verified = isVerifiedProfile(account);
  const wallet = account.wallet || {};
  ctx.logger.info(`[login] GetLoginData uid=${account.uid} region="${region}" game=${gameServerIp} chat=${chatAddr} verified=${verified}`);

  return {
    account_id: account.uid,
    account_type: account.account_type || 0,
    region: region,
    nickname: account.nickname || 'Player',
    create_at: account.created_at ? Math.floor(account.created_at / 1000) : nowSecs(),
    level: (account.level && account.level > 1) ? account.level : 100,
    exp: account.exp || 0,
    chat_server: 1,
    // Same balance precedence as GetWallet and commerce; zero is a valid balance.
    coins: wallet.coins ?? account.coins ?? 0,
    gems: wallet.gems ?? account.gems ?? 0,
    notification_channel: notificationChannel,
    voice_server: 1,
    voice_type: 1,
    event_log_url: serverUrl(ctx) + '/',
    region_id_mapping: [{ id: 1, region }],
    clan_id: (account.clan && account.clan.id) || 0,
    server_time: nowSecs(),
    noti_region: region,
    role: getEffectiveRole(account),
    is_emulator: false,
    // queue gate: ProcessLastLoginRes treats a non-zero need_waiting_secs as
    // "in login queue" -> shows a queue popup and re-requests login every 5s.
    // Both MUST be 0 to enter the lobby.
    queue_position: 0,
    need_waiting_secs: 0,
    has_elite_pass: elitePass.ownedPass,
    badge_id: badge.badge_id,
    badge_info: getDisplayBadge(account),
    badge_update_time: account.badge_update_time || 0,
    badge_cnt: badge.badge_cnt,
    chat_addr: chatAddr,
    // 1.70 replaces the old single game_server_id with a node list; the client
    // connects to the realtime game server using this.
    game_server_node_manager: [
      { region, node_name: 'node1', server_ip: gameServerIp, is_default: true, warn_capacity: 1000 }
    ],
    show_rank: true,
    elite_pass_basic_info: {
      owned_pass: elitePass.ownedPass,
      ep_event_id: elitePass.eventId,
      start_time: elitePass.startTime,
      end_time: elitePass.endTime,
      ep_badge: elitePass.badgeId,
      gold_limit_improved: elitePass.badgeCount,
      owned_fp_challenge: elitePass.ownedFpChallenge,
      badge_cnt: elitePass.badgeCount
    },
    rank_info: {
      account_id: account.uid,
      season_id: BR_SEASON,
      rank: rankPresentation.clientRank(account),
      max_rank: rankPresentation.clientPeak(account),
      ranking_points: rankModel.clientRP(account.br_rank_rp ?? account.ranking_points ?? 0),
      show_rank: true,
      // last_season_info intentionally OMITTED �?" see GetPlayerRankingInfo: a
      // prior season triggers the past-season popup whose particle animation
      // crashes the 1.70 client. Fresh accounts have no completed prior season.
      match_token_num: 0,
      ranking_bot_points: 0,
      peak_rank_pos: require('../services/rankLeaderboard').current().peakPosition(account.uid)
    },
    return_at: 0,
    network_log_url: serverUrl(ctx) + '/',
    ping_addr_desc_list: [
      {ip: matchHost, is_traceroute: false}
    ],
    ip_region: region,
    ranking_peak_threshold: rankModel.clientRP(rankModel.TIER_MIN[rankModel.TIER.CHALLENGER_1]),
    last_login_at: account.token_created_at || 0,
    is_anti_addiction_open: false,
    // --- remaining LoginRes fields ---------------------------------------
    // NOTE: proto3 does not put default scalars (0 / "" / false) on the wire,
    // so the zero-valued ones below won't appear in a defaults:false decode �?"
    // the client reads them as their defaults regardless. They are listed for
    // completeness; message/enum fields ARE emitted so the client sees them.

    age_state: 3,                       // EAntiAddiction.AgeState.AgeState_ADULT = 3 in 1.114.1 (2 is TEENAGER)
    ab_test_choices: {
      choices: [
        { type: 1, val: 1 }
      ]
    },
    mem_value: '',
    register_variant: 0,
    weapon_rack: { weapon_ids: (account.weapon_rack && account.weapon_rack.weapon_ids) || [] },
    vehicle_display: 0,
    gloo_display: 0,
    clan_channel_secret: (account.clan && account.clan.channel_secret) || '',
    check_name: [],
    skyboard_display: 0,
    mic_muted_seconds: 0,
    is_optional_item_ab_test: false
    // blacklist (field 49) intentionally OMITTED: a non-null blacklist makes the
    // client (ProcessLastLoginRes) treat the account as forbidden.
  };
}

module.exports = {
  endpoint: 'GetLoginData',
  reqType: 'LoginReq',
  resType: 'LoginRes',
  handler: handleGetLoginData
};

