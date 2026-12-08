'use strict';

// ROOM / CHANGEAVAILABLEMAPS (RoomChangeAvailableMapsReq -> empty ack).
// Updates player's available maps and broadcasts CHANGEAVAILABLEMAPS_NTF(34)
// to other members so their client marks the player as having the map downloaded.
const { EProtocol, ECustomRoom } = require('../protocol');
const rooms = require('../rooms');

async function handler(reqObj, ctx) {
  return rooms.runOp(ctx, async () => {
    const { room, member, maps } = await rooms.changeAvailableMaps(ctx.account, reqObj);
    const ntf = rooms.changeAvailableMapsNtf(room, member.account_id, maps);
    rooms.broadcast(room, member.account_id, ECustomRoom.CHANGEAVAILABLEMAPS_NTF, 'tcp.RoomChangeAvailableMapsNtf', ntf);
    return null; // client no-op for subcmd 33
  });
}

module.exports = {
  protocol: EProtocol.ROOM,                    // 14
  subcmd: ECustomRoom.CHANGEAVAILABLEMAPS,     // 33
  reqType: 'tcp.RoomChangeAvailableMapsReq',
  handler
};
