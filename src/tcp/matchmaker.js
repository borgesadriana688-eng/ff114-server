'use strict';
const { BR_SEASON, CS_SEASON } = require('../services/rankSeasons');
const { buildSelectedItems } = require('../handlers/_shared');

/**
 * Shared matchmaker (HA / leader-elected).
 *
 * The queue lives in REDIS (hash `mmqueue`: accountId -> {node, mode, joinedAt, party}) so
 * EVERY gateway instance feeds ONE queue. The gateway process only enqueues/cancels
 * here (no local tick); a dedicated matchmaker service (src/servers/matchmaker.js)
 * calls startService() to run the tick: it forms matches, allocates a fleet instance
 * (see fleet.js), and pushes each player's MatchmakingSussNtf to their OWNING gateway
 * via gw.push (routed by presence).
 *
 * HA: you may run MULTIPLE matchmaker replicas. They contend for a Redis lease
 * (`mm:leader`); exactly ONE is the ACTIVE processor at a time and the rest stand by.
 * If the active one dies, the lease expires (MM_LEASE_MS) and a standby takes over �?"
 * no split-brain (the tick is gated on holding the lease) and no SPOF. A slow tick can
 * outlive the lease, so a formed match still claims its players atomically via HDEL,
 * which the takeover leader also respects (claimed players are already off the queue).
 *
 * Tune with MM_MIN_PLAYERS / MM_TIMEOUT_MS / MM_TICK_MS / MM_MATCH_SIZE / MM_LEASE_MS.
 *
 * Solo / Duo / Squad ("Bermuda" panel selection on top of DECOLAR):
 *   mode.group_mode (0=SOLO, 1=DUAL, 2=TRIPLE, 3=QUAD) is part of modeKey �?" queues are
 *   segregated so Solo players never land in a Squad match. When forming a BR match,
 *   we chunk the entries by team_size (1/2/3/4) and assign each player a team, then
 *   propagate the team into the prepare_token AND write match:<id>:group_mode /
 *   match:<id>:team_size to Redis so the Go BR server can adopt per-match team_size
 *   (its default remains BR_TEAM_SIZE env for non-adaptive builds).
 *
 *   Party support ("chamar amigos"): enqueue accepts an optional `party` object
 *   { id, team } �?" every party member shares the same party.id, so the tick keeps
 *   them in one match and stamps the same team on all of them (they land as a
 *   group). Solo enqueue leaves party undefined; the tick falls back to sequential
 *   chunking, matching the pre-party behaviour.
 */

const fightClub = require('./fightClubRouter114');
const crypto = require('crypto');
const logger = require('../logger');
const config = require('../../config/default');
const jwt = require('../utils/jwt');
const { getLocalIp } = require('../utils/address');
const { EProtocol, EMatchmaking } = require('./protocol');
const { lookup } = require('../protocol/protos');
const fleet = require('./fleet');
const battleRoyale = require('./battleRoyaleRouter');
const { getBus } = require('../bus/instance');
const { getRepo } = require('../db/repo');
const { getEffectiveRole, getDisplayBadge, getBadgeFields } = require('../verified');

const MIN_PLAYERS = Number(process.env.MM_MIN_PLAYERS || 2);    // CS/default threshold
const TIMEOUT_MS = Number(process.env.MM_TIMEOUT_MS || 10000);  // CS/default timeout
// BR waits briefly for another account so independently queued Solo players can
// share the SAME match as enemies. This is BR-only: Contra Squad keeps the exact
// MM_MIN_PLAYERS/MM_TIMEOUT_MS behavior that was already working.
const BR_MIN_PLAYERS = Number(process.env.BR_MM_MIN_PLAYERS || 2);
const BR_TIMEOUT_MS = Number(process.env.BR_MM_TIMEOUT_MS || 5000);
const TICK_MS = Number(process.env.MM_TICK_MS || 1000);         // service poll period (Redis-backed queue)
const MATCH_SIZE = Number(process.env.MM_MATCH_SIZE || 50);     // cap players per formed match (floods)
const LEASE_MS = Number(process.env.MM_LEASE_MS || 15000);      // leader lease TTL (failover time upper-bound)
const RENEW_MS = Math.max(1000, Math.floor(LEASE_MS / 3));      // renew the lease well within its TTL
const QUEUE_KEY = 'mmqueue';   // Redis hash: accountId -> JSON { node, mode, joinedAt, party? }
const SEQ_KEY = 'mm:matchseq'; // Redis INCR: globally-unique, monotonic, restart-safe match id
const LOCK_KEY = 'mm:leader';  // Redis lease: the ACTIVE matchmaker holds this (leader election)

