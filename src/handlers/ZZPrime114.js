'use strict';

const { getRepo } = require('../db/repo');
const { getBus } = require('../bus/instance');
const { lookup } = require('../protocol/protos');
const { EProtocol, EPrime, EStore } = require('../tcp/protocol');
const service = require('../services/primeService');

function account(ctx) {
  if (!ctx.account) {
    const err = new Error('Unauthorized');
    err.status = 401;
    throw err;
  }
  return ctx.account;
}

function fail(message) {
  const err = new Error(message);
  err.status = 400;
  throw err;
}

function uint(value, max = 0xffffffff) {
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 && n <= max ? n : 0;
}

function ids(input, max, count) {
  if (!Array.isArray(input) || input.length > count) fail('Invalid list');
  if (input.some((n) => !Number.isInteger(Number(n)) || Number(n) < 1 || Number(n) > max)) {
    fail('Invalid identifier');
  }
  return [...new Set(input.map(Number))].sort((a, b) => a - b);
}

function saveIfSynced(accountObj, ctx) {
  if (service.syncPrimeState(accountObj)) ctx.savePlayer();
}

async function pushTcp(accountId, protocol, cmd, typeName, obj, logger) {
  try {
    const bus = getBus();
    const T = lookup(typeName);
    if (!bus || !T) return false;
    const content = Buffer.from(T.encode(T.fromObject(obj || {})).finish());
    await bus.publishPS('gw.push', 'GatewayPush', {
      target_account_id: Number(accountId),
      protocol: Number(protocol),
      cmd: Number(cmd),
      content
    });
    return true;
  } catch (err) {
    if (logger) logger.warn('[prime] tcp push failed: ' + err.message);
    return false;
  }
}

async function pushPointsChange(a, change, ctx) {
  if (!change) return false;
  return pushTcp(
    Number(a.uid || a.account_id),
    EProtocol.PRIME,
    EPrime.PRIME_POINTS_CHANGE_NTF,
    'tcp.PrimePointsChangeNtf',
    change,
    ctx && ctx.logger
  );
}

function accountInfo(req, ctx) {
  const a = account(ctx);
  saveIfSynced(a, ctx);
  const out = service.getAccountInfo(a);

  if (req && req.check_festival_reward) {
    const pending = (Array.isArray(a.prime_festival_award_info) ? a.prime_festival_award_info : [])
      .filter((row) => row && row.festival_id && !row.is_received)
      .map((row) => uint(row.festival_id))
      .filter(Boolean);
    out.festival_award = { festival_id: pending, data: undefined };
  }
  return out;
}

function festivalInfo(_req, ctx) {
  const a = account(ctx);
  saveIfSynced(a, ctx);
  return service.getFestivalAccountInfo(a);
}

function updateSettings(req, ctx) {
  const a = account(ctx);
  const list = ids(req.privilege_hidden_list || [], 21, 21);
  a.prime_privilege_hidden_list = list;
  ctx.savePlayer();
  return { privilege_hidden_list: list };
}

function setBirthday(req, ctx) {
  const a = account(ctx);
  const month = Number(req.birth_month);
  const day = Number(req.birth_day);
  const date = new Date(Date.UTC(2000, month - 1, day));
  if (!Number.isInteger(month) || !Number.isInteger(day) ||
      month < 1 || month > 12 || day < 1 ||
      date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    fail('Invalid birthday');
  }

  a.prime_birth_month = month;
  a.prime_birth_day = day;
  ctx.savePlayer();

  const pending = (Array.isArray(a.prime_festival_award_info) ? a.prime_festival_award_info : [])
    .filter((row) => row && row.festival_id && !row.is_received)
    .map((row) => uint(row.festival_id))
    .filter(Boolean);
  return { festival_award: { festival_id: pending } };
}

function guides(a) {
  return {
    triggered_guides: Array.isArray(a.triggered_guides) ? a.triggered_guides : [],
    triggered_ingame_guides: Array.isArray(a.triggered_ingame_guides) ? a.triggered_ingame_guides : []
  };
}

function updateGuides(req, ctx) {
  const a = account(ctx);
  const ui = ids(req.update_guides || [], 0xffffffff, 1024);
  const ingame = ids(req.update_ingame_guides || [], 0xffffffff, 1024);
  const allUI = [...new Set([...(a.triggered_guides || []), ...ui])];
  const allGame = [...new Set([...(a.triggered_ingame_guides || []), ...ingame])];
  if (allUI.length > 10000 || allGame.length > 10000) fail('Guide history limit');
  a.triggered_guides = allUI;
  a.triggered_ingame_guides = allGame;
  ctx.savePlayer();
  return {};
}

function getStore(_req, ctx) {
  const a = account(ctx);
  saveIfSynced(a, ctx);
  return service.getPrimeStore(a);
}

function getStoreMultiple(req, ctx) {
  const a = account(ctx);
  saveIfSynced(a, ctx);
  return {
    prime_store_res: service.getPrimeStore(a)
  };
}

