'use strict';

/**
 * Lobby party/team state for EProtocol.GROUP.
 *
 * The 1.114.1 contracts preserve two distinct admission flows:
 *   - INVITE -> INVITE_NTF -> ACCEPT -> JOIN_NTF
 *   - JOIN ("chamar/solicitar equipe") -> JOINREQUEST_NTF -> ACCEPTJOIN -> JOIN_NTF
 *
 * There is no distinct GroupJoinNtf protobuf in this protocol dump; JOIN_NTF and
 * CHANGE_NTF carry GroupInfo directly. This module keeps the state in the TCP
 * gateway process (the project starts one gateway) and emits the native GROUP
 * notifications the client uses to build the squad panel.
 */

const protocol = require('../protocol/protos');
protocol.root.addJSON(require('../../protocol/protos/group114.json').nested);
protocol.root.resolveAll();
const { getEffectiveRole, getDisplayBadge } = require('../verified');
const { EProtocol, EGroup, EGroupErr } = require('./protocol');

const groups = new Map();       // groupId -> group record
// Admission records are scoped to the group object, so recreating a group with
// the same captain UID cannot resurrect an old invitation.
let invitations = new WeakMap(), joinRequests = new WeakMap();
const ADMISSION_TTL_MS = 120000; // Local service policy; not a claimed native limit.
const MAX_PENDING = 128; // Local memory bound per live group.
const GROUP_REFUSE_NTF = 50; // EGroup.Proto.Proto_REFUSE_NTF in dump V2.
function pending(store,group) {
  let entries=store.get(group);if(!entries){entries=new Map();store.set(group,entries);}
  const now=Date.now();for(const [id,row] of entries)if(row.until<=now)entries.delete(id);
  return entries;
}
function forgetAdmissions(uid) {
  for(const group of groups.values()) {
    pending(invitations,group).delete(uid);pending(joinRequests,group).delete(uid);
    for(const [id,row] of pending(invitations,group))if(row.inviter===uid)pending(invitations,group).delete(id);
  }
}
const memberGroup = new Map();  // accountId -> groupId

const DEFAULT_MAP_ID = 1;       // Bermuda
const DEFAULT_GAME_MODE = 1;    // Battle Royale
const DEFAULT_GROUP_MODE = 3;   // QUAD / Squad
const DEFAULT_MATCH_MODE = 1;   // Casual
const MAX_MEMBERS = 4;

function uidOf(account) {
  return Number(account && (account.uid || account.account_id)) || 0;
}

function groupCap(group) {
  const gm = Number(group && group.group_mode);
  if (gm === 0) return 1;
  if (gm === 1) return 2;
  if (gm === 2) return 3;
  if (gm === 3) return 4;
  return MAX_MEMBERS;
}

function memberFromAccount(account, availableMaps) {
  const si = (account && account.selected_items) || {};
  return {
    account_id: uidOf(account),
    nickname: (account && account.nickname) || 'Player',
    region: (account && account.region) || 'BR',
    join_time: Math.floor(Date.now() / 1000),
    level: Number(account && account.level) || 1,
    avatar_id: Number(si.avatar_id) || 0,
    skin_color: Number(si.skin_color) || 0,
    clothes: Array.isArray(si.clothes) ? si.clothes.map(Number) : [],
    ready: true,
    rank: Number(account && (account.br_rank_tier || account.rank)) || 1,
    ranking_points: Number(account && (account.br_rank_rp || account.ranking_points)) || 0,
    banner_id: Number(si.banner_id) || 0,
    head_pic: Number(si.head_pic) || 0,
    // This is the player's selected character role, not the team captain flag.
    // The client decides captain status by GroupInfo.group_id == AccountID.
    role: getEffectiveRole(account),
    badge_info: getDisplayBadge(account),
    shows: Array.isArray(si.shows) ? si.shows.map(Number) : [],
    available_maps: Array.isArray(availableMaps) && availableMaps.length
      ? availableMaps.map(Number)
      : [DEFAULT_MAP_ID],
    cs_rank: Number(account && (account.cs_rank_tier || account.cs_rank)) || 0,
    cs_ranking_points: Number(account && (account.cs_rank_rp || account.cs_ranking_points)) || 0,
    using_version: Number(account && account.using_version) || 0,
    is_emulator: !!(account && account.is_emulator),
    peak_rank_pos: Number(account && account.peak_rank_pos) || 0,
    cs_peak_rank_pos: Number(account && account.cs_peak_rank_pos) || 0
  };
}

