'use strict';

// Pure domain model. Run mutations inside the store's SQLite transaction.
// Never accept progress, item IDs or prices from a client request.
const DEFAULT_CONFIG = require('./naruto-pass.json');
const clone = value => JSON.parse(JSON.stringify(value));
function fail(message, status = 400) { const e = new Error(message); e.status = status; throw e; }
function uint(value, name, max = 0xffffffff) {
  if (!Number.isSafeInteger(value) || value < 0 || value > max) fail(`Invalid ${name}`);
  return value;
}
function createPass(config = DEFAULT_CONFIG) {
  const c = clone(config);
  uint(c.eventId, 'event'); uint(c.maxLevel, 'maxLevel', 200);
  if (c.maxLevel < 2 || c.expPerLevel !== 100) fail('OB50 requires 100 EXP per level');
  for (const k of ['premiumPrice', 'premiumPlusPrice', 'levelPrice', 'premiumPlusLevels', 'dailyLoginExp', 'freeCoinsPerLevel', 'premiumCoinsPerLevel']) uint(c[k], k, 1000000);
  if (c.premiumPlusPrice < c.premiumPrice || c.endTimestamp <= c.startTimestamp) fail('Invalid pass configuration');
  const maxExp = (c.maxLevel - 1) * c.expPerLevel;
  const skinMap = new Map();
  for (const s of c.skins) {
    uint(s.level, 'reward level', c.maxLevel); uint(s.track, 'track', 1); uint(s.itemId, 'item');
    if (!s.level || !s.itemId || skinMap.has(`${s.level}:${s.track}`)) fail('Invalid or duplicate reward');
    skinMap.set(`${s.level}:${s.track}`, s);
  }
  const active = now => { if (now < c.startTimestamp || now >= c.endTimestamp) fail('Passe fora do periodo ativo', 409); };
  const grade = state => Math.min(c.maxLevel, Math.floor(state.exp / 100) + 1);
  const award = (level, track) => {
    const skin = skinMap.get(`${level}:${track}`);
    return skin ? {award_type: 1, award_id: skin.itemId, award_num: 1, award_expire_time: 0}
      : {award_type: 2, award_id: 0, award_num: track ? c.premiumCoinsPerLevel : c.freeCoinsPerLevel};
  };
  function initial(account, now) {
    // Preserve legacy paid entitlement, but do not reinterpret old badges as EXP.
    return {version: 1, event_id: c.eventId, exp: 0,
      status: account.elite_pass ? (account.ep_bundle ? 2 : 1) : 0,
      claimed: {}, inventory: {}, created_at: now, login_day: Math.floor(now / 86400),
      purchase_count: 0, purchased_levels: 0, purchase_day: Math.floor(now / 86400),
      level_purchase_today: 0, sequence: 0};
  }
  function validate(state) {
    if (state.version !== 1 || state.event_id !== c.eventId) fail('Incompatible pass state', 409);
    uint(state.exp, 'stored EXP', maxExp); uint(state.status, 'stored pass', 2);
    if (!state.claimed || !state.inventory) fail('Invalid persisted pass state', 500);
  }
  function login(state, now) {
    active(now); validate(state);
    const day = Math.floor(now / 86400);
    // Only observed login days count; no retrospective reward for offline days.
    if (day > state.login_day) {
      state.exp = Math.min(maxExp, state.exp + c.dailyLoginExp);
      state.login_day = day;
    }
  }
  function balance(account, key) {
    const n = account.wallet?.[key] ?? account[key] ?? 0;
    return uint(n, `saldo ${key}`, 0x7fffffff);
  }
  function currency(account, key, delta) {
    const value = balance(account, key) + delta;
    if (value < 0) fail('Diamantes insuficientes', 409);
    uint(value, `saldo ${key}`, 0x7fffffff);
    account.wallet = {...account.wallet, [key]: value}; account[key] = value;
  }
  function purchase(state, account, req, now) {
    active(now); validate(state);
    if (req.is_customized_discount || req.is_repurchase_discount) fail('Desconto indisponivel', 409);
    const desired = req.is_bundle ? 2 : 1;
    if (state.status >= desired) return {}; // repeated request never charges again
    const amount = desired === 1 ? c.premiumPrice : c.premiumPlusPrice - (state.status === 1 ? c.premiumPrice : 0);
    currency(account, 'gems', -amount);
    state.status = desired; state.purchase_count++;
    if (desired === 2) state.exp = Math.min(maxExp, state.exp + c.premiumPlusLevels * 100);
    account.elite_pass = true; account.ep_bundle = desired === 2;
    account.ep_purchase_state_version = 1; account.ep_purchase_active = true;
    account.ep_purchase_time = now;
    return {};
  }
  function purchaseLevels(state, account, req, now) {
    active(now); validate(state);
    const count = uint(req.count, 'quantidade de niveis', c.maxLevel);
    if (!count || state.exp + count * 100 > maxExp) fail('Quantidade de niveis invalida');
    currency(account, 'gems', -count * c.levelPrice);
    state.exp += count * 100; state.purchased_levels += count;
    const day = Math.floor(now / 86400);
    if (state.purchase_day !== day) { state.purchase_day = day; state.level_purchase_today = 0; }
    state.level_purchase_today += count;
    return {};
  }
  function claim(state, account, req, now) {
    active(now); validate(state);
    // No cyclic rewards are advertised. Never manufacture a repeatable max reward.
    if (req.claim_max_reward) fail('Este passe nao possui recompensa ciclica', 409);
    const selections = req.unlock_reward;
    if (!Array.isArray(selections) || !selections.length || selections.length > c.maxLevel * 2) fail('Resgate invalido');
    const wanted = new Map();
    for (const r of selections) {
      uint(r.id, 'nivel', c.maxLevel); uint(r.is_ep, 'trilha', 1);
      if (!r.id || r.id > grade(state) || (r.is_ep && !state.status)) fail('Recompensa ainda bloqueada', 409);
      wanted.set(`${r.id}:${r.is_ep}`, r);
    }
    const awards = [], add = []; let coins = 0;
    // Validate everything before touching state; the adapter also rolls back failures.
    const unclaimed = [...wanted].filter(([key]) => !state.claimed[key]);
    for (const [, r] of unclaimed) { const a = award(r.id, r.is_ep); if (a.award_type === 2) coins += a.award_num; }
    if (coins) currency(account, 'coins', coins);
    account.backpack = account.backpack || {}; account.backpack.items = account.backpack.items || [];
    for (const [key, r] of unclaimed) {
      const a = award(r.id, r.is_ep);
      if (a.award_type === 1) {
        const item = {id: a.award_id, cnt: 1, expire_time: 0, left_use_times: -1, history_owned_cnt: 1, item_status: 1};
        // Unique skins must never be multiplied by retries or pre-existing ownership.
        if (!account.backpack.items.some(i => Number(i.id) === item.id)) account.backpack.items.push(item);
        state.inventory[item.id] = item; add.push(item);
      }
      state.claimed[key] = now; awards.push(a);
    }
    if (unclaimed.length) state.sequence++;
    return {awards, exchange_awards: {trans_id: state.sequence, add_item_list: add, del_item_list: [], coins_delta: coins, gems_delta: 0}};
  }
  function info(state, now) {
    validate(state); const level = grade(state), rewards = [];
    for (let n = 1; n <= c.maxLevel; n++) for (let t = 0; t < 2; t++) rewards.push({unlock_id: n, is_ep: t,
      status: state.claimed[`${n}:${t}`] ? 2 : (n <= level && (!t || state.status) ? 1 : 0)});
    return {owned_pass: state.status > 0, owned_fp_challenge: state.status === 2,
      ep_event_id: c.eventId, start_time: c.startTimestamp, end_time: c.endTimestamp,
      ep_badge: c.expItemId, exp: state.exp, unlock_status: state.status === 2 ? 3 : state.status,
      current_pass_status: state.status, rewards, challenges: [],
      purchase_badge_count_today: state.purchase_day === Math.floor(now / 86400) ? state.level_purchase_today : 0,
      purchase_ep_count: state.purchase_count, daily_reset_time: (Math.floor(now / 86400) + 1) * 86400,
      week: Math.max(1, Math.floor((now - c.startTimestamp) / 604800) + 1), daily_process: {challenge_num: 0, daily_process_status: []}};
  }
  function descriptions() {
    const goods = Array.from({length:c.maxLevel}, (_, ix) => ({ep_event_id:c.eventId, level:ix+1,
      fp_award:award(ix+1,0), show_fp_award:skinMap.has(`${ix+1}:0`)?1:0,
      bp_award1:award(ix+1,1), show_bp_award1:skinMap.has(`${ix+1}:1`)?1:0,
      bp_award2:{award_type:0}, show_bp_award2:0, show_cdn:''}));
    return {event_setting:{ep_event_id:c.eventId, ep_event_name:c.name, ep_badge:c.expItemId,
      start_time:new Date(c.startTimestamp*1000).toISOString(),end_time:new Date(c.endTimestamp*1000).toISOString(),
      start_timestamp:c.startTimestamp,end_timestamp:c.endTimestamp,lobby_icon:c.lobbyIcon,bp_icon:c.lobbyIcon,
      interval2:c.maxLevel,completion_per_round:0,completion_per_day:0,interact_exp:0,interact_receive:0,interact_give:0},
      // UpdateCycleRewardData divides by cycle_level even below the threshold.
      // Nonzero sentinel period; no award or EXP beyond maxLevel is advertised.
      event_expression:{ep_event_id:c.eventId},goods,cycle_goods:{ep_event_id:c.eventId,cycle_level:10,award:{award_type:0}},
      price:{ep_event_id:c.eventId,cost_value:c.premiumPrice,discount_value:c.premiumPrice,
        bundle_value:c.premiumPlusPrice,bundle_discount_value:c.premiumPlusPrice,bundle_exp:c.premiumPlusLevels*100,
        exp_value:c.levelPrice,exp_discount_value:c.levelPrice,exp_id:c.expItemId,
        premium_show_award_levels:'1;5;10;15;20;25;30;35;40;43;46;50'},
      subscribe:{ep_event_id:c.eventId,is_subscribe_open:false},daily_challenge:[],weekly_challenge:[],weekly_challenge_pool:[]};
  }
  return {config:c,initial,validate,login,grade,award,purchase,purchaseLevels,claim,info,descriptions};
}
module.exports = {createPass};