async function purchase(req, ctx) {
  const a = account(ctx);
  try {
    const result = service.purchase(a, req);
    ctx.savePlayer();
    await pushPointsChange(a, result.points_change, ctx);
    if (ctx.logger) {
      ctx.logger.info(
        '[prime] purchase uid=' + Number(a.uid || a.account_id) +
        ' commodity=' + Number(req.commodity_id || 0) +
        ' purchase_times=' + Number(result.purchase_times || 0) +
        ' points=' + Number(a.prime_points || 0) +
        ' level=' + Number(a.prime_level || 0)
      );
    }
    return {
      data: result.data,
      purchase_times: result.purchase_times
    };
  } catch (err) {
    if (ctx.logger) ctx.logger.warn('[prime] purchase denied: ' + err.message);
    return {};
  }
}

async function sendGift(req, ctx) {
  const sender = account(ctx);
  let quote;
  try {
    quote = service.giftQuote(sender, req);
  } catch (err) {
    if (ctx.logger) ctx.logger.warn('[prime] gift denied: ' + err.message);
    return {};
  }

  const repo = getRepo();
  const recipients = [];
  const store = service.getPrimeStore(sender);
  const receiverLevel = Number(store.prime_store_desc && store.prime_store_desc.receiver_level || 1);

  for (const uid of quote.receiverIds) {
    const recipient = await repo.getById(uid).catch(() => null);
    if (!recipient) {
      if (ctx.logger) ctx.logger.warn('[prime] gift receiver not found uid=' + uid);
      return {};
    }
    const recipientPrime = service.getPrimeState(recipient);
    if (!recipientPrime.isPrime || recipientPrime.level < receiverLevel) {
      if (ctx.logger) ctx.logger.warn('[prime] gift receiver below Prime requirement uid=' + uid);
      return {};
    }
    recipients.push(recipient);
  }

  for (const recipient of recipients) {
    service.grantOwnedItem(recipient, quote.item.item_id, quote.count);
    recipient.prime_received_gifts = Array.isArray(recipient.prime_received_gifts)
      ? recipient.prime_received_gifts : [];
    recipient.prime_received_gifts.push({
      from_account_id: Number(sender.uid || sender.account_id || 0),
      commodity_id: quote.item.commodity_id,
      item_id: quote.item.item_id,
      count: quote.count,
      message: String(req.message_content || '').slice(0, 300),
      received_at: Math.floor(Date.now() / 1000)
    });
    recipient.prime_received_gifts = recipient.prime_received_gifts.slice(-100);
    await repo.save(recipient);

    try {
      const bus = getBus();
      if (bus) {
        bus.publishPS('player.updated', 'PlayerUpdated', {
          account_id: Number(recipient.uid || recipient.account_id)
        }).catch(() => {});
      }
    } catch (_) {}

    // A 1.114 possui EStore.RECEIVE_GIFT (cmd 5). Envia a notificacao nativa
    // para o recebedor online, alem de persistir o item na mochila.
    await pushTcp(
      Number(recipient.uid || recipient.account_id),
      EProtocol.STORE,
      EStore.RECEIVE_GIFT,
      'tcp.ReceiveGiftNTF',
      {
        sender: Number(sender.uid || sender.account_id || 0),
        commodity_id: quote.item.commodity_id,
        item_id: quote.item.item_id,
        cnt: quote.count,
        mail_id: Date.now()
      },
      ctx.logger
    );
  }

  const result = service.finishGift(sender, quote);
  ctx.savePlayer();
  await pushPointsChange(sender, result.points_change, ctx);
  if (ctx.logger) {
    ctx.logger.info(
      '[prime] gift uid=' + Number(sender.uid || sender.account_id) +
      ' receivers=' + quote.receiverIds.join(',') +
      ' commodity=' + quote.item.commodity_id +
      ' today=' + result.send_gift_times_today
    );
  }
  return {
    remove_ids: result.remove_ids,
    send_gift_times_today: result.send_gift_times_today
  };
}

const ep = (endpoint, reqType, resType, handler) => ({
  endpoint,
  reqType: 'wingprime.' + reqType,
  resType: 'wingprime.' + resType,
  handler
});

module.exports = {
  accountInfo,
  festivalInfo,
  updateSettings,
  setBirthday,
  updateGuides,
  getStore,
  getStoreMultiple,
  purchase,
  sendGift,
  endpoints: [
    ep('GetPrimeAccountInfo', 'AccountReq', 'AccountRes', accountInfo),
    ep('UpdatePrimePrivilegeSetting', 'Settings', 'Settings', updateSettings),
    ep('GetPrimeFestivalAccountInfo', 'Empty', 'FestivalRes', festivalInfo),
    ep('SetPrimeAccountBirthday', 'BirthdayReq', 'BirthdayRes', setBirthday),

    ep('GetStoreMultipleStuff', 'StoreMultipleReq', 'StoreMultipleRes', getStoreMultiple),
    ep('PrimeStorePurchase', 'PurchaseReq', 'PurchaseRes', purchase),
    ep('PrimeSendGift', 'GiftReq', 'GiftRes', sendGift),
    ep('GetPrimeStore', 'StoreReq', 'StoreRes', getStore),

    ep('UpdateGuideOfNewPlayer', 'GuideReq', 'Empty', updateGuides),
    ep('GetGuideOfNewPlayer', 'Empty', 'GuideRes', (_req, ctx) => guides(account(ctx))),

    {
      endpoint: 'GetPrimeDescs',
      reqType: 'wingprime.Empty',
      resType: 'proto.OB50_CSGetPrimeDescsRes',
      handler: (_req, ctx) => {
        account(ctx);
        return service.getPrimeDescPayload();
      }
    }
  ]
};