function create(account, req = {}) {
  const uid = uidOf(account);
  if (!uid) return null;
  const existing = getByMember(uid);
  if (existing) return existing;

  // The 1.114.1 GroupInfo contract does not carry a separate owner/captain field in GroupInfo.
  // UIModelGroup.UpdateGroupInfo marks the local player as leader only when
  // GroupInfo.group_id equals the local login AccountID. Therefore the native
  // group id for a newly-created party must be the creator's account id.
  const groupId = uid;
  const mapIds = Array.isArray(req.map_ids) && req.map_ids.length
    ? req.map_ids.map(Number)
    : [DEFAULT_MAP_ID];
  const group = {
    group_id: groupId,
    region: (account && account.region) || 'BR',
    auto_group: !!req.auto_group,
    group_mode: Number.isFinite(Number(req.group_mode)) ? Number(req.group_mode) : DEFAULT_GROUP_MODE,
    map_ids: mapIds,
    game_mode: Number(req.game_mode) || DEFAULT_GAME_MODE,
    difficulty: Number(req.difficulty) || 0,
    match_mode: Number(req.match_mode) || DEFAULT_MATCH_MODE,
    group_code: '',
    ranking_match_type: 0,
    is_public: false,
    secret_code: '',
    required_rank: Number(req.required_rank) || 0,
    group_tag: req.group_tag || '',
    voice_id: groupId,
    workshop_code: req.workshop_code || '',
    workshop_name: req.workshop_name || '',
    owner_id: uid,
    members: [memberFromAccount(account, req.available_maps || mapIds)]
  };
  groups.set(groupId, group);
  memberGroup.set(uid, groupId);
  return group;
}

function get(groupId) {
  return groups.get(Number(groupId)) || null;
}

function getByMember(accountId) {
  const gid = memberGroup.get(Number(accountId));
  return gid ? get(gid) : null;
}

function requestedGroup(account, req) {
  const id = Number(req && req.group_id) || 0;
  // An explicit stale ID must not silently target the player's current squad.
  return id ? get(id) : getByMember(uidOf(account));
}

function captain(group) {
  return group && group.members.find((m) => Number(m.account_id) === Number(group.owner_id));
}

function normalizeCaptainIdentity(group) {
  if (!group || !Array.isArray(group.members)) return group;
  const ownerId = Number(group.owner_id) || 0;
  if (!ownerId) return group;

  // Preserved captain identity rule: IsGroupLeader = (GroupInfo.group_id == AccountID).
  group.group_id = ownerId;
  group.voice_id = Number(group.voice_id) || ownerId;

  // Keep the creator first for stable lobby rendering. Member.role is a profile
  // field and must not be overwritten with invented captain/member enum values.
  group.members.sort((a, b) => {
    const aOwner = Number(a.account_id) === ownerId ? 0 : 1;
    const bOwner = Number(b.account_id) === ownerId ? 0 : 1;
    if (aOwner !== bOwner) return aOwner - bOwner;
    return Number(a.join_time || 0) - Number(b.join_time || 0);
  });
  return group;
}

function toInfo(group) {
  if (!group) return {};
  normalizeCaptainIdentity(group);
  return {
    group_id: group.group_id,
    region: group.region || 'BR',
    auto_group: !!group.auto_group,
    group_mode: Number(group.group_mode) || 0,
    members: group.members.map((m) => ({ ...m })),
    map_ids: Array.isArray(group.map_ids) ? group.map_ids : [DEFAULT_MAP_ID],
    game_mode: Number(group.game_mode) || DEFAULT_GAME_MODE,
    difficulty: Number(group.difficulty) || 0,
    match_mode: Number(group.match_mode) || DEFAULT_MATCH_MODE,
    group_code: group.group_code || '',
    ranking_match_type: Number(group.ranking_match_type) || 0,
    is_public: !!group.is_public,
    secret_code: group.secret_code || '',
    required_rank: Number(group.required_rank) || 0,
    group_tag: group.group_tag || '',
    voice_id: Number(group.voice_id) || Number(group.group_id),
    workshop_code: group.workshop_code || '',
    workshop_name: group.workshop_name || '',
    hide_captain_lobby: false
  };
}

function setError(ctx, code) {
  ctx.ret = Number(code) || 0;
  return {};
}

function notify(gateway, accountId, cmd, typeName, obj, ret = 0) {
  return !!(gateway && gateway.notify && gateway.notify(
    Number(accountId), EProtocol.GROUP, cmd, typeName, obj, ret
  ));
}

