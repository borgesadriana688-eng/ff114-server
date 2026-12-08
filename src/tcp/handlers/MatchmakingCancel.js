'use strict';

/**
 * MATCHMAKING / CANCEL  (-> MatchmakingStopNtf)
 *
 * The client sends CANCEL when the player leaves the queue. We remove them from
 * the matchmaker and confirm with a STOP_NTF (cmd 14; its content is unused by
 * the client). No request body is decoded.
 */

const { EProtocol, EMatchmaking, EMatchmakingErr } = require('../protocol');
const matchmaker = require('../matchmaker');

async function handler(reqObj, ctx) {
  if (require('../groups').getByMember(ctx.account.uid || ctx.account.account_id)) {
    return require('../partyMatch114').stop(reqObj, ctx);
  }
  try {
    await matchmaker.cancel(ctx.account.uid || ctx.account.account_id);
  } catch (err) {
    ctx.logger.warn(`[tcp] MatchmakingCancel queue removal failed: ${err.message}`);
    ctx.ret = EMatchmakingErr.NOSUCHPOOL;
    return {};
  }
  ctx.logger.info(`[tcp] MatchmakingCancel uid=${ctx.account.uid} -> STOP_NTF`);
  return {}; // STOP_NTF: client only reads `ret`, content is ignored
}

module.exports = {
  protocol: EProtocol.MATCHMAKING,     // 3
  subcmd: EMatchmaking.CANCEL,         // 2
  reqType: null,
  resType: null,                       // empty content
  resCmd: EMatchmaking.STOP_NTF,       // reply routed as cmd 14
  handler
};