// LAN fallback for the game-server address handed to clients (fleet / MATCH_PUBLIC_HOST
// override it in production so the client never receives a container-internal IP).
let host = '127.0.0.1';
getLocalIp().then((ip) => { if (ip) host = ip; }).catch(() => {});

// Include group_mode so Solo/Duo/Squad queues never mix. Older records without
// group_mode default to 0 (Solo) �?" matches the historical behaviour.
const modeKey = (m) => `${m.match_mode}:${m.game_mode}:${m.map_id}:${m.difficulty || 0}:${m.group_mode || 0}`;

// team_size derived from GroupMode: SOLO=1, DUAL=2, TRIPLE=3, QUAD=4.
// Values outside {0,1,2,3} collapse to 1 (safest) to mirror the BR-side clamp.
function teamSizeFor(mode) {
  const gm = Number((mode && mode.group_mode) || 0);
  if (gm === 1) return 2;
  if (gm === 2) return 3;
  if (gm === 3) return 4;
  return 1;
}

function staticAddr() {
  const matchHost = (config.domains && config.domains.match) || host;
  return `${matchHost}:${(config.protocol && config.protocol.gameServerPort) || '10100'}`;
}

// --- gateway-facing API: write the SHARED queue (no local tick) -------------

// enqueue(account, gateway, mode [, party])
//   party (optional): { id: string, team: number(1..) }
//   When present, the tick keeps all entries with the same party.id in the same match
//   and stamps party.team on their prepare_token so they spawn on the same BR team.
async function enqueue(account, _gateway, mode, party) {
  const accountId = account.uid || account.account_id;
  const bus = getBus();
  if (!bus || !accountId) throw new Error('matchmaking unavailable');
  const entry = { node: config.nodeId, mode, joinedAt: Date.now() };
  if (party && party.id) entry.party = { id: String(party.id), team: Number(party.team) || 0 };
  // START_NTF is only a success after this write succeeds. The handler maps a
  // failed write to the native matchmaking error rather than a phantom queue.
  await bus.hset(QUEUE_KEY, accountId, JSON.stringify(entry));
  logger.info(`[mm] enqueue uid=${accountId} mode=${modeKey(mode)}${entry.party ? ` party=${entry.party.id}` : ''}`);
}

async function cancel(accountId) {
  const bus = getBus();
  if (!bus || !accountId) throw new Error('matchmaking unavailable');
  await bus.hdel(QUEUE_KEY, accountId);
}

// One Redis command makes the entire party visible to the matchmaker at once.
// A sequence of per-member HSETs can be observed half-written by its next tick.
async function enqueueParty(accounts, mode, partyId) {
  const bus = getBus();
  if (!bus || !bus.pub) throw new Error('matchmaking unavailable');
  const joinedAt = Date.now();
  const values = {};
  for (const account of accounts) {
    const id = account.uid || account.account_id;
    values[id] = JSON.stringify({ node: config.nodeId, mode, joinedAt,
      party: { id: String(partyId), team: 0 } });
  }
  await bus.pub.hset(QUEUE_KEY, values);
}

async function cancelParty(ids) {
  const bus = getBus();
  if (!bus) throw new Error('matchmaking unavailable');
  await bus.hdel(QUEUE_KEY, ...ids);
}

function selectMatchEntries(entries, limit) {
  const units = new Map();
  for (const e of entries) {
    const key = e.party?.id ? `party:${e.party.id}` : `solo:${e.accountId}`;
    if (!units.has(key)) units.set(key, []);
    units.get(key).push(e);
  }
  const selected = [];
  for (const party of units.values()) {
    if (selected.length + party.length <= limit) selected.push(...party);
  }
  return selected;
}

async function queueSize() {
  const bus = getBus();
  return bus ? bus.hlen(QUEUE_KEY) : 0;
}