function broadcastInfo(group, gateway, cmd = EGroup.JOIN_NTF) {
  const info = toInfo(group);
  for (const m of group.members) {
    notify(gateway, m.account_id, cmd, 'tcp.GroupInfo', info);
  }
}

function invite(account, req, ctx) {
  const inviterId = uidOf(account);
  const inviteeId = Number(req && req.invitee_id) || 0;
  if (!inviteeId || inviteeId === inviterId) return setError(ctx, EGroupErr.CANNOTINVITESELF);

  const targetSession = ctx.gateway && ctx.gateway.sessions && ctx.gateway.sessions.get(inviteeId);
  if (!targetSession) return setError(ctx, EGroupErr.INVITEEALREADYOFFLINE);
  if (getByMember(inviteeId)) return setError(ctx, EGroupErr.INVITEEALREADYINGROUP);

  const group = getByMember(inviterId) || create(account, {});
  if (!group) return setError(ctx, EGroupErr.CREATEGROUPFAIL);
  if (group.members.length >= groupCap(group)) return setError(ctx, EGroupErr.REACHMAXMEMBER);

  const inviter = group.members.find((m) => Number(m.account_id) === inviterId)
    || memberFromAccount(account, group.map_ids);
  const offers=pending(invitations,group);
  if(!offers.has(inviteeId)&&offers.size>=MAX_PENDING)return setError(ctx,EGroupErr.REACHMAXINVITEE);
  const delivered=notify(ctx.gateway, inviteeId, EGroup.INVITE_NTF, 'tcp.GroupInviteNtf', {
    group_id: group.group_id,
    inviter_info: inviter,
    map_ids: group.map_ids,
    game_mode: group.game_mode,
    group_mode: group.group_mode,
    match_mode: group.match_mode,
    secret_code: group.secret_code || ''
  });
  if(!delivered)return setError(ctx,EGroupErr.INVITEEALREADYOFFLINE);
  offers.set(inviteeId,{inviter:inviterId,until:Date.now()+ADMISSION_TTL_MS});
  ctx.logger.info(`[group] INVITE group=${group.group_id} from=${inviterId} to=${inviteeId}`);
  return {};
}

async function addMember(group, account, availableMaps, ctx) {
  const uid = uidOf(account);
  const current = getByMember(uid);
  if (current && current.group_id !== group.group_id) return setError(ctx, EGroupErr.ALREADYINGROUP);
  if (current && current.group_id === group.group_id) {
    broadcastInfo(group, ctx.gateway, EGroup.JOIN_NTF);
    return {};
  }
  if (group.members.length >= groupCap(group)) return setError(ctx, EGroupErr.REACHMAXMEMBER);

  group.members.push(memberFromAccount(account, availableMaps || group.map_ids));
  memberGroup.set(uid, group.group_id);
  forgetAdmissions(uid);
  broadcastInfo(group, ctx.gateway, EGroup.JOIN_NTF);
  ctx.logger.info(`[group] JOIN group=${group.group_id} uid=${uid} members=${group.members.length}`);
  return {};
}

async function accept(account, req, ctx) {
  const group = get(req && req.group_id);
  if (!group) return setError(ctx, EGroupErr.NOGROUP);
  const uid=uidOf(account);
  if(getByMember(uid)===group)return addMember(group,account,req.available_maps,ctx);
  const offer=pending(invitations,group).get(uid);
  if(!offer || (Number(req.inviter_account_id) && Number(req.inviter_account_id)!==offer.inviter))
    return setError(ctx,EGroupErr.NOTINVITED);
  if(!group.members.some(m=>Number(m.account_id)===offer.inviter))return setError(ctx,EGroupErr.INVITERNOTINGROUP);
  return addMember(group, account, req.available_maps, ctx);
}

