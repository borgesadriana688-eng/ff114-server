'use strict';

const fs = require('fs');
const path = require('path');

const CONFIG_PATH = path.join(__dirname, '..', '..', 'config', 'prime.json');
const MAX_PRIME_LEVEL = 8;
const DEFAULT_SHARE_LIMIT = 10;
const TRANS_REASON_PRIME_STORE_PURCHASE = 288;
const TRANS_REASON_PRIME_UPGRADE_AWARD = 289;
const TRANS_REASON_PRIME_SEND_GIFT = 295;

const FIELDS = [
  'badge', 'profile_skin', 'profile_ani', 'interface_skin', 'set_share',
  'avatar_frame', 'name_color', 'festival', 'big_screen', 'matchmaking_blacklist',
  'add_set', 'add_friend', 'exclusive_shop', 'exclusive_gacha', 'emote',
  'avatar_banner1', 'avatar_banner2', 'avatar_banner3', 'gloo_wall',
  'prime_leader_board', 'profile_badge'
];

const KEYS = Object.fromEntries(Array.from({ length: 21 }, (_, i) => [i + 1, 'T_49_C_PRIME_MAIN' + (i + 1)]));
KEYS[15] = 'T_32_LC_NEWVAULT_EMOTE';
KEYS[19] = 'T_49_H_GLOO_VIP_REWARD_N';
KEYS[20] = 'T_49_C_PRIME_MAIN23';
KEYS[21] = 'T_49_C_PRIME_MAIN76';

const PRIME_PRIVILEGES = FIELDS.map((field, i) => ({
  privilege_id: i + 1,
  // 1.114 PrimePrivilegeDesc: keep every client-facing field populated.
  // Empty descriptor fields make the privilege cards fall back to "Loading".
  icon: 'FF_UI_Prime_Privilege',
  privilege_name: KEYS[i + 1],
  item_id1: 0,
  item_id2: 0,
  go_pos: 0,
  sub_go_pos: '',
  show_type: [1, 3, 6, 12, 16, 17, 18, 21].includes(i + 1) ? 3 : 0,
  can_close: true,
  go_pos_key: '',
  guide_id: 0,
  is_client_show: true
}));
for (const [id, head, banner] of [
  [16, 902049012, 901049012],
  [17, 902049013, 901049013],
  [18, 902049014, 901049014]
]) {
  Object.assign(PRIME_PRIVILEGES[id - 1], { item_id1: head, item_id2: banner });
}
Object.assign(PRIME_PRIVILEGES[18], { item_id1: 907104948, show_type: 2 });

let cachedConfig = null;
let cachedMtime = -1;

function readConfig() {
  try {
    const stat = fs.statSync(CONFIG_PATH);
    if (!cachedConfig || stat.mtimeMs !== cachedMtime) {
      const parsed = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
      cachedConfig = parsed && typeof parsed === 'object' ? parsed : {};
      cachedMtime = stat.mtimeMs;
    }
  } catch (_) {
    cachedConfig = cachedConfig || {};
  }
  return cachedConfig;
}

