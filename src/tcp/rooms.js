'use strict';

/**
 * Custom-room (private match) store + wire helpers.
 *
 * Rooms live in REDIS so ANY gateway node can serve ANY member's request (the gateway is
 * pooled). Layout:
 *   `rooms`               hash: roomId -> room-record JSON (the whole room)
 *   `room:members`        hash: accountId -> roomId (reverse lookup for guards + disconnect)
 *   `room:seq`            INCR: globally-unique, restart-safe room ids
 *   `room:lock:<id>`      per-room mutation lease (reuse the bus lock) so concurrent
 *                         joins/leaves to the SAME room can't lose an update (read-modify-write).
 *
 * The record is our own shape; `toRoomInfo` projects it onto the client's `tcp.RoomInfo`.
 * Settings (room_setting / room_setting2 / cs_advanced_setting) are stored OPAQUE — the lobby
 * never decodes the bitfields; it stores + rebroadcasts them (decode happens match-side, later).
 *
 * Broadcasts reach members on ANY node via the presence-routed `gw.push` relay (same path the
 * matchmaker uses for SussNtf), so the requester's own reply comes back on its socket (reliable)
 * while the other members get a best-effort push.
 */

const config = require('../../config/default');
const logger = require('../logger');
const { lookup } = require('../protocol/protos');
const { getBus } = require('../bus/instance');
const { EProtocol, ECustomRoom, ECustomRoomErr } = require('./protocol');
const roomConfig = require('./roomconfig114');

const ROOMS_KEY = 'rooms';
const MEMBERS_KEY = 'room:members';
const SEQ_KEY = 'room:seq';

const ROOM_STATE = { WAITING: 0, STARTING: 1, INGAME: 2 }; // reference tcpp.py CustomRoomInfo.state
const ROLE_MEMBER = 1;    // tcp.ERoom.PlayerRole: NONE=0, MEMBER=1, SPECTATOR=2
const ROLE_SPECTATOR = 2;
const DEFAULT_MAX_MEMBERS = 8; // CS custom default (match-server manager caps at 8 too)
const DEFAULT_MAX_SPECTATORS = 2;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A room op failed a rule — carries an ECustomRoom.ErrCode the handler puts in MessageNotify.ret.
class RoomError extends Error {
  constructor(code) { super(`room error ${code}`); this.code = code; }
}

// --- store primitives -------------------------------------------------------

async function loadRoom(bus, roomId) {
  const raw = await bus.hget(ROOMS_KEY, String(roomId));
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (_) { return null; }
}

function saveRoom(bus, room) { return bus.hset(ROOMS_KEY, String(room.id), JSON.stringify(room)); }
function deleteRoom(bus, roomId) { return bus.hdel(ROOMS_KEY, String(roomId)); }

// Serialize mutations to ONE room so two gateways can't clobber the JSON blob (read-modify-write).
async function withLock(bus, key, fn) {
  const token = `${config.nodeId}#${process.pid}#${Math.random().toString(16).slice(2)}`;
  for (let i = 0; i < 50; i += 1) {
    if (await bus.acquireLock(key, token, 3000)) {
      try { return await fn(); } finally { await bus.releaseLock(key, token); }
    }
    await sleep(20);
  }
  throw new Error(`${key} lock timeout`);
}

const withRoomLock = (bus, id, fn) => withLock(bus, `room:lock:${id}`, fn);
const withMemberLock = (bus, id, fn) => withLock(bus, `room:memberlock:${id}`, fn);

async function ensureNotInRoom(bus, accountId) {
  const previous = Number(await bus.hget(MEMBERS_KEY, String(accountId)) || 0);
  if (!previous) return;
  const room = await loadRoom(bus, previous);
  if (room && room.members.some(m => m.account_id === accountId)) throw new RoomError(ECustomRoomErr.ALREADYINROOM);
  await bus.hdel(MEMBERS_KEY, String(accountId)); // recover a stale reverse index
}

function validateRoom(room) {
  const error = roomConfig.validate(room, ECustomRoomErr);
  if (error != null) throw new RoomError(error);
  if (room.is_cs_advanced && !require('./csadvanced').decodeAdvanced(Buffer.from(room.cs_advanced_b64 || '', 'base64'))) {
    throw new RoomError(ECustomRoomErr.INVALIDOPTIONS);
  }
}

// Preserve teams when changing capacity; compact gaps, never hide a seated player.
function compactSeats(room) {
  const { teams, seats } = roomConfig.geometry(room);
  for (let group = 1; group <= teams; group += 1) {
    const members = room.members.filter(m => m.role !== ROLE_SPECTATOR && m.group_id === group).sort((a,b) => a.seat-b.seat);
    if (members.length > seats) throw new RoomError(ECustomRoomErr.INVALIDMEMBERNUM);
    members.forEach((m,i) => { m.seat = i; });
  }
  if (room.members.some(m => m.role !== ROLE_SPECTATOR && (m.group_id < 1 || m.group_id > teams))) throw new RoomError(ECustomRoomErr.INVALIDMEMBERNUM);
  const spectators = room.members.filter(m => m.role === ROLE_SPECTATOR).sort((a,b) => a.seat-b.seat);
  if (spectators.length > room.max_spectator_num) throw new RoomError(ECustomRoomErr.REACHMAXSPECTATORS);
  spectators.forEach((m,i) => { m.seat = i; });
}