async function requestJoin(account, req, ctx) {
  const joinerId = uidOf(account);
  if (getByMember(joinerId)) return setError(ctx, EGroupErr.ALREADYINGROUP);

  const participantId = Number(req && req.participant_id) || 0;
  if (participantId === joinerId) return setError(ctx, EGroupErr.CANNOTJOINSELF);
  const requestedId = Number(req && req.partic_group_id) || 0;
  let group = requestedId ? get(requestedId) : null;
  if (requestedId && (!group || (participantId && getByMember(participantId) !== group)))
    return setError(ctx, EGroupErr.JOINNONEXISTENTGROUP);
  if (!group && participantId) group = getByMember(participantId);

  // A player can be called while still alone. Create the target's squad first,
  // then deliver the native join-request notification to its captain.
  if (!group && participantId) {
    const targetSession = ctx.gateway && ctx.gateway.sessions && ctx.gateway.sessions.get(participantId);
    if (!targetSession) return setError(ctx, EGroupErr.JOINNONEXISTENTGROUP);
    group = create(targetSession.account, {});
  }
  if (!group) return setError(ctx, EGroupErr.JOINNONEXISTENTGROUP);
  if (group.members.length >= groupCap(group)) return setError(ctx, EGroupErr.REACHMAXMEMBER);

  const captainId = Number(group.owner_id);
  if(!ctx.gateway?.sessions?.has(captainId))return setError(ctx,EGroupErr.JOINNONEXISTENTGROUP);
  const requests=pending(joinRequests,group);
  if(!requests.has(joinerId)&&requests.size>=MAX_PENDING)return setError(ctx,EGroupErr.REACHMAXINVITEE);
  const availableMaps=Array.isArray(req.available_maps)&&req.available_maps.length ? req.available_maps.map(Number) : [...group.map_ids];
  const delivered=notify(ctx.gateway, captainId, EGroup.JOINREQUEST_NTF, 'tcp.GroupJoinRequestNtf', {
    joiner_id: joinerId,
    available_maps: Array.isArray(req.available_maps) && req.available_maps.length
      ? req.available_maps
      : group.map_ids,
    nickname: account.nickname || 'Player',
    rank: Number(account.br_rank_tier || account.rank) || 1,
    ranking_points: Number(account.br_rank_rp || account.ranking_points) || 0,
    emulator_score: Number(req.emulator_score) || 0,
    country_code: req.country_code || 'BR',
    signature_md5: req.signature_md5 || '',
    using_version: Number(req.using_version) || 0,
    target_type: Number(req.target_type) || 0,
    system_platform: Number(req.system_platform) || 0,
    client_info: req.client_info || {},
    cs_rank: Number(account.cs_rank_tier || account.cs_rank) || 0,
    cs_ranking_points: Number(account.cs_rank_rp || account.cs_ranking_points) || 0,
    ping_list: Array.isArray(req.ping_list) ? req.ping_list : [],
    peak_rank_pos: Number(req.peak_rank_pos) || 0,
    cs_peak_rank_pos: Number(req.cs_peak_rank_pos) || 0
  });
  if(!delivered)return setError(ctx,EGroupErr.JOINNONEXISTENTGROUP);
  requests.set(joinerId,{availableMaps,until:Date.now()+ADMISSION_TTL_MS});
  ctx.logger.info(`[group] JOIN_REQUEST group=${group.group_id} joiner=${joinerId} captain=${captainId}`);
  return {};
}

async function acceptJoin(account, req, ctx) {
  const group = get(req && req.group_id);
  if (!group) return setError(ctx, EGroupErr.NOGROUP);
  if (Number(group.owner_id) !== uidOf(account)) return setError(ctx, EGroupErr.NOTGROUPCAPTAIN);

  const joinerId = Number(req && req.joiner_account_id) || 0;
  if(getByMember(joinerId)===group)return addMember(group,ctx.gateway.sessions.get(joinerId)?.account||{uid:joinerId},null,ctx);
  const request=pending(joinRequests,group).get(joinerId);
  if(!request)return setError(ctx,EGroupErr.NOTINVITED);
  const targetSession = ctx.gateway?.sessions?.get(joinerId);
  if(!targetSession)return setError(ctx,EGroupErr.INVITEEALREADYOFFLINE);
  return addMember(group,targetSession.account,request.availableMaps,ctx);
}

function refuse(account,req,ctx) {
  const group=get(req.group_id);if(!group)return setError(ctx,EGroupErr.NOGROUP);
  const uid=uidOf(account),offers=pending(invitations,group),offer=offers.get(uid);
  if(!offer || (Number(req.inviter_id)&&Number(req.inviter_id)!==offer.inviter))return setError(ctx,EGroupErr.NOTINVITED);
  offers.delete(uid);
  notify(ctx.gateway,offer.inviter,GROUP_REFUSE_NTF,'winggroup.F_tcp_GroupRefuseNtf',{
    refuser_account_id:uid,refuser_nickname:account.nickname||'Player',reason:Number(req.reason)||0
  });return {};
}

function info(account, req, ctx) {
  const group = requestedGroup(account, req);
  if (!group) return setError(ctx, EGroupErr.NOGROUP);
  if(getByMember(uidOf(account))!==group && !pending(invitations,group).has(uidOf(account)))return setError(ctx,EGroupErr.NOTINGROUP);
  return toInfo(group);
}

