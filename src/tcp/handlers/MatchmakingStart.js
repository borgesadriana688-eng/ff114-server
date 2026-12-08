'use strict';

/**
 * MATCHMAKING / START  (MatchmakingStartReq -> MatchmakingStartNtf)
 *
 * The client sends START to begin matchmaking and RETRIES until it gets a reply.
 * We enqueue the player and immediately answer with a MatchmakingStartNtf (as
 * the START_NTF sub-command, cmd 11 — the client routes the reply by cmd, which
 * differs from the request sub-command). The actual match is delivered later by
 * the matchmaker via MatchmakingSussNtf.
 *
 * Team selection (Solo / Duo / Squad — the "Bermuda" panel that expands over
 * the DECOLAR button, see reference image): the client sends its choice in
 * MatchmakingStartReq.workshop_group_mode (GroupMode enum: SOLO=0, DUAL=1,
 * TRIPLE=2, QUAD=3, ...). We propagate it into the queue "mode" so the
 * matchmaker keeps Solo queues separate from Duo/Squad queues AND so the
 * MatchmakingSussNtf carries the right group_mode back to every player (the
 * client uses this to render "your teammates" indicators and drives the
 * BR side's team_size — see WingBattleRoyale/br_plane.go brWireGroupMode
 * and match.go's chunk-by-team_size assignment).
 *
 * Defaults: no workshop_group_mode from the client = SOLO (0). This keeps
 * older/vanilla-behaving clients working exactly as before.
 */

const { EProtocol, EMatchmaking, EMatchmakingErr } = require('../protocol');
const matchmaker = require('../matchmaker');

// GroupMode values (mirror of tcp.EProtos.GroupMode). Keep in sync with proto.
const GROUP_SOLO = 0;
const GROUP_DUAL = 1;
const GROUP_TRIPLE = 2;
const GROUP_QUAD = 3;

function normalizeGroupMode(gm) {
  const n = Number(gm);
  if (!Number.isFinite(n) || n < 0) return GROUP_SOLO;
  // Accept the values the client can actually pick from the lobby panel.
  // Anything else falls back to SOLO to avoid a silent mode mismatch.
  if (n === GROUP_SOLO || n === GROUP_DUAL || n === GROUP_TRIPLE || n === GROUP_QUAD) return n;
  return GROUP_SOLO;
}

function groupModeLabel(gm) {
  switch (gm) {
    case GROUP_DUAL: return 'DUO';
    case GROUP_TRIPLE: return 'TRIO';
    case GROUP_QUAD: return 'SQUAD';
    default: return 'SOLO';
  }
}

async function handler(reqObj, ctx) {
  if (require('../groups').getByMember(ctx.account.uid || ctx.account.account_id)) {
    return require('../partyMatch114').start(reqObj, ctx);
  }
  // Normal BR clients use workshop_group_mode (field 14). Some compatible
  // builds expose the decoded value as group_mode; accept both so selecting
  // Duo/Squad in the lobby cannot silently fall back to Solo.
  const rawGroupMode = reqObj.workshop_group_mode !== undefined
    ? reqObj.workshop_group_mode
    : reqObj.group_mode;
  const groupMode = normalizeGroupMode(rawGroupMode);
  const mode = {
    map_id: (Array.isArray(reqObj.map_ids) && reqObj.map_ids[0]) || 1,
    game_mode: reqObj.game_mode || 15,
    match_mode: reqObj.match_mode || 1,
    difficulty: reqObj.difficulty || 0,
    group_mode: groupMode
  };
  try {
    await matchmaker.enqueue(ctx.account, ctx.gateway, mode);
  } catch (err) {
    ctx.logger.warn(`[tcp] MatchmakingStart queue write failed: ${err.message}`);
    ctx.ret = EMatchmakingErr.JOINSINGLEPOOLFAIL;
    return {};
  }
  ctx.logger.info(
    `[tcp] MatchmakingStart uid=${ctx.account.uid} game_mode=${mode.game_mode} map=${mode.map_id} ` +
    `match_mode=${mode.match_mode} group=${groupModeLabel(groupMode)}(${groupMode}) -> START_NTF`
  );
  return {
    map_ids: (Array.isArray(reqObj.map_ids) && reqObj.map_ids.length) ? reqObj.map_ids : [mode.map_id],
    game_mode: mode.game_mode,
    difficulty: mode.difficulty,
    match_mode: mode.match_mode,
    avg_wait_time_sec: 15
  };
}

module.exports = {
  protocol: EProtocol.MATCHMAKING,     // 3
  subcmd: EMatchmaking.START,          // 1
  reqType: 'MatchmakingStartReq',
  resType: 'MatchmakingStartNtf',
  resCmd: EMatchmaking.START_NTF,      // reply routed as cmd 11
  handler
};