// Build the prepare_token: an HS256 JWT carrying the player's identity and selected
// cosmetics so the (separate-process) Go match-server can build cmd 101 PLAYER_JOIN
// without sharing our account DB. Verified there with the same MATCH_JWT_SECRET.
//
// V18: injeta rank_cs / rank_br a partir das colunas de accounts.db. O motor lA�
// pelo Claims (token/jwt.go) e popula PlayerInfo. Se RANKED_MODE=0 no ambiente
// do MATCHMAKER, ranked=false Ac enviado (o motor ainda calcula RP interno mas
// o settlement ignora). Se as colunas de rank ainda nA�o migraram (setup antigo),
// os valores caem em 0/Unranked automaticamente �?" sem erro.
function buildPrepareToken(account, matchId, team = 0, mode = null) {
  const acc = account || {};
  // Use the same normalized selection as login/profile. Panel-granted emotes
  // may be a flat list; reading only emotes.emotes silently erased them in-match.
  const sel = buildSelectedItems(acc);
  const selectedMatchMode = Number(mode && mode.match_mode) || 0;
  const rankedEnabled = process.env.RANKED_MODE !== '0' && process.env.RANKED_MODE !== 'false';
  // Exclusivo do BR ranqueado: match_mode=2. CS (inclusive game_mode=15)
  // e qualquer modo legado 6 permanecem estritamente casuais.
  const selectedGameMode = Number(mode && mode.game_mode) || 0;
  const selectedMapID = Number(mode && mode.map_id) || 0;
  const rankedMode = rankedEnabled && (
    (selectedGameMode === 1 && selectedMatchMode === 2) ||
    (selectedGameMode === 15 && selectedMatchMode === 6)
  );
  const claims = {
    aid: acc.uid || acc.account_id || 0,
    name: acc.nickname || 'Player',
    region: acc.region || '',
    role: getEffectiveRole(acc),
    // Signed native profile selection; 0/0 explicitly means unequipped.
    badge_info: getDisplayBadge(acc),
    ep_badge_id: getBadgeFields(acc).badge_id,
    ep_badge_count: getBadgeFields(acc).badge_cnt,
    mid: matchId,
    // team: the custom-room team the host arranged (group_id 1 or 2). 0 = "server chooses" �?" the
    // matchmaker/queue path passes nothing, so the match server keeps its balance-fill. A room passes
    // the member's group_id so the match faction (entity-id hibyte + FACTION_ID) is deterministic.
    // For BR queued matches we DO stamp a team now (chunked by team_size), so Duo/Squad players end
    // up on the same team; Solo gets a unique team number per account (and the Go BR side enforces it again).
    team,
    // The cmd-440 header is not stable across the 1.70 client variants. Keep the
    // selection in the signed prepare_token so the UDP runtime can classify the
    // match from authenticated data instead of heuristic byte offsets.
    game_mode: selectedGameMode,
    map_id: selectedMapID,
    group_mode: Number(mode && mode.group_mode) || 0,
    ranked: rankedMode,
    rank_cs: {
      tier:   acc.cs_rank_tier   | 0,
      rp:     acc.cs_rank_rp     | 0,
      season: CS_SEASON,
      star: acc.cs_rank_star | 0 || acc.cs_rank_rp | 0,
      protect: acc.cs_rank_protect | 0,
      streak: acc.cs_rank_streak | 0
    },
    rank_br: {
      tier:   acc.br_rank_tier   | 0,
      rp:     acc.br_rank_rp     | 0,
      season: BR_SEASON
    },
    show: {
      weapon_skins: Array.isArray(sel.slots) ? [...new Set(sel.slots.filter(id => Number(id)>=907000000 && Number(id)<908000000))] : [],
      collection_actions: Array.isArray(sel.collection_actions) ? sel.collection_actions : [],
      super_emote: Number(sel.super_emote) || 0,
      game_bag: Number(sel.game_bag_show) || 0,
      avatar: sel.avatar_id || 0,
      color: sel.skin_color || 0,
      head: sel.head_pic || 0,
      banner: sel.banner_id || 0,
      clothes: Array.isArray(sel.clothes) ? sel.clothes : [],
      slots: Array.isArray(sel.slots) ? sel.slots : [],
      emotes: sel.emotes && Array.isArray(sel.emotes.emotes)
        ? sel.emotes.emotes.map((e) => e.emote_id)
        : [],
      // Showcase items (selected_items.shows) �?" the client buckets these by CollectionSubType into
      // BaseProfileInfo.Shows; Shows[7] (weapon) is the DISPLAY weapon the post-match result screen +
      // the lobby/profile player-card render. Without it the result avatar falls back to a default gun.
      shows: Array.isArray(sel.shows) ? sel.shows : []
    }
  };
  const token = jwt.sign(claims, config.match.jwtSecret, { expiresInSec: config.match.jwtTtlSec });
  logger.info(`[mm] build_prepare_token aid=${claims.aid} mid=${matchId} team=${team} game_mode=${claims.game_mode} map_id=${claims.map_id} ranked=${rankedMode} cs_tier=${claims.rank_cs.tier} cs_rp=${claims.rank_cs.rp} br_tier=${claims.rank_br.tier} br_rp=${claims.rank_br.rp}`);
  return token;
}

