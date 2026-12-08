'use strict';

// ROOM / START (RoomStartReq{room_id}). The owner launches the match. START(11) is a client
// no-op reply, so we don't answer it — we push MATCHMAKINGSUSS_NTF(ROOM/16) = MatchmakingSussNtf
// to EACH member. The client's case-16 handler is byte-identical to the matchmaker path: it sets
// GameFacade.GameServer* from the suss and connects to server_addr with that member's
// prepare_token (LoadMPWaitingGame). We reuse the matchmaker's token/fleet/match-id helpers, so a
// room match is just a matchmaker match whose players come from the room instead of the queue.
//
// match_mode = 3 is REQUIRED (NOT 6): GameFacade::IsCustomRoom() == (GameServerMatchMode == 3), so
// 3 tags the match as a CUSTOM ROOM — it drives the custom-room result screen and the room-aware
// post-match return (the lobby re-queries ROOM/12 to re-enter the room) and keeps the match out of
// the ranked-CS stat pool. CS rooms keep game_mode 15; FightClub rooms preserve game_mode 43 so
// the client selects UIFightClubGameScene and the UDP runtime selects the FightClub GRI.
const { EProtocol, ECustomRoom, ECustomRoomErr } = require('../protocol');
const rooms = require('../rooms');
const roomsettings = require('../roomsettings');
const csadvanced = require('../csadvanced');
const matchmaker = require('../matchmaker');
const fleet = require('../fleet');
const fightClub = require('../fightClubRouter114');
const battleRoyale = require('../battleRoyaleRouter');
const { getBus } = require('../../bus/instance');
const { getRepo } = require('../../db/repo');

const MATCH_SECRET = '00112233445566778899aabbccddeeff'; // 16-byte TEA key; must match the match server (main.go secretHex)
const ROOM_MATCH_MODE = 3; // GameFacade.GameServerMatchMode 3 = CUSTOM ROOM (IsCustomRoom); NOT 6 (ranked CS)