// --- record <-> proto -------------------------------------------------------

function memberFromAccount(account, groupId, seat, role = ROLE_MEMBER) {
  const sel = account.selected_items || {};
  return {
    account_id: Number(account.uid || account.account_id || 0),
    nickname: account.nickname || 'Player',
    head_pic: sel.head_pic || 0,
    banner_id: sel.banner_id || 0,
    role,
    group_id: groupId,
    seat,               // 0-based seat index within the team (SWITCHSEAT targets this)
    ready: role === ROLE_SPECTATOR, // spectators start ready
    rank: account.rank || 0,
    cs_rank: account.cs_rank || 0,
    available_maps: Array.isArray(account.available_maps) ? account.available_maps : []
  };
}

function playerInfo(m, mapId, ownerId) {
  const isOwner = Boolean(ownerId && Number(m.account_id) === Number(ownerId));
  const isSpectator = Number(m.role) === ROLE_SPECTATOR;
  const isReady = isSpectator || isOwner || Boolean(m.ready);

  const maps = Array.isArray(m.available_maps) && m.available_maps.length > 0
    ? [...m.available_maps]
    : (mapId ? [mapId] : []);
  if (mapId && !maps.includes(mapId)) {
    maps.push(mapId);
  }

  return {
    group_id: m.group_id,
    account_id: m.account_id,
    nickname: m.nickname,
    head_pic: m.head_pic || 0,
    banner_id: m.banner_id || 0,
    ready: isReady,
    role: m.role || ROLE_MEMBER,
    rank: m.rank || 0,
    ranking_points: 0,
    cs_rank: m.cs_rank || 0,
    cs_ranking_points: 0,
    // A FILLED seat's name is drawn GRAY (NAME_WARNING — reads as "offline") unless its
    // available_maps CONTAINS RoomInfo.map_id (UIRoomPlayerItemController::SetUIData @0x2bc0ce0).
    // Advertise the member's maps including the room's map so connected members render normal.
    available_maps: maps
  };
}

// Project the record onto tcp.RoomInfo. The client renders ONE team panel per RoomGroupInfo and
// ONE seat per members[] entry — UIRoomBaseController::RefreshUIData -> SetViewData, seats ==
// group.members.Count with NO client-side padding; a RoomPlayerInfo{account_id:0} draws an EMPTY
// seat (SetUIData). So we emit ALL teams and PAD each members[] to the per-team capacity with
// account_id:0 placeholders, else only the host's seat shows and the empty slots are missing.
function toRoomInfo(room) {
  const { teams, seats: perTeam } = roomConfig.geometry(room);
  const groups = [];
  for (let gid = 1; gid <= teams; gid += 1) {
    const seats = Array.from({ length: perTeam }, () => ({ account_id: 0, group_id: gid })); // empty seats
    for (const m of room.members) {
      if (m.role === ROLE_SPECTATOR) continue;
      if ((m.group_id || 1) !== gid) continue;
      // place each member at its explicit seat; fall back to the first free seat if unset/taken.
      let s = (typeof m.seat === 'number' && m.seat >= 0 && m.seat < perTeam && seats[m.seat].account_id === 0)
        ? m.seat
        : seats.findIndex((x) => x.account_id === 0);
      if (s < 0 || s >= perTeam) throw new RoomError(ECustomRoomErr.INVALIDMEMBERNUM);
      seats[s] = playerInfo(m, room.map_id, room.owner);
    }
    groups.push({ id: gid, name: `Team ${gid}`, abbr_name: `T${gid}`, members: seats });
  }

  // Populate spectators: pad with account_id: 0 empty seats up to max_spectator_num
  const maxSpectators = room.max_spectator_num != null ? Number(room.max_spectator_num) : DEFAULT_MAX_SPECTATORS;
  const specMembers = (room.members || []).filter((m) => m.role === ROLE_SPECTATOR);
  const spectators = [];
  if (maxSpectators > 0) {
    const seats = Array.from({ length: maxSpectators }, () => ({
      account_id: 0,
      group_id: 0,
      role: ROLE_SPECTATOR,
      ready: true
    }));
    for (const m of specMembers) {
      let s = (typeof m.seat === 'number' && m.seat >= 0 && m.seat < maxSpectators && seats[m.seat].account_id === 0)
        ? m.seat
        : seats.findIndex((x) => x.account_id === 0);
      if (s >= 0 && s < maxSpectators) {
        seats[s] = playerInfo(m, room.map_id, room.owner);
      }
    }
    spectators.push(...seats);
  }

  return {
    id: room.id, name: room.name, owner: room.owner,
    map_id: room.map_id, game_mode: room.game_mode, group_mode: room.group_mode,
    max_member_num: room.max_member_num, max_spectator_num: maxSpectators,
    state: room.state, code: room.code, groups, spectators,
    enable_death_spectate: !!room.enable_death_spectate, room_type: room.room_type,
    match_times: room.match_times || 0, level_visual_style: 0, // no night mode
    room_setting: room.room_setting || 0, room_setting2: room.room_setting2 || 0,
    room_setting3: room.room_setting3 || 0,
    is_cs_advanced: !!room.is_cs_advanced,
    cs_advanced_setting: Buffer.from(room.cs_advanced_b64 || '', 'base64'),
    // Both feed UIRoomBaseController::RefreshSystemHint (owner_online checked FIRST):
    // owner_online=false -> "owner offline"; owner_online=true & enough_room_card=false ->
    // "out of room cards". Set both true so the SystemHintLabel stays hidden.
    enough_room_card: true,
    owner_online: true
  };
}