// --- matchmaker SERVICE: leader-elected processor of the shared queue --------

let timer = null;       // form-loop timer (runs only while we hold the lease)
let leaseTimer = null;  // leadership loop (acquire/renew the lease)
let ticking = false;
let isLeader = false;
let leaseToken = null;  // this replica's unique lease token (proves ownership on renew/release)

function startService() {
  if (timer) return;
  // Unique per PROCESS so two replicas can never collide on the same token.
  leaseToken = `${config.nodeId}#${process.pid}#${crypto.randomBytes(6).toString('hex')}`;
  leaseTimer = setInterval(() => { leadership().catch((e) => logger.error(`[mm] leadership: ${e.message}`)); }, RENEW_MS);
  leadership().catch(() => {}); // try to become leader immediately (a lone replica shouldn't wait a full period)
  timer = setInterval(() => { tick().catch((e) => logger.error(`[mm] tick: ${e.message}`)); }, TICK_MS);
  logger.info(`[mm] service up (tick=${TICK_MS}ms lease=${LEASE_MS}ms min=${MIN_PLAYERS} timeout=${TIMEOUT_MS}ms br_min=${BR_MIN_PLAYERS} br_timeout=${BR_TIMEOUT_MS}ms) token=${leaseToken}`);
}

// stopService relinquishes the lease (so a standby takes over INSTANTLY on graceful
// shutdown instead of waiting out the TTL) and stops the loops. Best-effort.
async function stopService() {
  if (leaseTimer) { clearInterval(leaseTimer); leaseTimer = null; }
  if (timer) { clearInterval(timer); timer = null; }
  const bus = getBus();
  if (isLeader && bus && leaseToken) {
    try { await bus.releaseLock(LOCK_KEY, leaseToken); logger.info('[mm] released leadership'); } catch (_) { /* ignore */ }
  }
  isLeader = false;
}

// leadership acquires (as a standby) or renews (as the leader) the Redis lease. Losing a
// renew (missed heartbeat / clock stall past the TTL) demotes us to standby, so at most one
// replica ever forms matches.
async function leadership() {
  const bus = getBus();
  if (!bus) return;
  if (isLeader) {
    if (await bus.renewLock(LOCK_KEY, leaseToken, LEASE_MS)) return;
    isLeader = false;
    logger.warn('[mm] LOST leadership (lease not renewed) �?" standby');
  }
  if (await bus.acquireLock(LOCK_KEY, leaseToken, LEASE_MS)) {
    isLeader = true;
    logger.info('[mm] ACQUIRED leadership �?" this replica is now the active matchmaker');
  }
}

async function tick() {
  if (!isLeader) return; // only the lease holder forms matches (no split-brain)
  if (ticking) return; // never overlap �?" a slow tick must not let the next re-form the same players
  const bus = getBus();
  if (!bus) return;
  ticking = true;
  try {
    const raw = await bus.hgetall(QUEUE_KEY);
    const ids = Object.keys(raw || {});
    if (!ids.length) return;
    const now = Date.now();
    const groups = new Map();
    for (const id of ids) {
      let e;
      try { e = JSON.parse(raw[id]); } catch (_) { continue; }
      e.accountId = Number(id);
      const k = modeKey(e.mode);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(e);
    }
    for (const entries of groups.values()) {
      entries.sort((a, b) => a.joinedAt - b.joinedAt); // oldest first (fairness)
      const isBattleRoyale = battleRoyale.isBattleRoyale(entries[0] && entries[0].mode);
      const isFC = fightClub.isFightClub(entries[0]?.mode);
      const minPlayers = isFC ? 2 * fightClub.teamSize(entries[0].mode) : (isBattleRoyale ? BR_MIN_PLAYERS : MIN_PLAYERS);
      const timeoutMs = isBattleRoyale ? BR_TIMEOUT_MS : TIMEOUT_MS;
      const enough = entries.length >= minPlayers;
      const timedOut = entries.some((e) => now - e.joinedAt >= timeoutMs);
      if (enough || timedOut) {
        const selected = isFC ? fightClub.plan(entries).entries : selectMatchEntries(entries, MATCH_SIZE);
        if (selected.length) await formMatch(selected);
      }
    }
  } finally {
    ticking = false;
  }
}

