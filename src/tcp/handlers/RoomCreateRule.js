'use strict';

// ROOM / ROOM_CREATE_RULE (subcmd 32). The client sends this with an EMPTY body when the room
// center / room list opens (COW::UIModelCustomRoom::RequestRoomCreateRules). The response's two
// lists set IsRoomCreateRulesInited + IsRoomCreateRuleDropInited, which gate
// UIRoomListController::OnBtnRoomCreate — WITHOUT this reply the Create button does nothing for
// Normal(room_type=1) / League(room_type=2) modes (Pet Rumble tab5 / Pet Mania tab3 bypass the
// gate with client-baked rules, which is why only those worked). See docs/custom-room-design.md.
//
// The create dialog is FULLY server-driven: the mode list (GetModeIDListByRoomType), the map
// grid (GetMapIDListByGameModeAndRoomType), members/spectators and the group toggles are ALL
// built from this response. Map/mode pairs below are checked against OBB 1.114.1 MapConfig;
// capacities describe the supported server limits. mapConfigId = map_id*1000 + game_mode.
const { EProtocol, ECustomRoom } = require('../protocol');
const { capacityOptions } = require('../roomconfig114');

// ═══════════════════════════════════════════════════════════════════
// game_mode e map_id que o cliente conhece:
//   game_mode 1  = Battle Royale  (IsBRMode() no cliente)
//   game_mode 15 = Clash Squad    (IsCSMode() no cliente)
//   map_id 1     = Bermuda        (BR/CS)
//   map_id 11    = FightClub      (Gladiadores)
// mapConfigId = map_id * 1000 + game_mode
//   1001 = Bermuda BR
//   1015 = Bermuda CS
//   11043 = FightClub
// ═══════════════════════════════════════════════════════════════════

const MAP_BERMUDA = 1;
const MAP_FIGHTCLUB = 11;

// CS (Clash Squad) — regras já existentes.
const CS_MODE = 15;

// BR custom rooms use the separate Battle Royale runtime selected by RoomStart.
const BR_MODE  = 1;

// group_mode: 0 Solo, 1 Duo, 3 Squad/Quad, 5 Hexa
const GROUP_SOLO  = 0;
const GROUP_DUO   = 1;
const GROUP_SQUAD = 3;

const ROOM_TYPE_CASUAL = 1;
const ROOM_TYPE_LEAGUE = 2;

// One CS create rule for the given room_type (Normal / League). members[0] is the default; we
// offer 4v4 down to 1v1 (total counts) so the host can pick a team size.
function csRule(roomType) {
  return {
    map_id: MAP_BERMUDA,
    game_mode: CS_MODE,
    group_mode: GROUP_SQUAD,
    members: [8, 6, 4, 2],
    spectators: [2, 1, 0, 4, 8],
    room_type: roomType,
    min_member_cnt: 2,
    enable_voice_chat: true
  };
}

// FightClub / Gladiadores — arena nativa EMapFightClub=11, com 1v1 até 4v4.
function fightClubRule(roomType) {
  return {
    map_id: MAP_FIGHTCLUB,
    game_mode: 43,
    group_mode: GROUP_SQUAD,
    members: [8, 6, 4, 2],
    spectators: [2, 1, 0, 4, 8],
    room_type: roomType,
    min_member_cnt: 2,
    enable_voice_chat: true
  };
}

// Total capacity and group size are independent. Native CheckIsValidPlayerNumSetting
// requires total capacity to be divisible by the selected Solo/Duo/Squad group size.
function brRule(roomType, groupMode = GROUP_SQUAD) {
  return {
    map_id: MAP_BERMUDA,
    game_mode: BR_MODE,
    group_mode: groupMode,
    // Native max_member_num is the whole room capacity; group_mode controls team size.
    members: capacityOptions(BR_MODE, groupMode),
    spectators: [2, 1, 0, 4, 8],
    room_type: roomType,
    min_member_cnt: 1,
    enable_voice_chat: true
  };
}

