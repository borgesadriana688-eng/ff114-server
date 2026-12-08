'use strict';

/**
 * Realtime lobby chat registry for Free Fire 1.70.
 *
 * EProtocol.CHANNEL = 18
 * EChannel: TEXT_MSG=1, TEXT_MSG_NTF=2, JOIN_CHANNEL=3,
 * LEAVE_CHANNEL=4, JOIN_WORLD_CHAN_NTF=5.
 *
 * Memberships are process-local because the Windows package runs a single
 * gateway process. Message delivery itself uses the dedicated chat-session
 * pool, which is separate from the notification/lobby-session pool.
 */

const memberships = new Map(); // `${type}:${id}` -> Set<uid>
const lastSend = new Map();    // uid -> recent send timestamps

const DEFAULT_WORLD_CHANNEL_ID = 1001;
const configuredWorldId = Number(process.env.WORLD_CHANNEL_ID || DEFAULT_WORLD_CHANNEL_ID);
const WORLD_CHANNEL_ID = Number.isSafeInteger(configuredWorldId) && configuredWorldId > 0
  ? configuredWorldId
  : DEFAULT_WORLD_CHANNEL_ID;

const toInt = (value) => Number(value || 0);
const channelKey = (type, id) => `${toInt(type)}:${String(toInt(id))}`;

function worldId() {
  return WORLD_CHANNEL_ID;
}

function worldJoinPayload(channelId = WORLD_CHANNEL_ID) {
  return {
    channel_id: Number(channelId || WORLD_CHANNEL_ID),
    left_talk_times_default: 9999,
    left_talk_times_fast: 9999,
    daily_msg_limit_default: 9999,
    daily_msg_limit_fast: 9999,
    enable_custom_msg: true
  };
}

function join(uid, type, id) {
  uid = toInt(uid);
  type = toInt(type);
  id = toInt(id);
  if (!uid || !id) return false;

  const key = channelKey(type, id);
  let set = memberships.get(key);
  if (!set) {
    set = new Set();
    memberships.set(key, set);
  }
  const wasNew = !set.has(uid);
  set.add(uid);
  return wasNew;
}

function leave(uid, type, id) {
  const key = channelKey(type, id);
  const set = memberships.get(key);
  if (!set) return false;
  const removed = set.delete(toInt(uid));
  if (!set.size) memberships.delete(key);
  return removed;
}

function members(type, id) {
  return [...(memberships.get(channelKey(type, id)) || [])];
}

function leaveAll(uid) {
  uid = toInt(uid);
  for (const [key, set] of memberships) {
    set.delete(uid);
    if (!set.size) memberships.delete(key);
  }
  lastSend.delete(uid);
}

/** Maximum eight messages per five seconds for each account. */
function allow(uid) {
  uid = toInt(uid);
  const now = Date.now();
  const recent = (lastSend.get(uid) || []).filter((time) => now - time < 5000);
  if (recent.length >= 8) {
    lastSend.set(uid, recent);
    return false;
  }
  recent.push(now);
  lastSend.set(uid, recent);
  return true;
}

function cleanContent(value) {
  return String(value || '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, 500);
}

function resetForTests() {
  memberships.clear();
  lastSend.clear();
}

module.exports = {
  join,
  leave,
  members,
  leaveAll,
  allow,
  cleanContent,
  worldId,
  worldJoinPayload,
  resetForTests,
  WORLD_CHANNEL_ID
};