// assignTeams computes { entry.accountId -> teamNumber } for a BR match by
// keeping party mates together and chunking the rest by team_size. Non-BR
// matches keep team=0 (server balance-fills, as before).
//
// Rules:
//   - Same party.id => same team, using party.team if set, else auto-assigned.
//   - Solo players fill up remaining team slots, respecting team_size.
//   - Solo mode (team_size=1) still assigns team=slotIndex+1 so entity-ids differ
//     (BR-side entityID hibyte encodes team; distinct hibytes = "everyone is
//     an enemy of everyone").
function assignTeams(entries, isBR, teamSize) {
  const out = new Map();
  if (!isBR) { for (const e of entries) out.set(e.accountId, 0); return out; }

  // SOLO is absolute: every account is its own one-man team, even when the
  // accounts were queued from the same lobby/party. The previous party-first
  // branch preserved party.team and made two Solo accounts appear as friends.
  // Duo/Squad are the only modes where party membership is allowed to group
  // players on the same BR team.
  if (teamSize <= 1) {
    let team = 1;
    for (const e of entries) out.set(e.accountId, team++);
    return out;
  }

  // 1) Party groupings first. Preserve the party's chosen team when provided;
  //    otherwise the party takes the next free team number.
  const partyTeam = new Map(); // partyId -> teamNumber
  const teamFill = new Map();  // teamNumber -> current count
  let nextTeam = 1;
  const takenTeams = new Set();

  for (const e of entries) {
    const pid = e.party && e.party.id;
    if (!pid) continue;
    if (partyTeam.has(pid)) continue;
    const desired = Number(e.party.team) || 0;
    if (desired && !takenTeams.has(desired)) {
      partyTeam.set(pid, desired);
      takenTeams.add(desired);
    } else {
      while (takenTeams.has(nextTeam)) nextTeam += 1;
      partyTeam.set(pid, nextTeam);
      takenTeams.add(nextTeam);
      nextTeam += 1;
    }
  }
  for (const t of takenTeams) teamFill.set(t, 0);

  // 2) Place party members.
  for (const e of entries) {
    const pid = e.party && e.party.id;
    if (!pid) continue;
    const t = partyTeam.get(pid);
    out.set(e.accountId, t);
    teamFill.set(t, (teamFill.get(t) || 0) + 1);
  }

  // 3) Fill remaining solos into partially-filled teams first, then new teams.
  //    In SOLO (team_size=1) every solo gets a fresh team number.
  const solos = entries.filter((e) => !(e.party && e.party.id));
  for (const e of solos) {
    if (teamSize <= 1) {
      while (takenTeams.has(nextTeam)) nextTeam += 1;
      out.set(e.accountId, nextTeam);
      takenTeams.add(nextTeam);
      nextTeam += 1;
      continue;
    }
    // Prefer a team with room (< teamSize).
    let target = 0;
    for (const [t, n] of teamFill.entries()) if (n < teamSize) { target = t; break; }
    if (!target) {
      while (takenTeams.has(nextTeam)) nextTeam += 1;
      target = nextTeam;
      takenTeams.add(target);
      teamFill.set(target, 0);
      nextTeam += 1;
    }
    out.set(e.accountId, target);
    teamFill.set(target, (teamFill.get(target) || 0) + 1);
  }
  return out;
}