function toBasicInfo(room) {
  const members = (room.members || []).filter((m) => m.role !== ROLE_SPECTATOR);
  const spectators = (room.members || []).filter((m) => m.role === ROLE_SPECTATOR);
  return {
    id: room.id, name: room.name, map_id: room.map_id, game_mode: room.game_mode,
    group_mode: room.group_mode, cur_member_num: members.length,
    max_member_num: room.max_member_num, cur_spectator_num: spectators.length,
    max_spectator_num: room.max_spectator_num != null ? Number(room.max_spectator_num) : DEFAULT_MAX_SPECTATORS,
    state: room.state,
    need_code: !!room.code, room_type: room.room_type,
    level_visual_style: 0, is_cs_advanced: !!room.is_cs_advanced,
    room_setting: room.room_setting || 0
  };
}

// Assign a joiner to the emptier team (ties -> team 1) so CS rooms stay balanced without
// requiring the seat-switch op.
function pickTeam(room) {
  const { teams } = roomConfig.geometry(room);
  const counts = new Array(teams).fill(0);
  for (const m of room.members) {
    if (m.role === ROLE_SPECTATOR) continue;
    const i = (m.group_id || 1) - 1;
    if (i >= 0 && i < teams) counts[i] += 1;
  }
  let best = 0;
  for (let i = 1; i < teams; i += 1) if (counts[i] < counts[best]) best = i;
  return best + 1;
}

function perTeamCap(room) { return roomConfig.geometry(room).seats; }

// Lowest free seat index (0-based) in a team, or -1 if the team is full.
function freeSeat(room, groupId) {
  const taken = new Set(room.members.filter((m) => m.role !== ROLE_SPECTATOR && (m.group_id || 1) === groupId).map((m) => m.seat));
  for (let s = 0; s < perTeamCap(room); s += 1) if (!taken.has(s)) return s;
  return -1;
}

// --- operations (each returns a plain result; handlers do the wire) ---------

async function create(account, req) {
  const bus = getBus();
  if (!bus) throw new RoomError(ECustomRoomErr.CANNOTCREATEROOM);
  const accountId = Number(account.uid || account.account_id || 0);
  return withMemberLock(bus, accountId, async () => {
  await ensureNotInRoom(bus, accountId);

  const id = await bus.incr(SEQ_KEY);
  const maxSpec = req.max_spectator_num != null ? Number(req.max_spectator_num) : DEFAULT_MAX_SPECTATORS;
  const creatorRole = Number(req.creater_role) || ROLE_MEMBER;
  if (![ROLE_MEMBER, ROLE_SPECTATOR].includes(creatorRole)) throw new RoomError(ECustomRoomErr.INVALIDOPTIONS);
  if (creatorRole === ROLE_SPECTATOR && maxSpec === 0) throw new RoomError(ECustomRoomErr.REACHMAXSPECTATORS);
  const ownerMember = memberFromAccount(account, creatorRole === ROLE_SPECTATOR ? 0 : 1, 0, creatorRole);
  if (Array.isArray(req.available_maps) && req.available_maps.length > 0) {
    ownerMember.available_maps = req.available_maps.map(Number);
  }
  const room = {
    id,
    name: req.room_name || `${account.nickname || 'Player'}'s room`,
    owner: accountId,
    code: req.code || '', // only set a join code/password if the host actually provided one
    map_id: req.map_id || 0,
    game_mode: req.game_mode || 0,
    group_mode: Number(req.group_mode) || 0,
    max_member_num: req.max_member_num || roomConfig.capacityOptions(req.game_mode, req.group_mode || 0)[0],
    max_spectator_num: maxSpec,
    state: ROOM_STATE.WAITING,
    room_type: req.room_type || 1,
    enable_death_spectate: !!req.enable_death_spectate,
    level_visual_style: 0,
    room_setting: req.room_setting || 0,
    room_setting2: req.room_setting2 || 0,
    room_setting3: req.room_setting3 || 0,
    is_cs_advanced: !!req.is_cs_advanced,
    cs_advanced_b64: Buffer.isBuffer(req.cs_advanced_setting) ? req.cs_advanced_setting.toString('base64') : '',
    members: [ownerMember], // owner: team 1, seat 0
    createdAt: Date.now()
  };
  validateRoom(room);
  await saveRoom(bus, room);
  await bus.hset(MEMBERS_KEY, String(accountId), String(id));
  logger.info(`[room] CREATE id=${id} owner=${accountId} protected=${!!room.code} mode=${room.game_mode} specs=${maxSpec} adv=${room.is_cs_advanced}`);
  return room;
  });
}