function change(account, req, ctx) {
  const group = requestedGroup(account, req);
  if (!group) return setError(ctx, EGroupErr.NOGROUP);
  if (Number(group.owner_id) !== uidOf(account)) return setError(ctx, EGroupErr.NOTGROUPCAPTAIN);

  // Validate before mutating any field: a failed mode change must leave the
  // roster and previous settings intact.
  const nextMode=req.group_mode===undefined?group.group_mode:Number(req.group_mode);
  if(![0,1,2,3].includes(nextMode))return setError(ctx,EGroupErr.INVALIDGROUPMODE);
  if(group.members.length>groupCap({group_mode:nextMode}))return setError(ctx,EGroupErr.REACHMAXMEMBER);
  if (req.auto_group !== undefined) group.auto_group = !!req.auto_group;
  if (req.group_mode !== undefined) group.group_mode = Number(req.group_mode);
  if (req.game_mode) group.game_mode = Number(req.game_mode);
  if (Array.isArray(req.map_ids) && req.map_ids.length) group.map_ids = req.map_ids.map(Number);
  if (req.difficulty !== undefined) group.difficulty = Number(req.difficulty) || 0;
  if (req.match_mode !== undefined) group.match_mode = Number(req.match_mode) || DEFAULT_MATCH_MODE;
  if (req.required_rank !== undefined) group.required_rank = Number(req.required_rank) || 0;
  if (req.group_tag !== undefined) group.group_tag = req.group_tag || '';
  if (req.workshop_code !== undefined) group.workshop_code = req.workshop_code || '';
  if (req.workshop_name !== undefined) group.workshop_name = req.workshop_name || '';

  broadcastInfo(group, ctx.gateway, EGroup.CHANGE_NTF);
  return {};
}

function setReady(account, req, ctx) {
  const group = requestedGroup(account, req);
  if (!group) return setError(ctx, EGroupErr.NOGROUP);
  const m = group.members.find((x) => Number(x.account_id) === uidOf(account));
  if (!m) return setError(ctx, EGroupErr.NOTINGROUP);
  m.ready = !!req.ready;
  broadcastInfo(group, ctx.gateway, EGroup.READY_NTF);
  return {};
}

function leave(account, req, ctx, reason = 0) {
  const uid = uidOf(account);
  const group = requestedGroup(account, req);
  if (!group) return setError(ctx, EGroupErr.NOGROUP);
  if(getByMember(uid)!==group || !group.members.some(m=>Number(m.account_id)===uid))return setError(ctx,EGroupErr.NOTINGROUP);
  forgetAdmissions(uid);

  if (Number(group.owner_id) === uid) {
    for (const m of group.members) {
      memberGroup.delete(Number(m.account_id));
      notify(ctx.gateway, m.account_id, EGroup.DISMISS_NTF, 'tcp.GroupDismissNtf', {
        leaver_id: uid,
        group_id: group.group_id,
        reason
      });
    }
    groups.delete(group.group_id);
    ctx.logger.info(`[group] DISMISS group=${group.group_id} owner=${uid}`);
    return {};
  }

  group.members = group.members.filter((m) => Number(m.account_id) !== uid);
  memberGroup.delete(uid);
  const payload = { leaver_id: uid, reason, group_info: toInfo(group) };
  for (const m of group.members) {
    notify(ctx.gateway, m.account_id, EGroup.LEAVE_NTF, 'tcp.GroupLeaveNtf', payload);
  }
  // Also tell the leaving client so its local squad UI is cleared immediately.
  notify(ctx.gateway, uid, EGroup.LEAVE_NTF, 'tcp.GroupLeaveNtf', payload);
  ctx.logger.info(`[group] LEAVE group=${group.group_id} uid=${uid}`);
  return {};
}

function handleDisconnect(accountId, gateway) {
  const uid = Number(accountId);
  forgetAdmissions(uid);
  const group = getByMember(uid);
  if (!group) return;
  // Reuse the leave rules with a minimal context. The socket is already closing,
  // but survivors still receive the native notification.
  leave({ uid }, { group_id: group.group_id }, {
    gateway,
    logger: require('../logger'),
    ret: 0
  }, 1);
}

function resetForTests() {
  groups.clear();
  memberGroup.clear();
  invitations=new WeakMap();joinRequests=new WeakMap();
}

module.exports = {
  create,
  get,
  getByMember,
  captain,
  toInfo,
  invite,
  accept,
  requestJoin,
  refuse,
  acceptJoin,
  info,
  change,
  setReady,
  leave,
  handleDisconnect,
  broadcastInfo,
  normalizeCaptainIdentity,
  resetForTests
};
