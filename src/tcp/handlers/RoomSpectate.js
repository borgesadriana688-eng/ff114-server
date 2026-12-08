'use strict';

// ROOM / SPECTATE (RoomSpectateReq). Join room as a spectator directly from room list.
// The SPECTATE(4) reply is a client NO-OP, so we broadcast JOIN_NTF(5) = tcp.RoomJoinNtf
// to all members including the joiner, which drives the room entry into spectator seat.
const { EProtocol, ECustomRoom } = require('../protocol');
const rooms = require('../rooms');

async function handler(reqObj, ctx) {
  return rooms.runOp(ctx, async () => {
    const { room, joiner } = await rooms.spectate(ctx.account, reqObj);
    rooms.broadcast(room, null, ECustomRoom.JOIN_NTF, 'tcp.RoomJoinNtf', rooms.joinNtf(room, joiner));
    return null;
  });
}

module.exports = {
  protocol: EProtocol.ROOM,        // 14
  subcmd: ECustomRoom.SPECTATE,    // 4
  reqType: 'tcp.RoomSpectateReq',
  handler
};