function int(value, min = 0, max = 0x7fffffff) {
  const n = Number(value);
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

function normalizeLevel(value) {
  return int(value, 0, MAX_PRIME_LEVEL);
}

function normalizePoints(value) {
  return int(value, 0, 0x7fffffff);
}

function getLevels() {
  const cfg = readConfig();
  const list = Array.isArray(cfg.levels) ? cfg.levels : [];
  return list
    .map((row) => ({ ...row, level: normalizeLevel(row.level), points: normalizePoints(row.points) }))
    .filter((row) => row.level > 0)
    .sort((a, b) => a.level - b.level);
}

function levelForPoints(value) {
  const points = normalizePoints(value);
  let level = 0;
  for (const row of getLevels()) {
    if (points >= row.points) level = Math.max(level, row.level);
  }
  return normalizeLevel(level);
}

function monthId(now = Date.now()) {
  const d = new Date(now);
  if (d.getUTCDate() === 1 && d.getUTCHours() < 4) d.setUTCMonth(d.getUTCMonth() - 1);
  return d.getUTCFullYear() * 12 + d.getUTCMonth() + 1;
}

function dayId(now = Date.now()) {
  const d = new Date(now);
  return d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate();
}

function shareLimit() {
  return int(readConfig().share_limit, 1, 100) || DEFAULT_SHARE_LIMIT;
}

function syncPrimeState(account, now = Date.now()) {
  if (!account) return false;
  let changed = false;
  const currentMonth = monthId(now);

  if (Number(account.prime_month_id) !== currentMonth) {
    account.prime_month_id = currentMonth;
    account.prime_sharee_remain_times = shareLimit();
    account.prime_monthly_points = 0;
    changed = true;
  } else if (!Number.isInteger(Number(account.prime_sharee_remain_times))) {
    account.prime_sharee_remain_times = shareLimit();
    changed = true;
  }

  const currentDay = dayId(now);
  if (Number(account.prime_gift_day_id) !== currentDay) {
    account.prime_gift_day_id = currentDay;
    account.prime_send_gift_times_today = 0;
    changed = true;
  }

  const active = !!account.prime || normalizeLevel(account.prime_level) > 0;
  if (active) {
    const savedLevel = normalizeLevel(account.prime_level) || 1;
    const derivedLevel = levelForPoints(account.prime_points);
    const level = Math.max(savedLevel, derivedLevel || 1);
    if (!account.prime) { account.prime = true; changed = true; }
    if (Number(account.prime_level) !== level) { account.prime_level = level; changed = true; }
    const highest = Math.max(level, normalizeLevel(account.prime_highest_level));
    if (Number(account.prime_highest_level) !== highest) { account.prime_highest_level = highest; changed = true; }
    if (!Number.isFinite(Number(account.prime_points))) { account.prime_points = 0; changed = true; }
  }
  return changed;
}

function unlockedPrivileges(level) {
  const lv = normalizeLevel(level);
  if (!lv) return [];
  const rows = getLevels().filter((row) => row.level <= lv);
  const ids = [];
  for (let i = 0; i < FIELDS.length; i++) {
    if (rows.some((row) => Number(row[FIELDS[i]]) > 0)) ids.push(i + 1);
  }
  return ids;
}

function getPrimeState(account, now = Date.now()) {
  if (!account) return { isPrime: false, level: 0, points: 0, privileges: [] };
  syncPrimeState(account, now);
  const active = !!account.prime || normalizeLevel(account.prime_level) > 0;
  if (!active) {
    return {
      isPrime: false,
      level: 0,
      highestLevel: 0,
      points: normalizePoints(account.prime_points),
      privileges: [],
      monthId: monthId(now),
      shareRemaining: 0
    };
  }
  const level = normalizeLevel(account.prime_level) || 1;
  return {
    isPrime: true,
    level,
    highestLevel: Math.max(level, normalizeLevel(account.prime_highest_level)),
    points: normalizePoints(account.prime_points),
    privileges: unlockedPrivileges(level),
    monthId: monthId(now),
    shareRemaining: int(account.prime_sharee_remain_times, 0, shareLimit())
  };
}

function addPrimePoints(account, delta, now = Date.now()) {
  if (!account) throw new TypeError('account required');
  syncPrimeState(account, now);

  const change = Math.trunc(Number(delta) || 0);
  const oldLevel = normalizeLevel(account.prime_level) || 1;
  const oldPoints = normalizePoints(account.prime_points);
  const newPoints = normalizePoints(oldPoints + change);
  const derivedLevel = levelForPoints(newPoints);
  const newLevel = change >= 0
    ? Math.max(oldLevel, derivedLevel || 1)
    : Math.max(1, derivedLevel || 1);

  account.prime = true;
  account.prime_points = newPoints;
  account.prime_lv_before_last_change = oldLevel;
  account.prime_level = newLevel;
  account.prime_highest_level = Math.max(newLevel, normalizeLevel(account.prime_highest_level));
  account.prime_last_gain_points_time = Math.floor(now / 1000);
  account.prime_month_id = monthId(now);
  account.prime_monthly_points = Math.max(0, int(account.prime_monthly_points) + Math.max(0, change));
  account.prime_annually_points = Math.max(0, int(account.prime_annually_points) + Math.max(0, change));
  account.prime_sum_points = Math.max(0, int(account.prime_sum_points) + Math.max(0, change));

  let eventGemDelta = 0;
  const events = Array.isArray(readConfig().events) ? readConfig().events : [];
  const nowSec = Math.floor(now / 1000);
  const activeEvent = events.find((event) => {
    const start = Number(event.event_start_timestamp || 0);
    const end = Number(event.event_end_timestamp || 0);
    return (!start || nowSec >= start) && (!end || nowSec <= end);
  });
  if (activeEvent && change > 0) {
    const rate = Math.max(0, Number(activeEvent.event_rate || 0));
    const cap = int(activeEvent.max_prime_event_gems, 0, 0x7fffffff);
    if (rate > 0 && cap > 0) {
      const current = int(account.prime_event_gems, 0, cap);
      eventGemDelta = Math.min(cap - current, Math.floor(change * rate));
      account.prime_event_gems = current + Math.max(0, eventGemDelta);
    }
  }

  return {
    prime_points: newPoints,
    prime_points_delta: newPoints - oldPoints,
    curr_level: newLevel,
    last_gain_time_stamp: account.prime_last_gain_points_time,
    month_id: account.prime_month_id,
    upgrade: newLevel > oldLevel,
    lv_before_last_change: oldLevel,
    prime_event_gems: int(account.prime_event_gems),
    prime_event_gems_delta: eventGemDelta
  };
}

function getAccountInfo(account, now = Date.now()) {
  const state = getPrimeState(account, now);
  return {
    curr_level: state.level,
    highest_level: state.highestLevel,
    last_gain_points_time: int(account && account.prime_last_gain_points_time, 0, Number.MAX_SAFE_INTEGER),
    month_id: state.monthId,
    prime_points: state.points,
    privilege_hidden_list: [...new Set((account && account.prime_privilege_hidden_list || [])
      .map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 21))].sort((a, b) => a - b),
    sharee_remain_times: state.isPrime ? state.shareRemaining : 0,
    lv_before_last_change: normalizeLevel(account && account.prime_lv_before_last_change) || state.level,
    festival_award: { festival_id: [] },
    prime_event_gems: int(account && account.prime_event_gems)
  };
}