async function handler(reqObj, ctx) {
  return rooms.runOp(ctx, async () => {
    const { room } = await rooms.startMatch(ctx.account.uid, reqObj.room_id);
    try {
    const matchId = await matchmaker.nextMatchId();
    const isFightClub = Number(room.game_mode) === 43;
    const serverAddr = isFightClub ? fightClub.serverAddr(matchmaker.staticAddr().split(':')[0])
      : (battleRoyale.isBattleRoyale(room) ? battleRoyale.serverAddr()
        : (fleet.pickServer() || matchmaker.staticAddr()));

    // Decode the host's settings and hand them to the match server via Redis (match:<id>:settings),
    // so it applies the round count / HP / economy / shop / flags for THIS match. A failed
    // settings write cancels the launch instead of silently using unrelated defaults.
    //
    // Simple mode (room_setting/room_setting2 bitfields) always decodes — it carries HP, speed, jump,
    // the raw bitfields the client re-applies, and the round count / economy for non-advanced rooms.
    // When the room is ADVANCED (is_cs_advanced + a cs_advanced_setting blob), the blob OVERRIDES the
    // round count + per-round economy and additionally supplies the shop allow-list (+ host prices)
    // and the economy event bonuses. The blob is decoded once here so the Go side stays free of the
    // byte-layout / indexid->itemId translation.
    {
      const s = roomsettings.decodeRoomSettings(room);
      const payload = { flags: s.flags };
      if (Number(room.game_mode) === 15 && s.events) payload.events = s.events;
      if (s.maxHP) payload.max_hp = s.maxHP;
      // Pass the RAW bitfields too: the match server echoes them into JoinMatchRes (cmd 100) so the
      // client applies its own client-side flags (UnlimitedAmmo/NoHud/NoAuxAim/NoSkill/FriendDmg/…).
      if (s.roomSetting) payload.room_setting = s.roomSetting;
      if (s.roomSetting2) payload.room_setting2 = s.roomSetting2;
      // Move-speed / jump-height multipliers -> PRI fields 50/52 (percent-encoded match-side).
      if (s.speedMul) payload.speed_mul = s.speedMul;
      if (s.jumpMul) payload.jump_mul = s.jumpMul;

	      // FightClub uses the dedicated room_setting2 Type-6 table; CS uses the Type-4 round table.
	      // The advanced blob remains authoritative when a custom advanced room supplies one.
	      let roundCount = Number(room.game_mode) === 43 ? s.fightClubRound : s.roundCount;
      let economy = s.economyTable;
      let advNote = '';
      if (room.is_cs_advanced && room.cs_advanced_b64) {
        const adv = csadvanced.decodeAdvanced(Buffer.from(room.cs_advanced_b64, 'base64'));
        if (adv) {
          if (adv.roundCount) roundCount = adv.roundCount;
          if (adv.perRoundBase && adv.perRoundBase.length) economy = adv.perRoundBase;
          if (adv.shopItems && adv.shopItems.length) payload.shop_items = adv.shopItems;
          if (adv.events) payload.events = adv.events;
          advNote = ` adv[shop=${adv.shopItems.length} dropped=${adv.dropped.join('/') || 'none'}]`;
        }
      }
      if (roundCount) payload.round_count = roundCount;
      if (Array.isArray(economy)) payload.economy = economy;

      const bus = getBus();
      if (bus) await bus.setKey(`match:${matchId}:settings`, JSON.stringify(payload), 3600);
      ctx.logger.info(`[room] START settings match=${matchId} rounds=${roundCount || 'default'} hp=${s.maxHP || 'default'} speed=${s.speedMul || 'default'} jump=${s.jumpMul || 'default'} economy=${economy ? `[${economy.join(',')}]` : 'default'} rs=0x${(s.roomSetting || 0).toString(16)}/0x${(s.roomSetting2 || 0).toString(16)} flags=${Object.entries(s.flags).filter(([, v]) => v).map(([k]) => k).join(',') || 'none'}${advNote}`);
    }

    // Resolve the entire roster before sending any player away from the room.
    const accounts = new Map();
    for (const m of room.members) {
      const a = m.account_id === Number(ctx.account.uid) ? ctx.account : await getRepo().getById(m.account_id);
      if (!a) throw new rooms.RoomError(ECustomRoomErr.NOTINROOM);
      accounts.set(m.account_id, a);
    }
    for (const m of room.members) {
      if (!m.account_id) continue;
      // the host is ctx.account (fresh); look the others up for their cosmetics.
      const account = accounts.get(m.account_id);
      
      const isSpectator = (m.role === rooms.ROLE_SPECTATOR);
      const team = isSpectator ? 0 : (m.group_id || 0);
      const prepareToken = matchmaker.buildPrepareToken(account, matchId, team, {
        match_mode: ROOM_MATCH_MODE,
        game_mode: room.game_mode,
        map_id: room.map_id,
        group_mode: room.group_mode,
        role: isSpectator ? 2 : 1
      });
      rooms.pushToAccount(m.account_id, ECustomRoom.MATCHMAKINGSUSS_NTF, 'MatchmakingSussNtf', {
        match_id: matchId,
        server_addr: serverAddr,
        secret: MATCH_SECRET,
        prepare_token: prepareToken,
        sleep_ms: 1,
        map_id: room.map_id,
        game_mode: room.game_mode,
        group_mode: room.group_mode,
        match_mode: ROOM_MATCH_MODE,
        level_visual_style: 0,
        difficulty: 0,
        use_cache: false,
        first_login: false
      });
    }

    // Broadcast room state change (INGAME = 2) to all members
    rooms.broadcast(room, null, ECustomRoom.ROOMSTATE_NTF, 'tcp.RoomStateNtf', {
      room_id: room.id,
      state: room.state
    });

    ctx.logger.info(`[room] START handoff match=${matchId} room=${room.id} map_id=${room.map_id} game_mode=${room.game_mode} server=${isFightClub ? 'fightclub-runtime' : 'standard-fleet'} total=${room.members.length}`);
    return null; // START(11) reply is a client no-op; the suss(16) pushes drive the launch
    } catch (error) {
      await rooms.cancelStart(room.id, room.launch_id);
      throw error;
    }
  });
}

module.exports = {
  protocol: EProtocol.ROOM,        // 14
  subcmd: ECustomRoom.START,       // 11
  reqType: 'tcp.RoomStartReq',
  handler
};
