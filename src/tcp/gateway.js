'use strict';

/**
 * FF 1.70 dual TCP gateway.
 *
 * The 1.70 client opens TWO independent ServiceConnectionHandler sockets:
 *   - lobby/notification service -> notification_channel (default 10300)
 *   - chat service               -> chat_addr            (default 10200)
 *
 * Both services use the same AUTH/HEARTBEAT/application framing, but they must
 * keep independent sessions. Reusing one uid->socket map makes the second
 * (chat) login destroy the first (lobby) socket, which is why the old V9 chat
 * implementation never became stable even though EProtocol.CHANNEL handlers
 * existed.
 */

const net = require('net');
const config = require('../../config/default');
const logger = require('../logger');
const { getRepo } = require('../db/repo');
const authStore = require('../db/authStore');
const { lookup } = require('../protocol/protos');
const { CMD, isHeartbeat, decrypt, parseClientFrames, encodeServerFrame } = require('./framing');
const tcpRouter = require('./router');
const matchmaker = require('./matchmaker');
const rooms = require('./rooms');
const groups = require('./groups');
const channels = require('./channels');
const { getBus } = require('../bus/instance');
const { Bus } = require('../bus');
const { EProtocol, EStats } = require('./protocol');

const SERVICE = Object.freeze({ LOBBY: 'lobby', CHAT: 'chat' });
const sessionPools = Object.freeze({
  [SERVICE.LOBBY]: new Map(),
  [SERVICE.CHAT]: new Map()
});

// Backward-compatible alias used by lobby/group/room code.
const sessions = sessionPools[SERVICE.LOBBY];
const chatSessions = sessionPools[SERVICE.CHAT];
const facades = new Map();

const PRESENCE_TTL_SEC = 45;
const PRESENCE_REFRESH_MS = 20000;
let presenceTimer = null;
let subscriptionsStarted = false;

function normalizeService(value) {
  return value === SERVICE.CHAT ? SERVICE.CHAT : SERVICE.LOBBY;
}
function poolFor(service) { return sessionPools[normalizeService(service)]; }
function tag(service) { return service === SERVICE.CHAT ? 'chat-tcp' : 'tcp'; }
function serviceForProtocol(protocol) {
  const p = Number(protocol || 0);
  // tcp.EProtocol.CHANNEL=18 and tcp.EProtocol.CHAT=30 belong to the dedicated
  // ChatServiceConnectionHandler. Everything else belongs to the lobby socket.
  return p === 18 || p === 30 ? SERVICE.CHAT : SERVICE.LOBBY;
}

function markOnline(uid) {
  const bus = getBus();
  if (bus) bus.setPresence(uid, PRESENCE_TTL_SEC).catch((e) => logger.warn(`[tcp] presence set uid=${uid}: ${e.message}`));
}
function markOffline(uid) {
  const bus = getBus();
  if (bus) bus.clearPresence(uid).catch((e) => logger.warn(`[tcp] presence clear uid=${uid}: ${e.message}`));
}

async function isBanned(account) {
  if (!config.auth || !config.auth.enforceBans || !account) return false;
  if (account.banned === true) return true;
  if (!authStore.isEnabled() || !account.open_id) return false;
  try {
    const a = await authStore.accountByOpenId(account.open_id);
    return !!(a && (a.banned === true || a.authorized === false));
  } catch (e) {
    logger.warn(`[tcp] ban check uid=${account.uid}: ${e.message}`);
    return false;
  }
}

function register(entry, service) {
  const pool = poolFor(service);
  const prev = pool.get(entry.account.uid);
  if (prev && prev.socket !== entry.socket) {
    try { prev.socket.destroy(); } catch (e) { /* ignore */ }
  }
  pool.set(entry.account.uid, entry);
}

function scheduleWorldChatJoin(entry) {
  if (!entry || entry.service !== SERVICE.CHAT) return;
  const uid = Number(entry.account && entry.account.uid || 0);
  if (!uid) return;
  const channelId = channels.worldId();
  channels.join(uid, 5, channelId); // EChannel.ChannelType.WORLD

  // Let the client's AUTH ack raise ChatServiceConnectionHandler.OnConnected
  // before delivering the world-channel notification.
  const timer = setTimeout(() => {
    const current = chatSessions.get(uid);
    if (!current || current.socket !== entry.socket || entry.socket.destroyed) return;
    const sent = notifyIn(
      SERVICE.CHAT,
      uid,
      18, // EProtocol.CHANNEL
      5,  // EChannel.JOIN_WORLD_CHAN_NTF
      'JoinWorldChanNtf',
      channels.worldJoinPayload(channelId),
      0
    );
    logger.info(`[chat-tcp] world auto-join uid=${uid} channel=${channelId} notified=${sent}`);
  }, 150);
  if (timer.unref) timer.unref();
}