function getFestivalAccountInfo(account) {
  return {
    birth_month: int(account && account.prime_birth_month, 0, 12),
    birth_day: int(account && account.prime_birth_day, 0, 31),
    festival_award_info: (account && Array.isArray(account.prime_festival_award_info)
      ? account.prime_festival_award_info : [])
      .map((row) => ({ festival_id: int(row.festival_id), is_received: !!row.is_received }))
      .filter((row) => row.festival_id > 0)
  };
}

function storeConfig() {
  const cfg = readConfig().store;
  return cfg && typeof cfg === 'object' ? cfg : {};
}

function normalizeStoreItem(item, storeId) {
  return {
    store_id: int(item.store_id || storeId),
    commodity_id: int(item.commodity_id),
    item_type: int(item.item_type),
    item_id: int(item.item_id),
    sort_id: int(item.sort_id),
    award_num: Math.max(1, int(item.award_num, 1)),
    award_time: int(item.award_time),
    coins_price: int(item.coins_price),
    gems_price: int(item.gems_price),
    discount_price: int(item.discount_price),
    tag_key: String(item.tag_key || ''),
    language: String(item.language || ''),
    image_url: String(item.image_url || ''),
    return_type: int(item.return_type),
    return_id: int(item.return_id),
    return_num: int(item.return_num),
    purchase_times: int(item.purchase_times)
  };
}

