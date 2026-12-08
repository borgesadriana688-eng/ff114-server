'use strict';

const {
  EProtocol,
  EChannel,
  EChannelErr,
  EChannelType,
  EChannelMsgType
} = require('../protocol');
const groups = require('../groups');
const rooms = require('../rooms');
const channels = require('../channels');
const { getEffectiveRole, getDisplayBadge } = require('../../verified');

function setError(ctx, code) {
  ctx.ret = Number(code || EChannelErr.NOCHANNEL || 1);
  return {};
}

function log(ctx, message) {
  if (ctx.logger) ctx.logger.info(`[chat] uid=${senderUid(ctx)} ${message}`);
}

function senderUid(ctx) {
  return Number(ctx.account && (ctx.account.uid || ctx.account.account_id) || 0);
}

function accountUid(account) {
  return Number(account && (account.uid || account.account_id) || 0);
}

function clanId(account) {
  return Number(
    (account && account.clan && (account.clan.id || account.clan.clan_id)) ||
    (account && account.clan_id) ||
    0
  );
}

function briefProfile(account) {
  const selected = (account && account.selected_items) || {};
  return {
    nickname: (account && account.nickname) || 'Player',
    head_pic: Number(selected.head_pic || account && account.head_pic || 0),
    banner_id: Number(selected.banner_id || account && account.banner_id || 0),
    rank: Number(account && (account.br_rank_tier || account.rank) || 0),
    pin_id: Number(selected.pin_id || account && account.pin_id || 0),
    role: getEffectiveRole(account),
    badge_info: getDisplayBadge(account)
  };
}

function chatPool(ctx) {
  return (ctx.gateway && (ctx.gateway.chatSessions || ctx.gateway.sessions)) || new Map();
}

function chatOnlineIds(ctx) {
  return [...chatPool(ctx).values()]
    .map((entry) => accountUid(entry && entry.account))
    .filter(Boolean);
}

async function resolveChannel(req, ctx) {
  const sender = senderUid(ctx);
  const type = Number(req.channel_type || 0);
  let id = Number(req.channel_id || 0);

  if (type === Number(EChannelType.GROUP) || type === Number(EChannelType.GROUP_FAST)) {
    const group = groups.getByMember(sender);
    if (!group || !group.members.some(m => Number(m.account_id) === sender)) return null;
    if ((id && id !== Number(group.group_id)) ||
        (Number(req.group_id) && Number(req.group_id) !== Number(group.group_id))) return null;
    return { type, id: Number(group.group_id || group.id), group };
  }

  if (type === Number(EChannelType.CLAN)) {
    // Never trust a client-supplied guild id. The authenticated account decides
    // which guild channel may be entered and prevents cross-guild snooping.
    id = clanId(ctx.account);
    return id ? { type, id } : null;
  }

  if (type === Number(EChannelType.WHISPER)) {
    // For a private conversation channel_id is the other player's account id.
    if (!id || id === sender) return null;
    return { type, id };
  }

  if (type === Number(EChannelType.ROOM)) {
    try {
      const membership = Number(await rooms.roomIdOf(sender));
      if (!membership || (id && id !== membership)) return null;
      id = membership;
      const room = await rooms.get(id);
      return room && room.members.some(m => Number(m.account_id) === sender) ? { type, id, room } : null;
    } catch (error) {
      ctx.logger?.warn(`[chat] room lookup failed: ${error.message}`);
      return null;
    }
  }

  if (type === Number(EChannelType.WORLD)) {
    return { type, id: channels.worldId() };
  }

  // Keep the remaining native channel types available when a caller explicitly
  // joins them. They are not auto-created by this patch.
  const explicitTypes = [
    EChannelType.CHAMPIONSHIPTEAM,
    EChannelType.CUP,
    EChannelType.SERIES_TEAM
  ].map(Number);
  if (explicitTypes.includes(type) && id) return { type, id };

  return null;
}

function recipients(channel, ctx) {
  const sender = senderUid(ctx);

  if (channel.type === Number(EChannelType.GROUP) || channel.type === Number(EChannelType.GROUP_FAST)) {
    return groups.memberIds ? groups.memberIds(channel.group) : (channel.group.members || []).map((m) => Number(m.account_id));
  }

  if (channel.type === Number(EChannelType.CLAN)) {
    return [...chatPool(ctx).values()]
      .filter((entry) => clanId(entry && entry.account) === channel.id)
      .map((entry) => accountUid(entry.account));
  }

  if (channel.type === Number(EChannelType.WHISPER)) {
    // Private messages are realtime. Returning an empty set for an offline
    // recipient makes the request fail instead of pretending it was delivered.
    if (!chatPool(ctx).has(Number(channel.id))) return [];
    return [sender, Number(channel.id)];
  }

  if (channel.type === Number(EChannelType.ROOM)) {
    return (channel.room.members || []).map((member) => Number(member.account_id));
  }

  if (channel.type === Number(EChannelType.WORLD)) {
    // Do not depend on JOIN_CHANNEL ordering: every authenticated chat socket
    // belongs to the single server-wide global channel.
    return [...new Set([
      ...channels.members(channel.type, channel.id),
      ...chatOnlineIds(ctx)
    ])];
  }

  return channels.members(channel.type, channel.id);
}