async function list(req = {}) {
  const bus = getBus();
  if (!bus) return [];
  const searchId = req && req.room_id ? Number(req.room_id) : 0;
  if (searchId > 0) {
    const room = await loadRoom(bus, searchId);
    if (!room) return [];
    return [toBasicInfo(room)];
  }

  const all = await bus.hgetall(ROOMS_KEY);
  const out = [];
  const allowedModes = Array.isArray(req.game_modes) && req.game_modes.length > 0
    ? new Set(req.game_modes.map(Number))
    : null;

  for (const raw of Object.values(all || {})) {
    let room; try { room = JSON.parse(raw); } catch (_) { continue; }
    if (room.state !== ROOM_STATE.WAITING) continue;
    if (Number(req.room_type) > 0 && Number(req.room_type) !== Number(room.room_type)) continue;
    if (allowedModes && !allowedModes.has(Number(room.game_mode))) continue;
    out.push(toBasicInfo(room));
  }
  return out;
}

async function join(account, req) {
  const bus = getBus();
  if (!bus) throw new RoomError(ECustomRoomErr.NOROOM);
  const accountId = Number(account.uid || account.account_id || 0);

  // Resolve the target room (by id, else by join-code) BEFORE taking its lock.
  let roomId = Number(req.room_id || 0);
  if (!roomId && req.code) {
    const all = await bus.hgetall(ROOMS_KEY);
    for (const raw of Object.values(all || {})) {
      let r; try { r = JSON.parse(raw); } catch (_) { continue; }
      if (r.code && r.code === String(req.code)) { roomId = r.id; break; }
    }
  }
  if (!roomId) throw new RoomError(ECustomRoomErr.NOROOM);

  return withMemberLock(bus, accountId, async () => {
  await ensureNotInRoom(bus, accountId);
  return withRoomLock(bus, roomId, async () => {
    const room = await loadRoom(bus, roomId);
    if (!room) throw new RoomError(ECustomRoomErr.NOROOM);
    if (room.state !== ROOM_STATE.WAITING) throw new RoomError(ECustomRoomErr.ROOMINGAME);
    if (room.code && String(req.code || '') !== room.code) throw new RoomError(ECustomRoomErr.INVALIDCODE);
    if (room.members.some((m) => m.account_id === accountId)) throw new RoomError(ECustomRoomErr.ALREADYINROOM);
    const activeMembers = room.members.filter((m) => m.role !== ROLE_SPECTATOR);
    if (activeMembers.length >= room.max_member_num) throw new RoomError(ECustomRoomErr.REACHMAXMEMBERS);

    const groupId = pickTeam(room);
    const seat = freeSeat(room, groupId);
    const joiner = memberFromAccount(account, groupId, seat >= 0 ? seat : 0, ROLE_MEMBER);
    if (Array.isArray(req.available_maps) && req.available_maps.length > 0) {
      joiner.available_maps = req.available_maps.map(Number);
    }
    room.members.push(joiner);
    await saveRoom(bus, room);
    await bus.hset(MEMBERS_KEY, String(accountId), String(room.id));
    logger.info(`[room] JOIN id=${room.id} uid=${accountId} team=${joiner.group_id} seat=${joiner.seat} (${activeMembers.length + 1}/${room.max_member_num})`);
    return { room, joiner };
  });
  });
}

// Join directly as a spectator (ROOM / SPECTATE subcmd 4)
async function spectate(account, req) {
  const bus = getBus();
  if (!bus) throw new RoomError(ECustomRoomErr.NOROOM);
  const accountId = Number(account.uid || account.account_id || 0);

  let roomId = Number(req.room_id || 0);
  if (!roomId && req.code) {
    const all = await bus.hgetall(ROOMS_KEY);
    for (const raw of Object.values(all || {})) {
      let r; try { r = JSON.parse(raw); } catch (_) { continue; }
      if (r.code && r.code === String(req.code)) { roomId = r.id; break; }
    }
  }
  if (!roomId) throw new RoomError(ECustomRoomErr.NOROOM);

  return withMemberLock(bus, accountId, async () => {
  await ensureNotInRoom(bus, accountId);
  return withRoomLock(bus, roomId, async () => {
    const room = await loadRoom(bus, roomId);
    if (!room) throw new RoomError(ECustomRoomErr.NOROOM);
    if (room.state !== ROOM_STATE.WAITING) throw new RoomError(ECustomRoomErr.ROOMINGAME);
    if (room.code && String(req.code || '') !== room.code) throw new RoomError(ECustomRoomErr.INVALIDCODE);
    if (room.members.some((m) => m.account_id === accountId)) throw new RoomError(ECustomRoomErr.ALREADYINROOM);

    const maxSpectators = room.max_spectator_num != null ? Number(room.max_spectator_num) : DEFAULT_MAX_SPECTATORS;
    if (maxSpectators <= 0) throw new RoomError(ECustomRoomErr.REACHMAXSPECTATORS);

    const currentSpectators = room.members.filter((m) => m.role === ROLE_SPECTATOR);
    if (currentSpectators.length >= maxSpectators) throw new RoomError(ECustomRoomErr.REACHMAXSPECTATORS);

    const taken = new Set(currentSpectators.map((m) => m.seat));
    let seat = 0;
    while (seat < maxSpectators && taken.has(seat)) seat += 1;

    const joiner = memberFromAccount(account, 0, seat, ROLE_SPECTATOR);
    joiner.ready = true;
    if (Array.isArray(req.available_maps) && req.available_maps.length > 0) {
      joiner.available_maps = req.available_maps.map(Number);
    }
    room.members.push(joiner);
    await saveRoom(bus, room);
    await bus.hset(MEMBERS_KEY, String(accountId), String(room.id));
    logger.info(`[room] SPECTATE id=${room.id} uid=${accountId} seat=${seat} (${currentSpectators.length + 1}/${maxSpectators})`);
    return { room, joiner };
  });
  });
}