// A minimal CS drop/preset so IsRoomCreateRuleDropInited flips and the CS settings panel has a
// baseline. drop_type=1 routes it into the client's CS drop list. loc_key/describe_key are the
// preset's localization keys (label only — a wrong key mislabels the preset, it doesn't block).
function csDrop(id, roomType) {
  const obj = {
    id,
    room_type: roomType,
    drop_type: 1,
    loc_key: 'RoomCreateDrop_CS',
    describe_key: 'RoomCreateDropDesc_CS',
    unlimited_ammo_switch: 0,
    air_drop_switch: 0,
    loadout_switch: 1,
    car_drop_switch: 0,
    air_ship_switch: 0,
    ban_gun_skin_attr: 0,
    hide_enemy_fashion: 0,
    friendly_fire: 0,
    hide_hud: 0,
    revival: 0
  };

  if (roomType == ROOM_TYPE_CASUAL) {
    obj.loc_key = "CASUAL"
    obj.describe_key = "The casual ruleset for matches."
  }

  return obj
}

// FightClub drop preset: a arena é abastecida pelo catálogo de compra; não há loot comum,
// veículos, nave nem airdrop neste modo.
function fightClubDrop(id, roomType) {
  return {
    id,
    room_type: roomType,
    drop_type: 1,
    loc_key: 'RoomCreateDrop_FightClub',
    describe_key: 'RoomCreateDropDesc_FightClub',
    unlimited_ammo_switch: 0,
    air_drop_switch: 0,
    loadout_switch: 1,
    car_drop_switch: 0,
    air_ship_switch: 0,
    ban_gun_skin_attr: 0,
    hide_enemy_fashion: 0,
    friendly_fire: 0,
    hide_hud: 0,
    revival: 0
  };
}

// BR drop preset — as switches específicas do BR. drop_type=0 (não é CS) faz
// o cliente rotear pra lista de presets de BR. Mantém air_drop/air_ship/car
// como opções (o BR usa avião+paraquedas e airdrops), sem loadout (BR spawn
// sem arma, tem que catar no chão).
function brDrop(id, roomType) {
  return {
    id,
    room_type: roomType,
    drop_type: 0,                           // 0 = BR preset (não é CS)
    loc_key: 'RoomCreateDrop_BR',
    describe_key: 'RoomCreateDropDesc_BR',
    unlimited_ammo_switch: 1,               // BR permite alternar arma infinita
    air_drop_switch: 1,                     // airdrops on/off
    loadout_switch: 0,                      // BR NÃO tem loadout inicial
    car_drop_switch: 1,                     // veículos on/off
    air_ship_switch: 1,                     // opção de nave voadora
    ban_gun_skin_attr: 0,
    hide_enemy_fashion: 0,
    friendly_fire: 0,
    hide_hud: 0,
    revival: 1                              // revival (Gloo/Ressurect) on por default
  };
}

async function handler(reqObj, ctx) {
  const res = {
    // Ordem importa — o primeiro item é o default selecionado no dialog.
    room_create_rules: [
      	      csRule(ROOM_TYPE_CASUAL),
	      csRule(ROOM_TYPE_LEAGUE),
	      fightClubRule(ROOM_TYPE_CASUAL),
	      fightClubRule(ROOM_TYPE_LEAGUE),
	      brRule(ROOM_TYPE_CASUAL),             // Bermuda Squad casual
      brRule(ROOM_TYPE_CASUAL, GROUP_DUO),  // Bermuda Duo casual
      brRule(ROOM_TYPE_CASUAL, GROUP_SOLO), // Bermuda Solo casual
      brRule(ROOM_TYPE_LEAGUE),
      brRule(ROOM_TYPE_LEAGUE, GROUP_DUO),
      brRule(ROOM_TYPE_LEAGUE, GROUP_SOLO)
    ],
    room_create_rule_drops: [
		      csDrop(1, ROOM_TYPE_CASUAL),
		      fightClubDrop(3, ROOM_TYPE_CASUAL),
		      fightClubDrop(4, ROOM_TYPE_LEAGUE),
		      brDrop(2, ROOM_TYPE_CASUAL)
    ]
  };
  ctx.logger.info(`[tcp] RoomCreateRule uid=${ctx.account.uid} -> ${res.room_create_rules.length} rules / ${res.room_create_rule_drops.length} drops`);
  return res;
}

module.exports = {
  protocol: EProtocol.ROOM,               // 14
  subcmd: ECustomRoom.ROOM_CREATE_RULE,   // 32
  // proto.RoomCreateRuleRes (package `proto`, from gen_proto.py) has the AUTHORITATIVE tag
  // numbers — the DropDesc switch fields are DropPresetState enums at non-sequential tags
  // (6/8/10/11/12/13/14/15/16/17/18/19), so hand-numbering them collides a string onto an enum
  // tag and the client's protobuf-net throws Invalid wire-type. Always use the generated type.
  resType: 'proto.RoomCreateRuleRes',
  handler
};
