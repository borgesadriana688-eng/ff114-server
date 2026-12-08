'use strict';
const crypto = require('crypto');
const catalog = require('../../config/commerce114.json');
const START = 1767225600, END = 1924991999;
// StoreDesc.type_override is matched against StoreTableDesc.table_type by the
// 1.114.1 client. Keep these numeric identifiers aligned with LoginDesc.
const STORE_TABLE_TYPE = Object.freeze({ featured: 1, prime: 2, fashion: 3, weapons: 4, collection: 5 });
const error = (message, status = 400) => Object.assign(new Error(message), { status });
const validCount = (n, max) => Number.isSafeInteger(Number(n)) && Number(n) > 0 && Number(n) <= max;
const wallet = a => ({ coins: Number(a.wallet?.coins ?? a.coins) || 0, gems: Number(a.wallet?.gems ?? a.gems) || 0 });
const chest = id => catalog.chests.find(c => c.id === Number(id));
function desc() {
  return { gacha_desc_list: catalog.chests.map(c => ({ chest_id: c.id,
    chest_type: { chest_id: c.id, chest_sub_id: c.id, priority: 10 - c.id,
      chest_name: c.name, coin_type: c.coin, once_price: c.one, ten_price: c.ten,
      once_num: 1, ten_num: 10, start_time: '2026-01-01 00:00:00', end_time: '2030-12-31 23:59:59',
      start_time_stamp: START, end_time_stamp: END, type: c.type,
      forge_tab_id: c.type === 1 ? 1 : 0, show_model_male: c.pool.find(p => p.id !== catalog.token).id,
      chest_model_id: c.pool.find(p => p.id !== catalog.token).id,
      // OB50 RefreshPreviewSceneCtx dereferences show_type before updating the
      // tabs, prices or prizes. An omitted uint[] remains null in this client.
      show_type: [0], // UIGachaSceneShowType.Normal, native APK + V2 dump.
      // Poster Royales have no visible prize grid. APK OnPurchaseResult routes
      // animation_type=1 to PlayDropBoxAnim (EFFECT_GACHA_DRAW_ANIM in the OBB).
      // The zero default takes GenRewardIndexList, which can exit without a result.
      animation_type: c.type === 0 ? 1 : 0,
      max_reward_id: c.pool.findIndex(p => p.id !== catalog.token) + 1,
      drop_probability_switch: true, rare_item_max: c.pool.length, lucky_hide: true },
    item_list_with_jackpot: [{ jackpot: 0, items: c.pool.map((p, i) => ({ item_id: p.id,
      id: i + 1, item_type: 1, item_num: p.cnt, is_show: true, reward_level: 3,
      token_flag: p.id === catalog.token })) }],
    chest_rules: [{ chest_id: c.id, chest_sub_id: c.id, language: 'pt-br', chest_name: c.name,
      chest_rule: 'Prêmios permanentes. Cada giro é independente; itens podem se repetir. Consulte as probabilidades.' }]
  })) };
}
function store(account = {}) {
  const featured = catalog.store.filter(s => s.category === 'featured' || s.category === 'prime').slice(0, 9);
  const rows = [...catalog.store].sort((a, b) => {
    const order = { featured: 0, prime: 1, fashion: 2, weapons: 3, collection: 4 };
    return (order[a.category] ?? 9) - (order[b.category] ?? 9) || a.id - b.id;
  });
  return { store_items: rows.map((s, i) => ({ store_id: s.id, item_id: s.id,
    sort_id: i + 1, gems_price: s.gems, coins_price: 0, award_num: 1,
    added_time: '2026-01-01 00:00:00', expire_time: '2030-12-31 23:59:59', expire_timestamp: END,
    limited_purchase_times: 1, purchase_times: Number(account.commerce114?.purchases?.[s.id]) || 0,
    display_rare: catalog.items[s.id]?.Rare || 3,
    tag_type: featured.some(x => x.id === s.id) ? 2 : (i < 9 ? 3 : 0),
    is_recommended: featured.some(x => x.id === s.id), is_new: featured.some(x => x.id === s.id),
    type_override: String(STORE_TABLE_TYPE[s.category] || STORE_TABLE_TYPE.collection) })) };
}
function info(account = {}) {
  const stats = account.commerce114?.draws || {};
  const week = Math.floor(Date.now() / 604800000);
  return { gacha_info_list: catalog.chests.map(c => ({ chest_id: c.id,
    total_lottery_count: stats[c.id]?.total || 0,
    lottery_count_weekly: stats[c.id]?.week === week ? stats[c.id].weekly : 0,
    next_free_time: END, first_max_reward_lottery_count: -1 })) };
}
function probability(req) {
  const c = chest(req.chest_id); if (!c) throw error('Royale inválido');
  // DECIMAL_TWO_AFTER_POINT: 100.00% is represented by 10000.
  return { probability_type: 2, level_pr: [{ level: 0,
    item_prs: c.pool.map(p => ({ item_id: p.id, item: { id: p.id, cnt: p.cnt }, probability: p.weight })) }] };
}
function exchanges(a = {}) {
  const x = catalog.exchange;
  return { chest_special_exchange_descs: [{ forge_tab_id: x.tab, id: x.id, tab_name: 'Royale Especial',
    item_id: x.reward, item_num: 1, sort_id: 1, reward_level: 3,
    added_time: '2026-01-01 00:00:00', expire_time: '2030-12-31 23:59:59',
    exchange_items: [{ award_type: 1, award_id: catalog.token, award_num: x.cost }],
    purchase_times: a.commerce114?.exchanges || 0 }] };
}
function createService(db, randomInt = crypto.randomInt) {
  db.exec(`CREATE TABLE IF NOT EXISTS wing114_purchases (
    account_id INTEGER NOT NULL, trans_id TEXT NOT NULL, signature TEXT NOT NULL,
    response TEXT NOT NULL, PRIMARY KEY(account_id, trans_id))`);
  const read = db.prepare('SELECT state FROM accounts WHERE account_id = ?');
  const save = db.prepare('UPDATE accounts SET state = ? WHERE account_id = ?');
  const cached = db.prepare('SELECT * FROM wing114_purchases WHERE account_id = ? AND trans_id = ?');
  const receipt = db.prepare('INSERT INTO wing114_purchases VALUES (?, ?, ?, ?)');
  function grant(a, id, cnt, changes, seen = new Set()) {
    const item = catalog.items[id]; if (!item || seen.has(id)) throw error('Prêmio não configurado');
    const bundles = catalog.bundles[id];
    if (bundles?.length) {
      const nested = new Set(seen); nested.add(id);
      for (const r of bundles) grant(a, r.id, r.cnt * cnt, changes, nested);
      return;
    }
    let owned = a.commerce_owned_items.find(i => i.id === id);
    if (!owned) { owned = { id, cnt: 0, history_owned_cnt: 0, left_use_times: -1, item_status: 1 }; a.commerce_owned_items.push(owned); }
    owned.cnt = item.IsUnique ? 1 : owned.cnt + cnt;
    owned.history_owned_cnt += cnt;
    changes.push({ id, cnt, left_use_times: -1, item_status: 1 });
  }
  function mutate(uid, action, req) {
    return db.transaction(() => {
      const row = read.get(uid); if (!row) throw error('Conta indisponível', 401);
      const a = JSON.parse(row.state || '{}');
      const cash = wallet(a);
      a.commerce114 ||= { purchases: {}, draws: {}, exchanges: 0 };
      a.commerce_owned_items ||= [];
      const adds = [], dels = []; let response, coin = '', cost = 0, tid, signature;
      if (action === 'purchase') {
        // Some compatible clients send trans_id=0 (or omit it) and the
        // displayed price can differ from the server catalogue after a
        // local price/balance adjustment. Use a server-generated id when
        // needed, and always charge the authoritative catalogue price.
        tid = String(req.trans_id || '0');
        if (!/^[1-9][0-9]{0,19}$/.test(tid) || BigInt(tid) > 18446744073709551615n) {
          tid = BigInt('0x' + crypto.randomBytes(8).toString('hex')).toString();
          if (tid === '0') tid = '1';
        }
        const count = Number(req.cnt || 1);
        signature = JSON.stringify([req.store_item_id, count, Number(req.currency_type || 0)]);
        const prior = cached.get(uid, tid);
        if (prior) {
          if (prior.signature !== signature) throw error('Transação já utilizada', 409);
          return { account: a, response: JSON.parse(prior.response), replay: true };
        }
        const s = catalog.store.find(s => s.id === Number(req.store_item_id));
        if (!s || count !== 1 || Number(req.currency_type) !== 2) throw error('Compra inválida');
        if (a.commerce114.purchases[s.id]) throw error('Limite de compra atingido', 409);
        coin = 'gems'; cost = s.gems;
        grant(a, s.id, 1, adds); a.commerce114.purchases[s.id] = 1;
      } else if (action === 'draw') {
        const c = chest(req.chest_id);
        if (!c || Number(req.chest_sub_id) !== c.id || ![1, 2].includes(Number(req.gacha_type)) || Number(req.consume_type) !== 3) throw error('Giro inválido');
        const num = Number(req.gacha_type) === 2 ? 10 : 1;
        coin = c.coin === 1 ? 'coins' : 'gems'; cost = num === 10 ? c.ten : c.one;
        const goods = [], showItemIds = [];
        for (let i = 0; i < num; i++) {
          let r = randomInt(10000), chosen;
          for (const p of c.pool) { r -= p.weight; if (r < 0) { chosen = p; break; } }
          if (!chosen) throw error('Tabela de probabilidades inválida', 500);
          grant(a, chosen.id, chosen.cnt, adds);
          // Native UpdateMonthMaxRewardCount dereferences this array before
          // dispatching the result UI. IDs reference GachaShowItem.id, not items.
          showItemIds.push(c.pool.indexOf(chosen) + 1);
          goods.push({ origin_award_type: 1, origin_award_id: chosen.id, origin_award_num: chosen.cnt,
            dest_award_type: 1, dest_award_id: chosen.id, dest_award_num: chosen.cnt });
        }
        const week = Math.floor(Date.now() / 604800000);
        const stat = a.commerce114.draws[c.id] ||= { total: 0, weekly: 0, week };
        if (stat.week !== week) { stat.week = week; stat.weekly = 0; }
        stat.total += num; stat.weekly += num;
        response = { lottery_goods: goods, reward_goods_rare_ids: showItemIds, lottery_count_weekly: stat.weekly,
          total_lottery_count: stat.total, next_free_time: END,
          has_big_reward: goods.some(g => g.origin_award_id === c.pool.find(p => p.id !== catalog.token).id) };
      } else if (action === 'exchange') {
        const x = catalog.exchange;
        if (Number(req.forge_tab_id) !== x.tab || Number(req.id) !== x.id || !validCount(req.exchange_cnt, 10)) throw error('Troca inválida');
        const num = Number(req.exchange_cnt), owned = a.commerce_owned_items.find(i => i.id === catalog.token);
        if (!owned || owned.cnt < num * x.cost) throw error('Tokens insuficientes', 409);
        owned.cnt -= num * x.cost; dels.push({ id: catalog.token, cnt: num * x.cost });
        grant(a, x.reward, num, adds); a.commerce114.exchanges += num;
        response = { purchase_times: a.commerce114.exchanges };
      } else throw error('Operação inválida');
      if (coin) {
        if (!Number.isSafeInteger(cash[coin]) || cash[coin] < cost) throw error('Saldo insuficiente', 409);
        cash[coin] -= cost;
      }
      Object.assign(a, cash); a.wallet = { ...(a.wallet || {}), ...cash };
      const data = { trans_id: tid || String(Date.now()), add_item_list: adds, del_item_list: dels,
        coins_delta: coin === 'coins' ? -cost : 0, gems_delta: coin === 'gems' ? -cost : 0, check_bundle: true };
      if (action === 'purchase') response = { data, ...cash };
      if (action === 'exchange') response.data = data;
      save.run(JSON.stringify(a), uid);
      if (action === 'purchase') receipt.run(uid, tid, signature, JSON.stringify(response));
      return { account: a, response };
    }).immediate();
  }
  return { mutate };
}
let live;
function execute(action, req, ctx) {
  if (!ctx.account) throw error('Autenticação necessária', 401);
  live ||= createService(require('../db/accounts').db);
  if (action === 'purchase' && ctx.rawRequest) {
    const t = require('../protocol/protos').lookup('wing114.proto_CSPurchaseReq');
    req.trans_id = t.decode(ctx.rawRequest).trans_id.toString();
  }
  const result = live.mutate(Number(ctx.account.uid || ctx.account.account_id), action, req);
  Object.assign(ctx.account, result.account);
  const bus = require('../bus/instance').getBus();
  if (bus && !result.replay) bus.publishPS('player.updated', 'PlayerUpdated', { account_id: Number(ctx.account.uid) })
    .catch(e => ctx.logger.warn(`[commerce114] update: ${e.message}`));
  return result.response;
}
module.exports = { catalog, desc, store, info, probability, exchanges, createService, execute };
