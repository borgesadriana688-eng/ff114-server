'use strict';
const groups = require('./groups');
const mm = require('./matchmaker');
const { EProtocol, EGroup, EGroupErr, EMatchmaking, EMatchmakingErr } = require('./protocol');
const uid = a => Number(a?.uid || a?.account_id);
function fail(ctx, groupCode, mmCode) {
  ctx.ret = ctx.protocol === EProtocol.GROUP ? groupCode : mmCode;
  return {};
}
async function start(req, ctx) {
  const g = groups.getByMember(uid(ctx.account));
  if (!g || (req.group_id && Number(req.group_id) !== g.group_id))
    return fail(ctx, EGroupErr.NOGROUP, EMatchmakingErr.CREATEMEMBERFAIL);
  if (g.owner_id !== uid(ctx.account))
    return fail(ctx, EGroupErr.NOTGROUPCAPTAIN, EMatchmakingErr.PLAYERISNOTCAPTAIN);
  const gm = Number(g.group_mode);
  if (![0, 1, 2, 3].includes(gm) || g.members.length > gm + 1)
    return fail(ctx, EGroupErr.INVALIDGROUPMODE, EMatchmakingErr.JOINMULTIPOOLFAIL);
  const accounts = [];
  for (const member of g.members) {
    const session = ctx.gateway?.sessions?.get(Number(member.account_id));
    if (!session || !member.ready)
      return fail(ctx, EGroupErr.GROUPNOTREADY, EMatchmakingErr.CREATEMEMBERFAIL);
    accounts.push(session.account);
  }
  const mode = { map_id: g.map_ids[0], game_mode: g.game_mode,
    match_mode: g.match_mode, difficulty: g.difficulty || 0, group_mode: gm };
  try { await mm.enqueueParty(accounts, mode, g.group_id); }
  catch (_) { return fail(ctx, EGroupErr.NOSUCHPOOL, EMatchmakingErr.JOINMULTIPOOLFAIL); }
  const info = { group_info: groups.toInfo(g), avg_wait_time_sec: 5 };
  for (const m of g.members) {
    if (Number(m.account_id) === uid(ctx.account) && ctx.protocol === EProtocol.GROUP) continue;
    ctx.gateway.notify(Number(m.account_id), EProtocol.GROUP, EGroup.START_NTF,
      'wing114.tcp_GroupStartNtf', info);
  }
  ctx.logger.info(`[duo114] party=${g.group_id} members=${accounts.length} group_mode=${gm} match_mode=${mode.match_mode}`);
  return ctx.protocol === EProtocol.GROUP ? info : {
    map_ids: g.map_ids, ...mode, avg_wait_time_sec: 5 };
}
async function stop(req, ctx) {
  const g = groups.getByMember(uid(ctx.account));
  if (!g || (req.group_id && Number(req.group_id) !== g.group_id))
    return fail(ctx, EGroupErr.NOGROUP, EMatchmakingErr.CREATEMEMBERFAIL);
  try { await mm.cancelParty(g.members.map(m => Number(m.account_id))); }
  catch (_) { return fail(ctx, EGroupErr.NOSUCHPOOL, EMatchmakingErr.JOINMULTIPOOLFAIL); }
  const info = { stoper_info: g.members.find(m => Number(m.account_id) === uid(ctx.account)), group_info: groups.toInfo(g), stop_reason: 0 };
  for (const m of g.members) {
    if (Number(m.account_id) === uid(ctx.account) && ctx.protocol === EProtocol.GROUP) continue;
    ctx.gateway.notify(Number(m.account_id), EProtocol.GROUP, EGroup.STOP_NTF,
      'wing114.tcp_GroupStopNtf', info);
  }
  return ctx.protocol === EProtocol.GROUP ? info : {};
}
module.exports = { start, stop };