async function changeAvailableMaps(account, req) {
  const bus = getBus();
  if (!bus) throw new RoomError(ECustomRoomErr.NOTINROOM);
  const accountId = Number(account.uid || account.account_id || 0);
  const roomId = Number(req.room_id || 0) || Number(await bus.hget(MEMBERS_KEY, String(accountId)) || 0);
  if (!roomId) throw new RoomError(ECustomRoomErr.NOTINROOM);

  return withRoomLock(bus, roomId, async () => {
    const room = await loadRoom(bus, roomId);
    if (!room) throw new RoomError(ECustomRoomErr.NOTINROOM);
    const m = room.members.find((x) => x.account_id === accountId);
    if (!m) throw new RoomError(ECustomRoomErr.NOTINROOM);

    const maps = Array.isArray(req.available_maps) ? req.available_maps.map(Number) : [];
    m.available_maps = maps;
    await saveRoom(bus, room);
    logger.info(`[room] CHANGEAVAILABLEMAPS id=${room.id} uid=${accountId} maps=[${maps.join(',')}]`);
    return { room, member: m, maps };
  });
}

// Remove an account from whatever room it is in (LEAVE, or a disconnect). If the OWNER
// leaves, the room is DISMISSED (returned dismissed=true with the full member list so the
// caller can notify everyone). Returns null if the account was in no room.
async function leave(accountId) {
  const bus = getBus();
  if (!bus) return null;
  accountId = Number(accountId);
  return withMemberLock(bus, accountId, async () => {
  const roomId = Number(await bus.hget(MEMBERS_KEY, String(accountId)) || 0);
  if (!roomId) return null;

  return withRoomLock(bus, roomId, async () => {
    const room = await loadRoom(bus, roomId);
    await bus.hdel(MEMBERS_KEY, String(accountId));
    if (!room) return null;
    const idx = room.members.findIndex((m) => m.account_id === accountId);
    const leaver = idx >= 0 ? room.members[idx] : null;

    if (room.owner === accountId || room.members.length <= 1) {
      // Owner left (or last member) -> dismiss the whole room.
      const members = room.members.slice();
      for (const m of members) if (m.account_id !== accountId) await bus.hdel(MEMBERS_KEY, String(m.account_id));
      await deleteRoom(bus, room.id);
      logger.info(`[room] DISMISS id=${room.id} (owner/last ${accountId} left)`);
      return { room, leaver, dismissed: true, members };
    }

    if (idx >= 0) room.members.splice(idx, 1);
    await saveRoom(bus, room);
    logger.info(`[room] LEAVE id=${room.id} uid=${accountId} (${room.members.length} left)`);
    return { room, leaver, dismissed: false };
  });
  });
}

async function kick(ownerId, roomId, targetId) {
  const bus = getBus();
  if (!bus) throw new RoomError(ECustomRoomErr.NOROOM);
  ownerId = Number(ownerId); targetId = Number(targetId); roomId = Number(roomId);

  return withMemberLock(bus, targetId, () => withRoomLock(bus, roomId, async () => {
    const room = await loadRoom(bus, roomId);
    if (!room) throw new RoomError(ECustomRoomErr.NOROOM);
    if (room.owner !== ownerId) throw new RoomError(ECustomRoomErr.NOTOWNER);
    if (targetId === ownerId) throw new RoomError(ECustomRoomErr.CANNOTKICK);
    const idx = room.members.findIndex((m) => m.account_id === targetId);
    if (idx < 0) throw new RoomError(ECustomRoomErr.NOTINROOM);
    const target = room.members[idx];
    room.members.splice(idx, 1);
    await saveRoom(bus, room);
    await bus.hdel(MEMBERS_KEY, String(targetId));
    logger.info(`[room] KICK id=${room.id} owner=${ownerId} target=${targetId}`);
    return { room, target };
  }));
}