function getPrimeStore(account) {
  const store = storeConfig();
  const storeId = int(store.store_id, 1) || 1;
  const state = getPrimeState(account);
  const requiredLevel = int(store.giver_level_limit, 1, MAX_PRIME_LEVEL) || 1;
  const nowSec = Math.floor(Date.now() / 1000);
  const startTimestamp = Number(store.start_timestamp || 0);
  const endTimestamp = Number(store.end_timestamp || 0);
  const activeWindow = (!startTimestamp || nowSec >= startTimestamp) && (!endTimestamp || nowSec <= endTimestamp);
  const visible = activeWindow && state.isPrime && state.level >= requiredLevel;
  const base = {
    prime_store_desc: {
      store_id: storeId,
      start_timestamp: Number(store.start_timestamp || 0),
      end_timestamp: Number(store.end_timestamp || 0),
      giver_level: requiredLevel,
      receiver_level: int(store.receiver_level_limit, 1, MAX_PRIME_LEVEL) || 1,
      gift_time_limited: int(store.send_gift_time_limited),
      gift_num_limited: int(store.send_gift_num_limited)
    },
    prime_store_items: [],
    prime_gift_store_items: []
  };
  if (!visible) return base;
  const purchaseTimes = account && account.prime_store_purchase_times && typeof account.prime_store_purchase_times === 'object'
    ? account.prime_store_purchase_times : {};
  base.prime_store_items = (Array.isArray(store.items) ? store.items : [])
    .map((item) => normalizeStoreItem(item, storeId))
    .filter((item) => item.commodity_id > 0 && item.item_id > 0)
    .map((item) => ({ ...item, purchase_times: int(purchaseTimes[String(item.commodity_id)]) }));
  base.prime_gift_store_items = (Array.isArray(store.gift_items) ? store.gift_items : [])
    .map((item) => normalizeStoreItem(item, storeId))
    .filter((item) => item.commodity_id > 0 && item.item_id > 0);
  return base;
}

function findStoreItem(commodityId, gift = false) {
  const store = getPrimeStore({ prime: true, prime_level: MAX_PRIME_LEVEL, prime_points: 0 });
  const list = gift ? store.prime_gift_store_items : store.prime_store_items;
  return list.find((item) => Number(item.commodity_id) === Number(commodityId)) || null;
}

function walletBalance(account, useGems) {
  account.wallet = account.wallet || {};
  const raw = useGems
    ? (Number.isFinite(Number(account.wallet.gems)) ? account.wallet.gems : account.gems)
    : (Number.isFinite(Number(account.wallet.coins)) ? account.wallet.coins : account.coins);
  return Math.max(0, Math.trunc(Number(raw) || 0));
}

function setWalletBalance(account, useGems, value) {
  const next = Math.max(0, Math.trunc(Number(value) || 0));
  account.wallet = account.wallet || {};
  if (useGems) {
    account.wallet.gems = next;
    account.gems = next;
  } else {
    account.wallet.coins = next;
    account.coins = next;
  }
}

function makeItem(itemId, count = 1, now = Date.now()) {
  const cnt = Math.max(1, int(count, 1));
  return {
    id: int(itemId),
    cnt,
    expire_time: 0,
    left_use_times: -1,
    history_owned_cnt: cnt,
    left_expire_time: 0,
    item_status: 1,
    acquire_time: Math.floor(now / 1000)
  };
}

function grantOwnedItem(account, itemId, count = 1, now = Date.now()) {
  const id = int(itemId);
  const cnt = Math.max(1, int(count, 1));
  if (!id) throw new Error('invalid_prime_item');
  const list = Array.isArray(account.prime_owned_items) ? account.prime_owned_items : [];
  const existing = list.find((row) => Number(row.id) === id);
  if (existing) {
    existing.cnt = Math.max(0, int(existing.cnt)) + cnt;
    existing.history_owned_cnt = Math.max(int(existing.history_owned_cnt), existing.cnt);
    existing.acquire_time = existing.acquire_time || Math.floor(now / 1000);
  } else {
    list.push(makeItem(id, cnt, now));
  }
  account.prime_owned_items = list;

  // O cliente e os outros handlers da base leem a mochila real. Espelhar aqui
  // faz compra/presente Prime aparecer no inventario do jogo, nao so no estado Prime.
  account.backpack = account.backpack && typeof account.backpack === 'object'
    ? account.backpack : { items: [] };
  account.backpack.items = Array.isArray(account.backpack.items) ? account.backpack.items : [];
  const backpackItem = account.backpack.items.find((row) => Number(row && (row.id || row.item_id)) === id);
  if (backpackItem) {
    backpackItem.id = id;
    backpackItem.cnt = Math.max(0, int(backpackItem.cnt || backpackItem.count)) + cnt;
    if ('count' in backpackItem) backpackItem.count = backpackItem.cnt;
  } else {
    account.backpack.items.push({ id, cnt });
  }

  return makeItem(id, cnt, now);
}

