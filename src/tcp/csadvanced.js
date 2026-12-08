'use strict';

/**
 * Decode a CS custom-room ADVANCED-settings blob (`cs_advanced_setting`) into a match-settings
 * overlay: a per-round base-coin economy table, the shop allow-list (with host-set prices), and the
 * economy EVENT bonuses. This is the advanced counterpart to the simple-mode bit decoder in
 * roomsettings.js — the two are merged in handlers/RoomStart.js (advanced overrides round count +
 * economy and supplies the shop; simple mode still carries HP / speed / jump / flags).
 *
 * WIRE (IDA-verified against the authoritative reader InitCSShopSettingFromBytes @0x6388B44 and the
 * writer GenerateADCSSettingBytes @0x6379644; all little-endian):
 *
 *   [u8  storeCount]
 *   storeCount × { u8 storeKey, u8 priceStep }     // storeKey = RoomCreate_CSShop.csv INDEXID (1..113)
 *                                                  //   realPrice = priceStep × CS_SHOP_COST_INTERVAL (50)
 *   [u8  ecoCount]
 *   ecoCount  × { u8 eventId, u8 stepIndex }       // eventId = RoomCreateCSEco.csv indexid
 *                                                  //   realCoins = Min + stepIndex × Step  (Min/Step from that CSV)
 *   [u8  roundCount]
 *   roundCount × { i32 perRoundBaseCoin }          // RAW coins (the only un-scaled values in the blob)
 *
 * KEY FACT: the per-store u8 key is the CSV *indexid* (1..113), NOT the item DataID — real DataIDs
 * like 1201/1401/2401 exceed a byte, so the client packs the small row index and we translate it
 * back to the DataID via RoomCreate_CSShop.csv (whose `itemid` col is a compound
 * "<dataId>;<ammo>-<count>;<attachments...>"). See memory cs-room-economy.md.
 */

const TABLE = require('../../config/roomsettings114.json').advanced;
const logger = require('../logger');

// CustomRoomCSShopCostInterval — the price divisor the client packs shop costs by (realPrice =
// priceStep × 50). IDA-verified from GameVarDef::.cctor @0x5A85A90 (#0x32). It is a GameVar and can
// in principle be overridden by a shipped config row; 50 is the shipped-binary baseline.
const CS_SHOP_COST_INTERVAL = TABLE.shop_cost_interval;

// eco eventId (RoomCreate_CSEco.csv indexid) -> the match server's wireEvents JSON key. Only the six
// open=true economy rows (152..157) are events; 151 (CS_PhasePrepareTime, open=false) is the buy
// timer, not a coin bonus, so it is deliberately absent.
const ECO_EVENT_KEY = {
  152: 'win_round',    // CS_GainCashWinning
  153: 'per_kill',     // CS_GainCashKilling
  154: 'loss_round',   // CS_GainCashLosing
  155: 'loss_streak2', // CS_GainCashLosingStreak_2
  156: 'loss_streak3', // CS_GainCashLosingStreak_3
  157: 'first_blood'   // CS_FirstBloodBonus
};

// eventId -> { name, min, step }, loaded from RoomCreate_CSEco.csv. The blob stores each event as a
// step index; realCoins = min + stepIndex × step. With this populated the decoder emits `events` and
// the match server applies the host's overrides (defaults still equal the economy.go consts).
const ECO_STEP = Object.fromEntries(TABLE.economy
  .filter(row => ECO_EVENT_KEY[row.indexid] && row.open === 'true')
  .map(row => [Number(row.indexid), {name:ECO_EVENT_KEY[row.indexid],
    min:Number(row.min), max:Number(row.max), step:Number(row.step)}]));

// Items the match server can't yet PLACE (special-reload weapons, a scope sold as an item, and
// deployables/gadgets that need dedicated slots or spawn logic). They are dropped from the shop
// allow-list here — Node is authoritative for the catalogue, so a host who selects one simply
// doesn't see it, and the match server never receives an item it would mis-slot. See the shop-item
// feasibility map (docs / workflow) for why each is hard.
const QUARANTINE = new Set([
  23,   // M79        — launcher ammo 207, single-shot
  37,   // Gatling    — ammo 210, spin-up, 1200 clip
  100,  // Flamethrower — fuel 214, continuous drain
  537,  // Thermal sight — a scope ATTACHMENT, not a loadout item
  38,   // Grappling gun — gadget weapon
  607,  // Anti-mine magnetic field
  1006, // Personal UAV controller
  1202, // T-brick wall (deployable)
  1401, // Landmine (deployable)
  1601, // Fly shoe / jetpack (passive gadget)
  1602, // Double-jump shoe (passive gadget)
  2102, // Mini-sentry turret (deployable + AI)
  2401  // Dummy decoy (deployable)
]);

// Named OBB columns avoid shifted index/limitation fields from the old CSV layout.
const SHOP_BY_INDEX = new Map(TABLE.shop.filter(row => row.open === 'true').map(row => {
  const tokens = row.itemid.split(';'), ammoPair = (tokens[1] || '').split('-');
  return [Number(row.indexid), {
    itemId:Number(tokens[0]), ammo:ammoPair.length === 2 ? Number(ammoPair[0]) : 0,
    ammoCount:ammoPair.length === 2 ? Number(ammoPair[1]) : 0,
    filter:Number(row.filter), typeTab:Number(row.typeTab), limitation:Number(row.limitation),
    bonus:!!row.bonus && row.bonus !== '0'
  }];
}));
const ITEM_TYPE = new Map(Object.entries(TABLE.item_types).map(([id,type]) => [Number(id),type]));