async function change(account, req) {
  const bus = getBus();
  if (!bus) throw new RoomError(ECustomRoomErr.NOROOM);
  const accountId = Number(account.uid || account.account_id || 0);
  const roomId = Number(req.room_id || 0);

  return withRoomLock(bus, roomId, async () => {
    const room = await loadRoom(bus, roomId);
    if (!room) throw new RoomError(ECustomRoomErr.NOROOM);
    if (room.owner !== accountId) throw new RoomError(ECustomRoomErr.NOTOWNER);
    if (room.state !== ROOM_STATE.WAITING) throw new RoomError(ECustomRoomErr.ROOMINGAME);
    // RequestChangeRoom sends a complete settings snapshot; direct internal edits may be partial.
    if (req.room_name) room.name = req.room_name;
    if (req.code != null) room.code = String(req.code);
    if (req.map_id) room.map_id = req.map_id;
    if (req.game_mode) room.game_mode = req.game_mode;
    if (Number(room.game_mode) !== 1) room.group_mode = 3;
    if (req.max_member_num) room.max_member_num = req.max_member_num;
    if (req.max_spectator_num != null) room.max_spectator_num = req.max_spectator_num;
    if (req.enable_death_spectate != null) room.enable_death_spectate = !!req.enable_death_spectate;
    if (req.level_visual_style != null) room.level_visual_style = req.level_visual_style;
    for (const field of ['room_setting', 'room_setting2', 'room_setting3']) {
      if (req[field] != null) room[field] = req[field] >>> 0;
    }
    // Native 1.114.1 tag 25 explicitly disables advanced settings when returning to simple mode.
    if (req.is_cs_advanced != null) room.is_cs_advanced = !!req.is_cs_advanced;
    if (!room.is_cs_advanced) room.cs_advanced_b64 = '';
    else if (Buffer.isBuffer(req.cs_advanced_setting)) {
      room.cs_advanced_b64 = req.cs_advanced_setting.toString('base64');
    }
    validateRoom(room);
    compactSeats(room);
    await saveRoom(bus, room);
    logger.info(`[room] CHANGE id=${room.id} setting=${room.room_setting} setting2=${room.room_setting2} adv=${room.is_cs_advanced}`);
    return { room };
  });
}

async function setReady(account, ready) {
  const bus = getBus();
  if (!bus) throw new RoomError(ECustomRoomErr.NOTINROOM);
  const accountId = Number(account.uid || account.account_id || 0);
  const roomId = Number(await bus.hget(MEMBERS_KEY, String(accountId)) || 0);
  if (!roomId) throw new RoomError(ECustomRoomErr.NOTINROOM);

  return withRoomLock(bus, roomId, async () => {
    const room = await loadRoom(bus, roomId);
    if (!room) throw new RoomError(ECustomRoomErr.NOTINROOM);
    const m = room.members.find((x) => x.account_id === accountId);
    if (!m) throw new RoomError(ECustomRoomErr.NOTINROOM);
    m.ready = !!ready;
    await saveRoom(bus, room);
    logger.info(`[room] SETREADY id=${room.id} uid=${accountId} ready=${m.ready}`);
    return { room };
  });
}

// Move the caller to a clicked EMPTY seat. WIRE FIELD NAMES ARE SWAPPED (confirmed by RE):
// RoomSwitchSeatReq.to_room_pos = TEAM ordinal (0-based), to_group_pos = SEAT within team (0-based).
// to_role: 1 = Member, 2 = Spectator.
async function switchSeat(account, req) {
  const bus = getBus();
  if (!bus) throw new RoomError(ECustomRoomErr.NOROOM);
  const accountId = Number(account.uid || account.account_id || 0);
  const roomId = Number(req.room_id || 0) || Number(await bus.hget(MEMBERS_KEY, String(accountId)) || 0);
  if (!roomId) throw new RoomError(ECustomRoomErr.NOTINROOM);
  const toRole = req.to_role != null ? Number(req.to_role) : ROLE_MEMBER;
  const toTeam = Number(req.to_room_pos || 0);   // TEAM ordinal (0-based)
  const toSeat = Number(req.to_group_pos || 0);  // SEAT within team or spectator slot (0-based)
  if (![ROLE_MEMBER, ROLE_SPECTATOR].includes(toRole)) throw new RoomError(ECustomRoomErr.CANNOTSWITCHSEAT);

  return withRoomLock(bus, roomId, async () => {
    const room = await loadRoom(bus, roomId);
    if (!room) throw new RoomError(ECustomRoomErr.NOROOM);
    if (room.state !== ROOM_STATE.WAITING) throw new RoomError(ECustomRoomErr.ROOMINGAME);
    const m = room.members.find((x) => x.account_id === accountId);
    if (!m) throw new RoomError(ECustomRoomErr.NOTINROOM);

    if (toRole === ROLE_SPECTATOR) {
      // Switch to spectator
      const maxSpectators = room.max_spectator_num != null ? Number(room.max_spectator_num) : DEFAULT_MAX_SPECTATORS;
      if (maxSpectators <= 0) throw new RoomError(ECustomRoomErr.CANNOTSWITCHSEAT);

      const otherSpectators = room.members.filter((x) => x.role === ROLE_SPECTATOR && x.account_id !== accountId);
      if (otherSpectators.length >= maxSpectators) throw new RoomError(ECustomRoomErr.REACHMAXSPECTATORS);

      let targetSeat = toSeat;
      if (targetSeat < 0 || targetSeat >= maxSpectators) {
        const taken = new Set(otherSpectators.map((x) => x.seat));
        targetSeat = 0;
        while (targetSeat < maxSpectators && taken.has(targetSeat)) targetSeat += 1;
      } else {
        const occupied = otherSpectators.some((x) => x.seat === targetSeat);
        if (occupied) throw new RoomError(ECustomRoomErr.SEATOCCUPIED);
      }

      m.role = ROLE_SPECTATOR;
      m.group_id = 0;
      m.seat = targetSeat;
      m.ready = true;
      await saveRoom(bus, room);
      logger.info(`[room] SWITCHSEAT id=${room.id} uid=${accountId} -> SPECTATOR seat=${targetSeat}`);
      return { room, moved: m };
    }

    // toRole === ROLE_MEMBER (1): Switch to a team seat
    const targetGroup = toTeam + 1; // groups are ordered 1..NUM_TEAMS, so ordinal -> group id
    if (targetGroup < 1 || targetGroup > roomConfig.geometry(room).teams || toSeat < 0 || toSeat >= perTeamCap(room)) {
      throw new RoomError(ECustomRoomErr.CANNOTSWITCHSEAT);
    }

    // If moving from spectator to member, check room member limit
    if (m.role === ROLE_SPECTATOR) {
      const activeMembers = room.members.filter((x) => x.role !== ROLE_SPECTATOR && x.account_id !== accountId);
      if (activeMembers.length >= (room.max_member_num || DEFAULT_MAX_MEMBERS)) {
        throw new RoomError(ECustomRoomErr.REACHMAXMEMBERS);
      }
    }

    // target seat must be free (ignore the mover so re-clicking its own seat is a harmless no-op)
    const occupied = room.members.some(
      (x) => x.account_id !== accountId && x.role !== ROLE_SPECTATOR && (x.group_id || 1) === targetGroup && x.seat === toSeat);
    if (occupied) throw new RoomError(ECustomRoomErr.SEATOCCUPIED);

    m.role = ROLE_MEMBER;
    m.group_id = targetGroup;
    m.seat = toSeat;
    m.ready = false;
    await saveRoom(bus, room);
    logger.info(`[room] SWITCHSEAT id=${room.id} uid=${accountId} -> team=${targetGroup} seat=${toSeat}`);
    return { room, moved: m };
  });
}