function processedTransactions(account) {
  return Array.isArray(account.prime_processed_transactions) ? account.prime_processed_transactions : [];
}

function rememberTransaction(account, record) {
  const list = processedTransactions(account);
  list.push(record);
  account.prime_processed_transactions = list.slice(-100);
}

function getProcessedTransaction(account, transId) {
  const id = String(transId || '');
  return processedTransactions(account).find((row) => String(row.trans_id || '') === id) || null;
}

function purchase(account, req, now = Date.now()) {
  syncPrimeState(account, now);
  const state = getPrimeState(account, now);
  if (!state.isPrime) throw new Error('prime_required');

  const store = storeConfig();
  const storeId = int(store.store_id, 1) || 1;
  if (int(req.store_id) !== storeId) throw new Error('prime_store_invalid');
  const item = findStoreItem(req.commodity_id, false);
  if (!item) throw new Error('prime_commodity_invalid');

  const transId = String(req.trans_id || '');
  if (transId && transId !== '0') {
    const prior = getProcessedTransaction(account, transId);
    if (prior) return prior.response;
  }

  const useGems = item.gems_price > 0 || !!req.is_gem_cost;
  const price = useGems ? (item.discount_price || item.gems_price) : (item.discount_price || item.coins_price);
  // 1.114 manda moeda/preco no request. Nao confiar no valor do cliente:
  // quando ele informa um preco diferente do catalogo, rejeita a transacao.
  const requestedPrice = int(req.price);
  if (requestedPrice > 0 && requestedPrice !== price) throw new Error('prime_price_mismatch');
  if (int(req.voucher_id) !== 0) throw new Error('prime_voucher_unsupported');
  const balance = walletBalance(account, useGems);
  if (balance < price) throw new Error(useGems ? 'prime_not_enough_gems' : 'prime_not_enough_coins');

  setWalletBalance(account, useGems, balance - price);
  const grant = grantOwnedItem(account, item.item_id, item.award_num, now);
  account.prime_store_purchase_times = account.prime_store_purchase_times || {};
  const key = String(item.commodity_id);
  const purchaseTimes = int(account.prime_store_purchase_times[key]) + 1;
  account.prime_store_purchase_times[key] = purchaseTimes;

  const pointsPerSpend = Math.max(0, Number(store.points_per_spend || 0));
  const pointsChange = pointsPerSpend > 0 && price > 0
    ? addPrimePoints(account, Math.floor(price * pointsPerSpend), now)
    : null;

  const numericTransId = Number(req.trans_id) || now;
  const response = {
    data: {
      trans_id: numericTransId,
      add_item_list: [grant],
      del_item_list: [],
      coins_delta: useGems ? 0 : -price,
      gems_delta: useGems ? -price : 0,
      gop_gems_delta: 0,
      reason: 'TransReason_TransReason_PRIMESTORE_PURCHASE',
      sub_reason: 0,
      gop_gems: 0,
      gop_total_topup: 0,
      gop_total_free: 0,
      exchangeAward: [],
      check_bundle: false
    },
    purchase_times: purchaseTimes,
    points_change: pointsChange
  };
  if (transId && transId !== '0') {
    rememberTransaction(account, { trans_id: transId, response });
  }
  return response;
}

function giftDailyLimit() {
  const store = storeConfig();
  return Math.max(1, int(store.send_gift_num_limited, 1, 100) || 10);
}