// ItemTable `type` values used below.
const IT_CONSUMABLE = 1;
const IT_HELMET = 2;
const IT_VEST = 4;
const IT_GRENADE = 8;
const ITEM_MUSHROOM = 709;
const ITEM_GLOO = 1201;

/**
 * Resolve the loadout `slotKind` the match server places an item into, from its ammo + shop filter
 * (1 weapon / 2 armour|utility / 4 throwable) + ItemTable type. Returns null for anything the match
 * server can't place (caller drops it). NOTE: typeTab is deliberately NOT used — it is unreliable in
 * this CSV (Sickle=8, several rifles=4, gloo/turret=3).
 */
function resolveSlotKind(itemId, ammo, filter, itemType) {
  if (QUARANTINE.has(itemId)) return null;
  switch (filter) {
    case 1: // weapon
      if (ammo === 202) return 'secondary';                 // pistols equip in the secondary slot
      if (ammo === 201 || ammo === 203 || ammo === 204 || ammo === 205) return 'primary';
      if (ammo === 0) return 'melee';                       // sickle (only non-quarantined ammo-less gun)
      return null;                                          // exotic ammo (207/210/214) — shouldn't reach here (quarantined)
    case 2: // armour / utility
      if (itemType === IT_VEST) return 'vest';
      if (itemType === IT_HELMET) return 'helmet';
      if (itemType === IT_CONSUMABLE) return 'consumable';  // armour repair kit / adrenaline
      return null;
    case 4: // throwable
      if (itemId === ITEM_MUSHROOM) return 'consumable';    // instant-EP path (match server special-cases 709)
      if (itemId === ITEM_GLOO) return 'building';          // gloo wall -> its own Building slot
      if (itemType === IT_GRENADE) return 'grenade';        // frag / flash / smoke
      return null;
    default:
      return null;
  }
}

/**
 * Decode a `cs_advanced_setting` buffer into an overlay, or null when empty/malformed.
 * Room validation rejects malformed advanced settings before creating/changing/starting a room.
 *
 * @returns {null | {
 *   roundCount: number,
 *   perRoundBase: number[],                 // -> economy table (table[0] = starting money)
 *   shopItems: Array<{ item_id, price, filter, limitation, bonus, ammo, slot_kind }>,
 *   events: object|undefined,               // undefined until RoomCreateCSEco.csv is captured
 *   dropped: number[]                        // itemIds the host selected but we can't place (for logging)
 * }}
 */
function decodeAdvanced(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 3) return null;
  let o = 0;
  const u8 = () => { if (o + 1 > buf.length) throw new RangeError('u8 past end'); return buf.readUInt8(o++); };
  const i32 = () => { if (o + 4 > buf.length) throw new RangeError('i32 past end'); const v = buf.readInt32LE(o); o += 4; return v; };
  try {
    // --- store section: allowed shop items + host prices ---
    const storeCount = u8();
    const shopItems = [];
    const dropped = [];
    const seenItems = new Set();
    for (let i = 0; i < storeCount; i += 1) {
      const idx = u8();
      const step = u8();
      if (seenItems.has(idx)) throw new RangeError('duplicate shop index');
      seenItems.add(idx);
      if (step * CS_SHOP_COST_INTERVAL > TABLE.max_shop_cost) throw new RangeError('shop price out of range');
      const meta = SHOP_BY_INDEX.get(idx);
      if (!meta) { dropped.push(idx); continue; }           // unknown row index -> skip
      const slotKind = resolveSlotKind(meta.itemId, meta.ammo, meta.filter, ITEM_TYPE.get(meta.itemId) || 0);
      if (!slotKind) { dropped.push(meta.itemId); continue; } // quarantined / unplaceable -> drop
      shopItems.push({
        item_id: meta.itemId,
        price: step * CS_SHOP_COST_INTERVAL,
        filter: meta.filter,
        limitation: meta.limitation,
        bonus: meta.bonus,
        ammo: meta.ammo,
        slot_kind: slotKind
      });
    }

    // --- eco section: event bonuses (stored as step indices) ---
    const ecoCount = u8();
    const events = {};
    const seenEvents = new Set();
    for (let i = 0; i < ecoCount; i += 1) {
      const evId = u8();
      const step = u8();
      const es = ECO_STEP[evId];
      if (seenEvents.has(evId)) throw new RangeError('duplicate economy index');
      seenEvents.add(evId);
      if (es) {
        const amount = es.min + step * es.step;
        if (amount > es.max) throw new RangeError('economy value out of range');
        events[es.name] = amount;
      }
    }

    // --- round section: raw per-round base-coin table ---
    // Native values are signed i32; negative values cannot be sent to the runtime's []uint32.
    const roundCount = u8();
    if (!roundCount || roundCount > TABLE.max_rounds) throw new RangeError('round count out of range');
    const perRoundBase = [];
    for (let i = 0; i < roundCount; i += 1) {
      const coins = i32();
      if (coins < 0) throw new RangeError('negative round money');
      perRoundBase.push(coins);
    }
    if (o !== buf.length) throw new RangeError('trailing advanced settings');

    return {
      roundCount,
      perRoundBase,
      shopItems,
      events: Object.keys(events).length ? events : undefined,
      dropped
    };
  } catch (e) {
    logger.warn(`[csadvanced] blob decode failed (${e.message}) — falling back to simple mode`);
    return null;
  }
}

module.exports = {
  decodeAdvanced,
  resolveSlotKind,
  CS_SHOP_COST_INTERVAL,
  QUARANTINE,
  SHOP_BY_INDEX,
  ITEM_TYPE,
  ECO_STEP
};