function gatewayFacade(service) {
  service = normalizeService(service);
  if (facades.has(service)) return facades.get(service);
  const api = {
    service,
    sessions: poolFor(service),
    lobbySessions: sessions,
    chatSessions,
    // Route by base protocol even when a handler is running on one specific
    // service. This prevents a malformed cross-service request from pushing a
    // lobby notification through the chat socket (or the reverse).
    notify(accountId, protocol, cmd, typeName, obj, ret) {
      return notify(accountId, protocol, cmd, typeName, obj, ret);
    },
    notifyRaw(accountId, protocol, cmd, content, ret) {
      return notifyRaw(accountId, protocol, cmd, content, ret);
    },
    push(accountId, cmd, typeName, obj) { return pushIn(service, accountId, cmd, typeName, obj); },
    pushRaw(accountId, cmd, bytes) { return pushRawIn(service, accountId, cmd, bytes); },
    kick,
    isOnline(accountId) { return poolFor(service).has(Number(accountId)); },
    onlineCount() { return poolFor(service).size; }
  };
  facades.set(service, api);
  return api;
}

function handleConnection(socket, service) {
  service = normalizeService(service);
  const pool = poolFor(service);
  const logTag = tag(service);
  const peer = `${socket.remoteAddress}:${socket.remotePort}`;
  socket.setNoDelay(true);
  logger.info(`[${logTag}] connection from ${peer}`);

  let buf = Buffer.alloc(0);
  let entry = null;
  let queue = Promise.resolve();

  socket.on('data', (chunk) => {
    queue = queue
      .then(async () => {
        buf = Buffer.concat([buf, chunk]);
        let parsed;
        try {
          parsed = parseClientFrames(buf, { authFormat: config.protocol.tcpAuthFormat });
        } catch (err) {
          logger.error(`[${logTag}] frame parse error from ${peer}: ${err.message}`);
          socket.destroy();
          return;
        }
        buf = parsed.rest;
        for (const f of parsed.frames) {
          if (socket.destroyed) break;
          try {
            entry = (await handleFrame(socket, f, entry, peer, service)) || entry;
          } catch (err) {
            logger.error(`[${logTag}] handler error (cmd=${f.cmd}) from ${peer}: ${err.stack || err}`);
          }
        }
      })
      .catch((err) => logger.error(`[${logTag}] data processing error ${peer}: ${err.stack || err}`));
  });

  socket.on('close', () => {
    if (entry && pool.get(entry.account.uid) && pool.get(entry.account.uid).socket === socket) {
      pool.delete(entry.account.uid);

      if (service === SERVICE.CHAT) {
        // Chat lifecycle is independent. Never dissolve a lobby group because
        // the dedicated chat socket briefly reconnects.
        channels.leaveAll(entry.account.uid);
      } else {
        matchmaker.cancel(entry.account.uid)
          .catch(err => logger.warn(`[mm] disconnect cleanup uid=${entry.account.uid}: ${err.message}`));
        rooms.handleDisconnect(entry.account.uid);
        // The current group module owns the leave/dismiss notification flow.
        // Pass the lobby facade so survivors receive it on the notification socket.
        groups.handleDisconnect(entry.account.uid, gatewayFacade(SERVICE.LOBBY));
        markOffline(entry.account.uid);
      }
      logger.info(`[${logTag}] disconnected uid=${entry.account.uid} (${peer})`);
    } else {
      logger.info(`[${logTag}] disconnected ${entry ? 'uid=' + entry.account.uid + ' (stale) ' : '(unauth) '}${peer}`);
    }
  });
  socket.on('error', (e) => logger.warn(`[${logTag}] socket error ${peer}: ${e.code}`));
}