function giftQuote(account, req, now = Date.now()) {
  syncPrimeState(account, now);
  const state = getPrimeState(account, now);
  if (!state.isPrime) throw new Error('prime_required');
  const item = findStoreItem(req.commodity_id, true);
  if (!item) throw new Error('prime_gift_commodity_invalid');

  const receiverIds = [...new Set((Array.isArray(req.receiver_account_ids) ? req.receiver_account_ids : [])
    .map(Number).filter((id) => Number.isSafeInteger(id) && id > 0 && id !== Number(account.uid || account.account_id)))];
  if (!receiverIds.length) throw new Error('prime_gift_receiver_required');

  const count = Math.max(1, int(req.commodity_cnt, 1, 99));
  const already = int(account.prime_send_gift_times_today);
  if (already + receiverIds.length > giftDailyLimit()) throw new Error('prime_gift_daily_limit');

  const useGems = item.gems_price > 0 || Number(req.currency_type) !== 0;
  const unitPrice = useGems ? (item.discount_price || item.gems_price) : (item.discount_price || item.coins_price);
  const requestedUnitPrice = int(req.unit_price);
  if (requestedUnitPrice > 0 && requestedUnitPrice !== unitPrice) throw new Error('prime_gift_price_mismatch');
  if (int(req.voucher_id) !== 0) throw new Error('prime_voucher_unsupported');
  const totalPrice = unitPrice * count * receiverIds.length;
  if (walletBalance(account, useGems) < totalPrice) {
    throw new Error(useGems ? 'prime_not_enough_gems' : 'prime_not_enough_coins');
  }
  return { item, receiverIds, count, useGems, unitPrice, totalPrice, already };
}

function finishGift(account, quote, now = Date.now()) {
  const balance = walletBalance(account, quote.useGems);
  setWalletBalance(account, quote.useGems, balance - quote.totalPrice);
  account.prime_send_gift_times_today = quote.already + quote.receiverIds.length;
  account.prime_gift_day_id = dayId(now);

  const store = storeConfig();
  const pointsPerSpend = Math.max(0, Number(store.points_per_spend || 0));
  const pointsChange = pointsPerSpend > 0 && quote.totalPrice > 0
    ? addPrimePoints(account, Math.floor(quote.totalPrice * pointsPerSpend), now)
    : null;

  return {
    remove_ids: [],
    send_gift_times_today: account.prime_send_gift_times_today,
    points_change: pointsChange,
    reason: TRANS_REASON_PRIME_SEND_GIFT
  };
}

function getPrimeDescPayload() {
  const cfg = readConfig();
  return {
    prime_setting: { is_open: cfg.enabled !== false },
    prime_level: getLevels().map((row) => ({ ...row })),
    prime_privilege: PRIME_PRIVILEGES.map((row) => ({ ...row })),
    prime_cdn: Array.isArray(cfg.cdn) ? cfg.cdn.map((row) => ({ ...row })) : [],
    prime_leaderboard: Array.isArray(cfg.leaderboard) ? cfg.leaderboard.map((row) => ({ ...row })) : [],
    prime_festival: Array.isArray(cfg.festivals) ? cfg.festivals.map((row) => ({ ...row })) : [],
    prime_festival_award: Array.isArray(cfg.festival_awards) ? cfg.festival_awards.map((row) => ({ ...row })) : [],
    prime_event_descs: Array.isArray(cfg.events) ? cfg.events.map((row) => ({ ...row })) : []
  };
}

module.exports = {
  CONFIG_PATH,
  MAX_PRIME_LEVEL,
  DEFAULT_SHARE_LIMIT,
  PRIME_PRIVILEGES,
  FIELDS,
  TRANS_REASON_PRIME_STORE_PURCHASE,
  TRANS_REASON_PRIME_UPGRADE_AWARD,
  TRANS_REASON_PRIME_SEND_GIFT,
  readConfig,
  normalizeLevel,
  normalizePoints,
  levelForPoints,
  monthId,
  dayId,
  shareLimit,
  syncPrimeState,
  unlockedPrivileges,
  getPrimeState,
  addPrimePoints,
  getAccountInfo,
  getFestivalAccountInfo,
  getPrimeStore,
  findStoreItem,
  makeItem,
  grantOwnedItem,
  walletBalance,
  setWalletBalance,
  purchase,
  giftQuote,
  finishGift,
  giftDailyLimit,
  getPrimeDescPayload
};
