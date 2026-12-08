'use strict';

// ROOM / INVITE (RoomInviteReq -> empty ack).
// Sends an invitation notification RoomInviteNtf(23) to the invitee.
const { EProtocol, ECustomRoom, ECustomRoomErr } = require('../protocol');
const rooms = require('../rooms');

async function handler(reqObj, ctx) {
  const accountId = Number(ctx.account.uid || ctx.account.account_id || 0);
  const inviteeId = Number(reqObj.invitee_id || 0);

  if (!inviteeId) return {};
  if (inviteeId === accountId) {
    ctx.ret = ECustomRoomErr.CANNOTINVITESELF;
    return {};
  }

  const roomId = await rooms.roomIdOf(accountId);
  if (!roomId) {
    ctx.ret = ECustomRoomErr.NOTINROOM;
    return {};
  }

  const room = await rooms.get(roomId);
  if (!room) {
    ctx.ret = ECustomRoomErr.NOROOM;
    return {};
  }

  const inviter = room.members.find((m) => m.account_id === accountId);
  if (!inviter) {
    ctx.ret = ECustomRoomErr.NOTINROOM;
    return {};
  }

  const ntf = {
    room_id: room.id,
    inviter_info: rooms.playerInfo(inviter, room.map_id, room.owner),
    map_id: room.map_id,
    game_mode: room.game_mode,
    group_mode: room.group_mode,
    owner_id: room.owner,
    room_type: room.room_type || 0
  };

  rooms.pushToAccount(inviteeId, ECustomRoom.INVITE_NTF, 'tcp.RoomInviteNtf', ntf);
  ctx.logger.info(`[room] INVITE from=${accountId} to=${inviteeId} room=${room.id}`);

  return {};
}

module.exports = {
  protocol: EProtocol.ROOM,        // 14
  subcmd: ECustomRoom.INVITE,      // 22
  reqType: 'tcp.RoomInviteReq',
  handler
};