async function handleFrame(socket, f, entry, peer, service) {
  const logTag = tag(service);
  if (isHeartbeat(f.cmd)) {
    socket.write(encodeServerFrame(f.cmd));
    if (entry) entry.lastSeen = Date.now();
    return;
  }

  if (f.cmd === CMD.AUTH) {
    let token = null;
    let account = null;

    if (!f.payload || f.payload.length === 0) {
      logger.warn(`[${logTag}] ${peer}: empty auth token -> closing`);
      socket.destroy();
      return;
    } else {
      try {
        token = decrypt(f.payload).toString('utf8');
      } catch (err) {
        const rawStr = f.payload ? f.payload.toString('utf8') : '';
        if (/^[0-9a-f]{32,64}$/i.test(rawStr)) {
          token = rawStr;
          logger.info(`[${logTag}] ${peer}: auth payload received as plaintext token`);
        } else {
          logger.warn(`[${logTag}] ${peer}: auth payload decrypt failed (len=${f.payload.length}) -> closing`);
          socket.destroy();
          return;
        }
      }
      account = token ? await getRepo().getByToken(token) : null;
    }
    if (!account) {
      logger.warn(`[${logTag}] ${peer}: unknown/expired token -> closing`);
      socket.destroy();
      return;
    }
    if (f.accountId !== undefined &&
        (f.accountId !== String(account.uid) || f.kts !== Number(account.token_created_at))) {
      logger.warn(`[${logTag}] ${peer}: auth account/kts mismatch -> closing`);
      socket.destroy();
      return;
    }
    if (await isBanned(account)) {
      logger.warn(`[${logTag}] ${peer}: banned account uid=${account.uid} -> kick+close`);
      try { socket.write(encodeServerFrame(CMD.KICK, Buffer.from([0]))); } catch (e) { /* ignore */ }
      setTimeout(() => { try { socket.destroy(); } catch (e) { /* ignore */ } }, 100);
      return;
    }
    const newEntry = { socket, account, region: f.region, lastSeen: Date.now(), service };
    register(newEntry, service);
    if (service === SERVICE.LOBBY) {
      markOnline(account.uid);
      const bus = getBus();
      if (bus) {
        bus.getKey(`pending_match_stats:${account.uid}`).then((raw) => {
          if (raw) {
            const buf = Buffer.from(raw, 'base64');
            notifyRawIn(SERVICE.LOBBY, account.uid, EProtocol.STATS, EStats.MATCHSTATS_NTF, buf);
            logger.info(`[${logTag}] delivered pending MATCHSTATS_NTF to uid=${account.uid} (${buf.length}B)`);
            bus.delKey(`pending_match_stats:${account.uid}`).catch(() => {});
          }
        }).catch((e) => logger.warn(`[${logTag}] pending stats error uid=${account.uid}: ${e.message}`));
      }
    }
    // ServiceConnectionHandler.OnServerConfirmed is registered for cmd 1.
    // Cmd 2 is consumed by TCPSession2 and never confirms the OB50 service.
    socket.write(encodeServerFrame(f.accountId !== undefined ? CMD.AUTH : CMD.HEARTBEAT));
    logger.info(`[${logTag}] authenticated uid=${account.uid} nickname="${account.nickname || ''}" region=${f.region} (${peer})`);
    if (service === SERVICE.CHAT) scheduleWorldChatJoin(newEntry);
    return newEntry;
  }

  if (!entry) {
    logger.warn(`[${logTag}] ${peer}: app msg cmd=${f.cmd} before auth -> ignoring`);
    return;
  }
  entry.lastSeen = Date.now();
  const payload = f.payload ? Buffer.from(f.payload) : null;
  handleApp(socket, entry, f.cmd, payload, service).catch(
    (err) => logger.error(`[${logTag}] ${peer}: app handling failed: ${err.stack || err}`));
}