async function formMatch(entries) {
  const bus = getBus();
  const matchId = await bus.incr(SEQ_KEY);
  const mode = entries[0].mode;
  const isBattleRoyale = battleRoyale.isBattleRoyale(mode);
  const teamSize = teamSizeFor(mode);
  const groupMode = Number(mode.group_mode || 0);
  // Native FightClub has a dedicated runtime and its own GRI/shop protocol.
  const isFightClub = Number(mode.game_mode) === 43;
  const isCSRanked = Number(mode.game_mode) === 15 && Number(mode.match_mode) === 6;
  const rankedHost = process.env.CS_RANKED_PUBLIC_HOST || process.env.MATCH_PUBLIC_HOST || ((config.domains && config.domains.match) || host);
  const rankedPort = process.env.CS_RANKED_PORT || '10101';
  const serverAddr = isFightClub ? fightClub.serverAddr(rankedHost)
    : (isBattleRoyale ? battleRoyale.serverAddr()
      : (isCSRanked ? `${rankedHost}:${rankedPort}` : (fleet.pickServer() || staticAddr())));
  const secret = '00112233445566778899aabbccddeeff'; // hex; client does HexStringToByte()
  const ids = entries.map((e) => e.accountId);
  await bus.hdel(QUEUE_KEY, ...ids); // claim: remove from the shared queue so no other tick re-forms
  logger.info(`[mm] MATCH #${matchId} mode=${modeKey(mode)} group=${groupMode} team_size=${teamSize} players=[${ids.join(',')}] -> ${serverAddr}`);

  // Publish per-match team_size / group_mode so the Go BR server can pick it up
  // (best-effort; the BR server may still fall back to its BR_TEAM_SIZE env if
  // this consumer isn't wired yet �?" no regression, just no per-match override).
  const teamByAccount = isFightClub ? fightClub.plan(entries).teams : assignTeams(entries, isBattleRoyale, teamSize);
  if (isBattleRoyale) {
    try {
      const humanTeams = {};
      for (const team of teamByAccount.values()) humanTeams[team] = (humanTeams[team] || 0) + 1;
      await bus.setKey(`match:${matchId}:human_teams`, JSON.stringify(humanTeams), 3600);
      await bus.setKey(`match:${matchId}:group_mode`, String(groupMode), 3600);
      await bus.setKey(`match:${matchId}:team_size`, String(teamSize), 3600);
      await bus.setKey(`match:${matchId}:game_mode`, String(Number(mode.game_mode) || 1), 3600);
      await bus.setKey(`match:${matchId}:match_mode`, String(Number(mode.match_mode) || 1), 3600);
      await bus.setKey(`match:${matchId}:ranked`, String(Number(mode.match_mode) === 2 ? 1 : 0), 3600);
    } catch (e) {
      logger.warn(`[mm] publish group_mode match=${matchId}: ${e.message}`);
    }
  }

  const Suss = lookup('MatchmakingSussNtf');
  for (const e of entries) {
    // Skip a player who disconnected while queued (presence gone) �?" they were already
    // removed from the queue above; nothing to push.
    if (!(await bus.getNode(e.accountId))) { logger.info(`[mm] skip offline uid=${e.accountId}`); continue; }
    const account = await getRepo().getById(e.accountId);
    if (!account) { logger.warn(`[mm] uid=${e.accountId} not found �?" skip`); continue; }
    const team = teamByAccount.get(e.accountId) || 0;
    const prepareToken = buildPrepareToken(account, matchId, team, mode);
    const content = Suss ? Buffer.from(Suss.encode(Suss.fromObject({
      match_id: matchId,
      server_addr: serverAddr,
      secret,
      prepare_token: prepareToken,
      sleep_ms: 1,
      map_id: mode.map_id,
      layer_id: battleRoyale.mapLayerId(mode),
      game_mode: mode.game_mode,
      // BR preserves the player's selection: CASUAL(1) or RANKING(2).
      // FightClub is custom/casual and uses match_mode 1 on the dedicated runtime.
      // CS stays on the already-proven CSRANKING(6) branch.
      match_mode: isBattleRoyale ? (Number(mode.match_mode) || 1) : (isCSRanked ? 6 : 1),
      // group_mode is now the player's actual choice (Solo/Duo/Squad). The
      // BR client uses it to render the party/team indicator; CS legacy path
      // still passes undefined to keep byte-for-byte compatibility.
      group_mode: (isBattleRoyale || isFightClub) ? groupMode : undefined,
      difficulty: mode.difficulty || 0,
      level_visual_style: 0,
      use_cache: false,
      first_login: false
    })).finish()) : Buffer.alloc(0);
    // Push the SussNtf to whichever gateway holds this player (gw.push, presence-routed).
    await bus.publishPS('gw.push', 'GatewayPush', {
      target_account_id: e.accountId,
      protocol: EProtocol.MATCHMAKING,
      cmd: EMatchmaking.MATCHMAKINGSUSS_NTF,
      content
    });
  }
}

// nextMatchId mints a globally-unique, restart-safe match id (shared counter with the
// matchmaker, so room matches and queued matches never collide).
async function nextMatchId() { const bus = getBus(); return bus ? bus.incr(SEQ_KEY) : 0; }

// buildPrepareToken / staticAddr / nextMatchId are exported so the custom-room START handoff
// (src/tcp/handlers/RoomStart.js) reuses the SAME match machinery (token + fleet addr + id) the
// matchmaker uses �?" it just pushes the SussNtf under the ROOM protocol to the room's members
// instead of pulling from the shared queue.
module.exports = { enqueue, enqueueParty, cancel, cancelParty, selectMatchEntries, assignTeams, queueSize, startService, stopService, buildPrepareToken, staticAddr, nextMatchId };
