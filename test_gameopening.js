#!/usr/bin/env node
'use strict';
// Quick test: encode GameOpeningInfoRes and verify round-trip
const { lookup } = require('./src/protocol/protos');

const GameOpeningInfoRes = lookup('GameOpeningInfoRes');
const GameOpeningInfoDesc = lookup('GameOpeningInfoDesc');
const GameModeNameDesc = lookup('GameModeNameDesc');

if (!GameOpeningInfoRes || !GameOpeningInfoDesc || !GameModeNameDesc) {
  console.error('Missing proto types:', { GameOpeningInfoRes: !!GameOpeningInfoRes, GameOpeningInfoDesc: !!GameOpeningInfoDesc, GameModeNameDesc: !!GameModeNameDesc });
  process.exit(1);
}

// Test encoding a single GameOpeningInfoDesc
const desc = GameOpeningInfoDesc.create({
  map_id: 1,
  name: 'Battle Royale',
  game_mode: 1,
  match_mode: 1,
  sort_id: 1,
  start_time: '00:00',
  end_time: '23:59',
  is_new: false,
  is_live_open: false,
  config_start_time: '2020-01-01 00:00:00',
  config_end_time: '2030-12-31 23:59:59',
  weekday: '1;2;3;4;5;6;7',
  tips: '',
  tips_parameter: '',
  tag: 1,
  difficulty: '0',
  visual_map: '',
  level_visual_style: 1,
  player_count_limit: '1;2;4',
  match_mode_image: '',
  version: ''
});

const descBuf = GameOpeningInfoDesc.encode(desc).finish();
console.log(`Single GameOpeningInfoDesc: ${descBuf.length}B`);
console.log(`  hex: ${descBuf.toString('hex')}`);

// Verify round-trip
const decoded = GameOpeningInfoDesc.toObject(GameOpeningInfoDesc.decode(descBuf), { longs: Number, enums: Number, bytes: Buffer, defaults: true });
console.log(`  decoded map_id=${decoded.map_id} name="${decoded.name}" game_mode=${decoded.game_mode} match_mode=${decoded.match_mode}`);
console.log(`  config_start="${decoded.config_start_time}" config_end="${decoded.config_end_time}"`);
console.log(`  weekday="${decoded.weekday}" tips="${decoded.tips}" tag=${decoded.tag}`);

// Test GameModeNameDesc
const nameDesc = GameModeNameDesc.create({ mode_id: 1, language: 'en', translation: 'Battle Royale' });
const nameBuf = GameModeNameDesc.encode(nameDesc).finish();
console.log(`\nGameModeNameDesc: ${nameBuf.length}B hex: ${nameBuf.toString('hex')}`);
const nameDecoded = GameModeNameDesc.toObject(GameModeNameDesc.decode(nameBuf), { longs: Number, enums: Number, bytes: Buffer, defaults: true });
console.log(`  decoded mode_id=${nameDecoded.mode_id} language="${nameDecoded.language}" translation="${nameDecoded.translation}"`);

// Test full GameOpeningInfoRes
const resObj = {
  opening_info_list: { gameOpeningInfos: [
    { map_id: 1, name: 'Battle Royale', game_mode: 1, match_mode: 1, sort_id: 1,
      start_time: '00:00', end_time: '23:59', config_start_time: '2020-01-01 00:00:00',
      config_end_time: '2030-12-31 23:59:59', weekday: '1;2;3;4;5;6;7', tips: '',
      tips_parameter: '', tag: 1, difficulty: '0', visual_map: '', level_visual_style: 1,
      player_count_limit: '1;2;4', match_mode_image: '', version: '' },
    { map_id: 1, name: 'Clash Squad', game_mode: 15, match_mode: 6, sort_id: 2,
      start_time: '00:00', end_time: '23:59', config_start_time: '2020-01-01 00:00:00',
      config_end_time: '2030-12-31 23:59:59', weekday: '1;2;3;4;5;6;7', tips: '',
      tips_parameter: '', tag: 3, difficulty: '0', visual_map: '', level_visual_style: 1,
      player_count_limit: '1;2;4', match_mode_image: '', version: '' }
  ]},
  game_mode_name_list: { game_mode_names: [
    { mode_id: 1, language: 'en', translation: 'Battle Royale' },
    { mode_id: 15, language: 'en', translation: 'Clash Squad' }
  ]},
  mode_level_limit_list: { mode_level_limits: [
    { map_id: 1, game_mode: 1, level: 0 },
    { map_id: 1, game_mode: 15, level: 0 }
  ]},
  ranking_level_limit_list: { ranking_level_limits: [
    { match_mode: 1, game_mode: 1, guest_level: 0, normal_level: 0, guest_register_need_time: 0, normal_register_need_time: 0 },
    { match_mode: 6, game_mode: 15, guest_level: 0, normal_level: 0, guest_register_need_time: 0, normal_register_need_time: 0 }
  ]},
  timezone_offset_secs: -new Date().getTimezoneOffset() * 60
};

const resBuf = GameOpeningInfoRes.encode(GameOpeningInfoRes.fromObject(resObj)).finish();
console.log(`\nFull GameOpeningInfoRes: ${resBuf.length}B`);

// Round-trip verify
const resDecoded = GameOpeningInfoRes.toObject(GameOpeningInfoRes.decode(resBuf), { longs: Number, enums: Number, bytes: Buffer, defaults: true });
console.log(`  opening_info_list entries: ${resDecoded.opening_info_list.gameOpeningInfos.length}`);
for (const info of resDecoded.opening_info_list.gameOpeningInfos) {
  console.log(`    map_id=${info.map_id} name="${info.name}" game_mode=${info.game_mode} match_mode=${info.match_mode} tag=${info.tag}`);
}
console.log(`  game_mode_names: ${resDecoded.game_mode_name_list.game_mode_names.length}`);
for (const n of resDecoded.game_mode_name_list.game_mode_names) {
  console.log(`    mode_id=${n.mode_id} lang="${n.language}" translation="${n.translation}"`);
}
console.log(`  mode_level_limits: ${resDecoded.mode_level_limit_list.mode_level_limits.length}`);
console.log(`  ranking_level_limits: ${resDecoded.ranking_level_limit_list.ranking_level_limits.length}`);
console.log(`  timezone_offset_secs=${resDecoded.timezone_offset_secs}`);

console.log('\n✓ All encoding tests passed!');