// START: the owner launches the match. Validates owner + WAITING and returns the room (members +
// mode) for the caller to build the per-member handoff. The room + membership are KEPT ALIVE: on
// lobby re-entry after the match each member's client re-queries ROOM/12 (RequestRoomInfo, gated
// on m_CurrentRoomInfo!=null) and re-materializes the room from our RoomInfo answer — deleting it
// made that query fail ("This match doesn't exist" popup + stuck on lobby). During handoff the
// room is INGAME; a failed launch or the owner's post-match return reopens it.
function normalizeMapForMode(room) {
  // FightClub/Gladiadores has a native map enum of 11. Older rooms may retain
  // map_id=1 from the pre-map11 announcement; normalize before any Suss handoff.
  if (Number(room.game_mode) === 43 && Number(room.map_id) !== 11) {
    const previous = room.map_id;
    room.map_id = 11;
    logger.warn(`[room] NORMALIZE_FIGHTCLUB id=${room.id} mode=43 map_id=${previous} -> 11`);
  }
  return room;
}

async function startMatch(ownerId, roomId) {
  const bus = getBus();
  if (!bus) throw new RoomError(ECustomRoomErr.NOROOM);
  ownerId = Number(ownerId); roomId = Number(roomId);
  return withRoomLock(bus, roomId, async () => {
    const room = await loadRoom(bus, roomId);
    if (!room) throw new RoomError(ECustomRoomErr.NOROOM);
    if (room.owner !== ownerId) throw new RoomError(ECustomRoomErr.NOTOWNER);
    if (room.state !== ROOM_STATE.WAITING) throw new RoomError(ECustomRoomErr.ROOMINGAME);
    // Normalize legacy FightClub rooms before the state transition and before RoomStart
    // projects map_id into MatchmakingSussNtf.
    normalizeMapForMode(room);
    validateRoom(room);
    const players = room.members.filter(m => m.role !== ROLE_SPECTATOR);
    if (players.length < (room.game_mode === 1 ? 1 : 2) ||
        (room.game_mode !== 1 && new Set(players.map(m => m.group_id)).size < 2)) {
      throw new RoomError(ECustomRoomErr.NOTENOUGHMEMEBERS);
    }
    // Flip to INGAME: hides the room from RoomList (list() filters WAITING) and makes join() reject
    // with ROOMINGAME(6) while the match is on. reenter() flips it back to WAITING on return.
    room.state = ROOM_STATE.INGAME;
    room.launch_id = require('crypto').randomUUID();
    await saveRoom(bus, room);
    logger.info(`[room] START id=${room.id} owner=${ownerId} members=${room.members.length} map_id=${room.map_id} game_mode=${room.game_mode} -> launch (room INGAME, kept alive)`);
    return { room };
  });
}

// A failed allocator/settings/account lookup must not leave a room permanently INGAME.
// Compare the attempt ID so a delayed failure cannot undo a later launch.
async function cancelStart(roomId, launchId) {
  const bus = getBus();
  if (!bus) return;
  return withRoomLock(bus, roomId, async () => {
    const room = await loadRoom(bus, roomId);
    if (!room || room.launch_id !== launchId || room.state !== ROOM_STATE.INGAME) return;
    room.state = ROOM_STATE.WAITING;
    delete room.launch_id;
    await saveRoom(bus, room);
  });
}