async function handleApp(socket, entry, protocol, payload, service) {
  const logTag = tag(service);
  const expectedService = serviceForProtocol(protocol);
  if (expectedService !== service) {
    logger.warn(`[${logTag}] uid=${entry.account.uid} protocol=${protocol}: expected ${expectedService} socket; request ignored`);
    return;
  }
  let reqBytes;
  try {
    reqBytes = payload && payload.length > 0 ? decrypt(payload) : Buffer.alloc(0);
  } catch (e) {
    logger.warn(`[${logTag}] uid=${entry.account.uid} protocol=${protocol}: payload decrypt failed`);
    return;
  }

  const ProtoReq = lookup('ProtoReq');
  let preq;
  try {
    preq = ProtoReq.toObject(ProtoReq.decode(reqBytes), { longs: Number, enums: Number, bytes: Buffer, defaults: true });
  } catch (e) {
    logger.warn(`[${logTag}] uid=${entry.account.uid} protocol=${protocol}: ProtoReq decode failed`);
    return;
  }

  const subcmd = preq.cmd;
  const ctx = {
    account: entry.account,
    protocol,
    subcmd,
    reqData: Buffer.isBuffer(preq.data) ? preq.data : Buffer.alloc(0),
    region: entry.region,
    service,
    logger,
    gateway: gatewayFacade(service)
  };

  const result = await tcpRouter.dispatch(ctx);
  if (!result) {
    logger.info(`[${logTag}] uid=${entry.account.uid} unrouted protocol=${protocol} subcmd=${subcmd} (${reqBytes.length}B)`);
    return;
  }
  if (result.noReply) return;

  let content = Buffer.alloc(0);
  if (result.resType) {
    const T = lookup(result.resType);
    if (T) content = Buffer.from(T.encode(T.fromObject(result.resObj)).finish());
  }
  const resCmd = result.resCmd != null ? result.resCmd : subcmd;
  sendNotify(socket, entry.account.uid, protocol, result.ret || 0, resCmd, content);
  logger.info(`[${logTag}] uid=${entry.account.uid} -> ${result.resType || 'MessageNotify'} ` +
    `(protocol=${protocol} cmd=${resCmd} ret=${result.ret || 0}, ${content.length}B)`);
  // GROUP/CREATE wire trace: useful when comparing the exact protobuf response
  // with the 1.70 client. It logs only the inner GroupInfo payload.
  if (Number(protocol) === 5 && Number(resCmd) === 1) {
    logger.info(`[group-wire] uid=${entry.account.uid} CREATE_RES_HEX=${content.toString('hex')}`);
  }
}

function sendNotify(socket, accountId, protocol, ret, cmd, content) {
  const MessageNotify = lookup('MessageNotify');
  const bytes = MessageNotify.encode(MessageNotify.fromObject({
    account_id: accountId,
    protocol,
    ret,
    cmd,
    content: content || Buffer.alloc(0)
  })).finish();
  socket.write(encodeServerFrame(protocol, Buffer.from(bytes)));
}

function pushRawIn(service, accountId, cmd, plaintextBuf) {
  const entry = poolFor(service).get(Number(accountId));
  if (!entry) return false;
  entry.socket.write(encodeServerFrame(cmd, plaintextBuf || Buffer.alloc(0)));
  return true;
}

function notifyIn(service, accountId, protocol, cmd, typeName, obj, ret) {
  const entry = poolFor(service).get(Number(accountId));
  if (!entry) return false;
  let content = Buffer.alloc(0);
  if (typeName) {
    const T = lookup(typeName);
    if (!T) {
      logger.warn(`[${tag(service)}] notify unknown proto type=${typeName}`);
      return false;
    }
    content = Buffer.from(T.encode(T.fromObject(obj || {})).finish());
  }
  sendNotify(entry.socket, Number(accountId), protocol, ret || 0, cmd, content);
  return true;
}

function notifyRawIn(service, accountId, protocol, cmd, content, ret) {
  const entry = poolFor(service).get(Number(accountId));
  if (!entry) return false;
  sendNotify(entry.socket, Number(accountId), protocol, ret || 0, cmd, content || Buffer.alloc(0));
  return true;
}

function pushIn(service, accountId, cmd, typeName, obj) {
  const T = lookup(typeName);
  if (!T) throw new Error(`[${tag(service)}] push: unknown proto type '${typeName}'`);
  const payload = Buffer.from(T.encode(T.fromObject(obj || {})).finish());
  return pushRawIn(service, accountId, cmd, payload);
}

// Public routing helpers. CHANNEL/CHAT always use the chat socket; all other
// protocols use the lobby socket.
function notify(accountId, protocol, cmd, typeName, obj, ret) {
  return notifyIn(serviceForProtocol(protocol), accountId, protocol, cmd, typeName, obj, ret);
}
function notifyRaw(accountId, protocol, cmd, content, ret) {
  return notifyRawIn(serviceForProtocol(protocol), accountId, protocol, cmd, content, ret);
}
function pushRaw(accountId, cmd, plaintextBuf) {
  return pushRawIn(SERVICE.LOBBY, accountId, cmd, plaintextBuf);
}
function push(accountId, cmd, typeName, obj) {
  return pushIn(SERVICE.LOBBY, accountId, cmd, typeName, obj);
}