function currentMembership(channel, ctx) {
  if (!channel) return false;
  if (!channel.group) return true;
  // Resolving a room channel is asynchronous. A party can change while the
  // common resolver yields, so verify its identity again before any side effect.
  const sender = senderUid(ctx);
  return groups.getByMember(sender) === channel.group &&
    channel.group.members.some(member => Number(member.account_id) === sender);
}

function channelResponse(req, channel, ctx) {
  return {
    channel_id: channel.id,
    channel_type: channel.type,
    channel_lang: req.channel_lang || ctx.account.language || ctx.region || '',
    channel_secret: req.channel_secret || ''
  };
}

module.exports = [
  {
    protocol: EProtocol.CHANNEL,
    subcmd: EChannel.JOIN_CHANNEL,
    reqType: 'ChannelIDReq',
    resType: 'ChannelIDReq',
    async handler(req, ctx) {
      const channel = await resolveChannel(req, ctx);
      if (!currentMembership(channel, ctx)) {
        log(ctx, `JOIN rejected type=${req.channel_type} id=${req.channel_id}`);
        return setError(ctx, EChannelErr.NOCHANNEL);
      }

      if (channel.type === Number(EChannelType.WHISPER) && !chatPool(ctx).has(channel.id)) {
        log(ctx, `JOIN private offline target=${channel.id}`);
        return setError(ctx, EChannelErr.NOTINCHANNEL);
      }

      channels.join(senderUid(ctx), channel.type, channel.id);
      log(ctx, `JOIN type=${channel.type} id=${channel.id}`);

      if (channel.type === Number(EChannelType.WORLD)) {
        ctx.gateway.notify(
          senderUid(ctx),
          EProtocol.CHANNEL,
          EChannel.JOIN_WORLD_CHAN_NTF,
          'JoinWorldChanNtf',
          channels.worldJoinPayload(channel.id),
          0
        );
      }

      return channelResponse(req, channel, ctx);
    }
  },
  {
    protocol: EProtocol.CHANNEL,
    subcmd: EChannel.LEAVE_CHANNEL,
    reqType: 'ChannelIDReq',
    resType: 'ChannelIDReq',
    async handler(req, ctx) {
      const channel = await resolveChannel(req, ctx);
      if (!currentMembership(channel, ctx)) return setError(ctx, EChannelErr.NOCHANNEL);
      channels.leave(senderUid(ctx), channel.type, channel.id);
      log(ctx, `LEAVE type=${channel.type} id=${channel.id}`);
      return channelResponse(req, channel, ctx);
    }
  },
  {
    protocol: EProtocol.CHANNEL,
    subcmd: EChannel.TEXT_MSG,
    reqType: 'TextMsgReq',
    resType: 'TextMsgReq',
    async handler(req, ctx) {
      if (!channels.allow(senderUid(ctx))) {
        log(ctx, 'TEXT rejected: rate limit');
        return setError(ctx, EChannelErr.REACHMSGLIMIT);
      }

      const content = channels.cleanContent(req.content);
      if (!content) return setError(ctx, EChannelErr.CUSTOMMSGDISABLED);

      const channel = await resolveChannel(req, ctx);
      if (!currentMembership(channel, ctx)) return setError(ctx, EChannelErr.NOCHANNEL);

      // Read current persistent block state: gateways may hold an older login snapshot.
      if(channel.type===Number(EChannelType.WHISPER) &&
         await require('../../services/socialActions114').isBlocked(senderUid(ctx),channel.id)) {
        return setError(ctx,EChannelErr.CUSTOMMSGDISABLED);
      }
      const targets = [...new Set(recipients(channel, ctx).map(Number).filter(Boolean))];
      if (!targets.length) {
        const code = channel.type === Number(EChannelType.WHISPER)
          ? EChannelErr.NOTINCHANNEL
          : EChannelErr.NOCHANNEL;
        log(ctx, `TEXT rejected type=${channel.type} id=${channel.id}: no online recipients`);
        return setError(ctx, code);
      }

      if (channel.type !== Number(EChannelType.WHISPER)) {
        channels.join(senderUid(ctx), channel.type, channel.id);
      }

      const message = {
        // Ignore sender_id/profile supplied by the client. Both are rebuilt from
        // the authenticated session to prevent nickname/id impersonation.
        sender_id: senderUid(ctx),
        channel_id: channel.id,
        channel_type: channel.type,
        content,
        send_at: Math.floor(Date.now() / 1000),
        group_id: channel.group ? Number(channel.group.group_id || channel.group.id) : 0,
        msg_type: req.msg_type == null ? Number(EChannelMsgType.DEFAULT || 0) : Number(req.msg_type),
        extra_info: String(req.extra_info || ''),
        profile: briefProfile(ctx.account),
        channel_lang: req.channel_lang || ctx.account.language || ctx.region || ''
      };

      for (const target of targets) {
        ctx.gateway.notify(
          target,
          EProtocol.CHANNEL,
          EChannel.TEXT_MSG_NTF,
          'TextMsgReq',
          message,
          0
        );
      }

      log(ctx, `TEXT type=${channel.type} id=${channel.id} targets=${targets.join(',')} bytes=${Buffer.byteLength(content, 'utf8')}`);
      return message;
    }
  }
];