// reenter is called on the ROOM/12 poll — whose SOLE caller is the lobby's OnUIInit on re-entry
// (RequestRoomInfo, gated on m_CurrentRoomInfo!=null), i.e. ALWAYS a post-match return. If the room
// is INGAME (from START), flip it back to WAITING so the host can START again + it re-lists. Returns
// the (possibly reopened) room, or null if gone.
async function reenter(roomId, accountId) {
  const bus = getBus();
  if (!bus) return null;
  roomId = Number(roomId);
  return withRoomLock(bus, roomId, async () => {
    const room = await loadRoom(bus, roomId);
    if (!room) return null;
    if (!room.members.some(m => m.account_id === Number(accountId))) throw new RoomError(ECustomRoomErr.NOTINROOM);
    if (room.state === ROOM_STATE.INGAME && Number(accountId) === room.owner) {
      room.state = ROOM_STATE.WAITING;
      await saveRoom(bus, room);
      logger.info(`[room] REENTER id=${room.id} -> WAITING (match over, room reopened)`);
    }
    return room;
  });
}

async function get(roomId) {
  const bus = getBus();
  return bus ? loadRoom(bus, Number(roomId)) : null;
}

async function roomIdOf(accountId) {
  const bus = getBus();
  if (!bus) return 0;
  return Number(await bus.hget(MEMBERS_KEY, String(accountId)) || 0);
}

// --- wire helpers: presence-routed broadcasts to a room's members -----------

// Encode `obj` as `typeName` and push it to `accountId` under ROOM/`cmd` via gw.push (routed
// to whichever gateway holds that client). Returns nothing; best-effort.
function pushToAccount(accountId, cmd, typeName, obj) {
  const bus = getBus();
  if (!bus) return;
  const T = lookup(typeName);
  const content = T ? Buffer.from(T.encode(T.fromObject(obj)).finish()) : Buffer.alloc(0);
  bus.publishPS('gw.push', 'GatewayPush', {
    target_account_id: Number(accountId), protocol: EProtocol.ROOM, cmd, content
  }).catch((e) => logger.warn(`[room] push uid=${accountId} cmd=${cmd}: ${e.message}`));
}

// Broadcast one message to every member of `room` except `exceptId` (usually the requester,
// who already got a direct reply on its own socket).
function broadcast(room, exceptId, cmd, typeName, obj) {
  for (const m of room.members) {
    if (m.account_id === Number(exceptId)) continue;
    pushToAccount(m.account_id, cmd, typeName, obj);
  }
}

// --- *_NTF builders (each carries the full room_info so recipients full-refresh) ---
function joinNtf(room, joiner) { return { join_player_list: [playerInfo(joiner, room.map_id, room.owner)], room_info: toRoomInfo(room) }; }
function leaveNtf(room, leaver) { return { leaver_info: leaver ? playerInfo(leaver, room.map_id, room.owner) : {}, room_info: toRoomInfo(room) }; }
function kickNtf(room, target) { return { kick_player_info: playerInfo(target, room.map_id, room.owner), room_info: toRoomInfo(room) }; }
function setReadyNtf(room) { return { room_id: room.id, players: room.members.map((m) => playerInfo(m, room.map_id, room.owner)) }; }
function changeAvailableMapsNtf(room, accountId, maps) { return { account_id: Number(accountId), available_maps: maps, room_id: room.id }; }
function dismissNtf(room, leaverId, reason) { return { leaver_id: Number(leaverId), room_id: room.id, reason }; }

// runOp wraps a room op: on a RoomError it puts the ErrCode in MessageNotify.ret and returns
// `onErr` (empty reply); on any other error it logs + returns a generic failure. Keeps the
// handlers to their happy path.
async function runOp(ctx, body, onErr = {}) {
  try {
    return await body();
  } catch (e) {
    if (e instanceof RoomError) { ctx.ret = e.code; return onErr; }
    ctx.logger.error(`[tcp] room op failed: ${e.stack || e}`);
    ctx.ret = ECustomRoomErr.CREATEROOMFAIL;
    return onErr;
  }
}

// handleDisconnect drops a dropped client from its room (LEAVE, or DISMISS if it was the
// owner) and notifies the survivors with reason OFFLINE. Called from the gateway on socket
// close — best-effort, never throws into the socket path.
const DISMISS_OFFLINE = 2; // tcp.ERoom.DismissReason.OFFLINE
async function handleDisconnect(accountId) {
  try {
    const res = await leave(accountId);
    if (!res) return;
    if (res.dismissed) {
      broadcast({ members: res.members }, accountId, ECustomRoom.DISMISS_NTF,
        'tcp.RoomDismissNtf', dismissNtf(res.room, accountId, DISMISS_OFFLINE));
    } else {
      broadcast(res.room, accountId, ECustomRoom.LEAVE_NTF,
        'tcp.RoomLeaveNtf', leaveNtf(res.room, res.leaver));
    }
  } catch (e) {
    logger.warn(`[room] disconnect cleanup uid=${accountId}: ${e.message}`);
  }
}

module.exports = {
  ROOM_STATE,
  ROLE_MEMBER,
  ROLE_SPECTATOR,
  create, list, join, spectate, leave, kick, change, setReady, switchSeat, startMatch, cancelStart, reenter, get, roomIdOf,
  changeAvailableMaps,
  toRoomInfo, toBasicInfo, playerInfo,
  pushToAccount, broadcast,
  joinNtf, leaveNtf, kickNtf, setReadyNtf, changeAvailableMapsNtf, dismissNtf, runOp, handleDisconnect,
  RoomError
};