function kick(accountId, reasonPayload) {
  const uid = Number(accountId);
  const payload = reasonPayload && reasonPayload.length ? reasonPayload : Buffer.from([0]);
  let kicked = false;
  for (const service of [SERVICE.LOBBY, SERVICE.CHAT]) {
    const entry = poolFor(service).get(uid);
    if (!entry) continue;
    kicked = true;
    try { entry.socket.write(encodeServerFrame(CMD.KICK, payload)); } catch (e) { /* ignore */ }
    setTimeout(() => { try { entry.socket.destroy(); } catch (e) { /* ignore */ } }, 250);
  }
  if (kicked) logger.info(`[tcp] kick uid=${uid} services=all`);
  return kicked;
}

function isOnline(accountId) { return sessions.has(Number(accountId)); }
function isChatOnline(accountId) { return chatSessions.has(Number(accountId)); }
function onlineCount() { return sessions.size; }
function chatOnlineCount() { return chatSessions.size; }

function startPresenceHeartbeat() {
  if (presenceTimer) return presenceTimer;
  presenceTimer = setInterval(() => {
    const bus = getBus();
    if (!bus || !sessions.size) return;
    bus.refreshPresence([...sessions.keys()], PRESENCE_TTL_SEC).catch(() => {});
  }, PRESENCE_REFRESH_MS);
  if (presenceTimer.unref) presenceTimer.unref();
  return presenceTimer;
}

function startBusSubscriptions() {
  if (subscriptionsStarted) return;
  subscriptionsStarted = true;
  const bus = getBus();
  if (!bus) return;

  bus.subscribePS('gw.push', (env) => {
    const m = Bus.payload(env, 'GatewayPush');
    const target = Number(m.target_account_id);
    const service = serviceForProtocol(m.protocol);
    if (!poolFor(service).has(target)) return;
    const content = Buffer.isBuffer(m.content) ? m.content : Buffer.from(m.content || []);
    notifyRawIn(service, target, m.protocol, m.cmd, content);
    logger.info(`[${tag(service)}] relay gw.push -> uid=${target} protocol=${m.protocol} cmd=${m.cmd} (${content.length}B)`);
  });

  bus.subscribePS('session.revoke', (env) => {
    const m = Bus.payload(env, 'SessionRevoke');
    const uid = Number(m.account_id);
    if (!sessions.has(uid) && !chatSessions.has(uid)) return;
    logger.info(`[tcp] session.revoke uid=${uid} reason="${m.reason || ''}" -> kick`);
    kick(uid);
  });

  bus.subscribePS('player.updated', async (env) => {
    const m = Bus.payload(env, 'PlayerUpdated');
    const uid = Number(m.account_id);
    if (!sessions.has(uid) && !chatSessions.has(uid)) return;
    try {
      const fresh = await getRepo().getById(uid);
      if (fresh) {
        const lobbyEntry = sessions.get(uid);
        const chatEntry = chatSessions.get(uid);
        if (lobbyEntry) Object.assign(lobbyEntry.account, fresh);
        if (chatEntry) Object.assign(chatEntry.account, fresh);
        logger.info(`[tcp] refreshed cached account uid=${uid} (player.updated)`);
      }
    } catch (e) {
      logger.warn(`[tcp] player.updated refresh uid=${uid}: ${e.message}`);
    }
  });
  logger.info('[tcp] bus subscriptions up (gw.push, session.revoke, player.updated)');
}

function createGateway(options = {}) {
  const service = normalizeService(typeof options === 'string' ? options : options.service);
  startPresenceHeartbeat();
  startBusSubscriptions();
  const server = net.createServer((socket) => handleConnection(socket, service));
  server.wingService = service;
  return server;
}

module.exports = {
  SERVICE,
  createGateway,
  notify,
  notifyRaw,
  notifyIn,
  notifyRawIn,
  push,
  pushRaw,
  kick,
  isOnline,
  isChatOnline,
  onlineCount,
  chatOnlineCount,
  sessions,
  chatSessions,
  sessionPools,
  serviceForProtocol
};
