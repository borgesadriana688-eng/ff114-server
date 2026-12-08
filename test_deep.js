#!/usr/bin/env node
'use strict';
// Deep test: encode GameOpeningInfoRes and dump full hex for manual comparison
const { lookup } = require('./src/protocol/protos');

const GameOpeningInfoRes = lookup('GameOpeningInfoRes');
const GameOpeningInfoDesc = lookup('GameOpeningInfoDesc');
const GameOpeningInfoDescList = lookup('GameOpeningInfoDescList');
const MessageNotify = lookup('MessageNotify');
const GameModeNameDesc = lookup('GameModeNameDesc');
const GameModeNameList = lookup('GameModeNameList');
const ModeLevelLimitDesc = lookup('ModeLevelLimitDesc');
const ModeLevelLimitDescList = lookup('ModeLevelLimitDescList');
const RankingLevelLimitDesc = lookup('RankingLevelLimitDesc');
const RankingLevelLimitDescList = lookup('RankingLevelLimitDescList');

console.log('=== Proto field numbers (from .proto) ===');
console.log('GameOpeningInfoDesc:');
for (const f of GameOpeningInfoDesc.fieldsArray) {
  console.log(`  field ${f.id}: ${f.name} (${f.type})`);
}
console.log('GameOpeningInfoRes:');
for (const f of GameOpeningInfoRes.fieldsArray) {
  console.log(`  field ${f.id}: ${f.name} (${f.type})`);
}
console.log('GameModeNameDesc:');
for (const f of GameModeNameDesc.fieldsArray) {
  console.log(`  field ${f.id}: ${f.name} (${f.type})`);
}

// Build the response EXACTLY like the handler does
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
console.log(`\n=== Single GameOpeningInfoDesc ===`);
console.log(`Length: ${descBuf.length}B`);
console.log(`Hex: ${descBuf.toString('hex')}`);

// Build the list
const list = GameOpeningInfoDescList.create({ gameOpeningInfos: [desc, desc] });
const listBuf = GameOpeningInfoDescList.encode(list).finish();
console.log(`\n=== GameOpeningInfoDescList (2 entries) ===`);
console.log(`Length: ${listBuf.length}B`);

// Build GameModeNameList
const names = [
  { mode_id: 1, language: 'en', translation: 'Battle Royale' },
  { mode_id: 1, language: 'es', translation: 'Batalla Real' },
  { mode_id: 15, language: 'en', translation: 'Clash Squad' },
  { mode_id: 15, language: 'es', translation: 'Escuadron Choque' },
];
const nameList = GameModeNameList.create({ game_mode_names: names });
const nameListBuf = GameModeNameList.encode(nameList).finish();
console.log(`\n=== GameModeNameList ===`);
console.log(`Length: ${nameListBuf.length}B`);
console.log(`Hex: ${nameListBuf.toString('hex')}`);

// Build full GameOpeningInfoRes
const resObj = {
  opening_info_list: { gameOpeningInfos: [desc, desc] },
  game_mode_name_list: { game_mode_names: names },
  mode_level_limit_list: { mode_level_limits: [
    { map_id: 1, game_mode: 1, level: 0 },
    { map_id: 1, game_mode: 15, level: 0 },
  ]},
  ranking_level_limit_list: { ranking_level_limits: [
    { match_mode: 1, game_mode: 1, guest_level: 0, normal_level: 0, guest_register_need_time: 0, normal_register_need_time: 0 },
    { match_mode: 6, game_mode: 15, guest_level: 0, normal_level: 0, guest_register_need_time: 0, normal_register_need_time: 0 },
  ]},
  timezone_offset_secs: -new Date().getTimezoneOffset() * 60
};

const resBuf = GameOpeningInfoRes.encode(GameOpeningInfoRes.fromObject(resObj)).finish();
console.log(`\n=== GameOpeningInfoRes ===`);
console.log(`Length: ${resBuf.length}B`);
console.log(`Hex: ${resBuf.toString('hex')}`);

// Wrap in MessageNotify
const notify = MessageNotify.encode(MessageNotify.fromObject({
  account_id: 10000002,
  protocol: 3,
  ret: 0,
  cmd: 7,
  content: Buffer.from(resBuf)
})).finish();
console.log(`\n=== MessageNotify ===`);
console.log(`Length: ${notify.length}B`);
console.log(`Hex: ${notify.toString('hex')}`);

// Build TCP frame
const head = Buffer.alloc(5);
head[0] = 3; // cmd = MATCHMAKING
head.writeUInt32BE(notify.length, 1);
const frame = Buffer.concat([head, Buffer.from(notify)]);
console.log(`\n=== TCP Frame ===`);
console.log(`Length: ${frame.length}B`);
console.log(`Hex: ${frame.toString('hex')}`);

// Now let's verify what the client actually sends and expects
// Client sends: 030100000008080712041202656e
const clientHex = '030100000008080712041202656e';
const clientBuf = Buffer.from(clientHex, 'hex');
console.log(`\n=== Client request frame ===`);
console.log(`Hex: ${clientBuf.toString('hex')}`);
console.log(`Cmd: ${clientBuf[0]}`);
console.log(`Region: ${clientBuf[1]}`);
const clientLen = clientBuf.readUInt32BE(2);
console.log(`PayloadLen: ${clientLen}`);
const clientPayload = clientBuf.subarray(6, 6 + clientLen);
console.log(`Payload: ${clientPayload.toString('hex')}`);

// Decode as ProtoReq
const ProtoReq = lookup('ProtoReq');
const decoded = ProtoReq.toObject(ProtoReq.decode(clientPayload), { longs: Number, enums: Number, bytes: Buffer, defaults: true });
console.log(`ProtoReq.cmd = ${decoded.cmd}`);
console.log(`ProtoReq.data = ${decoded.data.toString('hex')}`);

// Decode inner data as GameOpeningInfoReq
const GameOpeningInfoReq = lookup('GameOpeningInfoReq');
if (decoded.data && decoded.data.length > 0) {
  const inner = GameOpeningInfoReq.toObject(GameOpeningInfoReq.decode(decoded.data), { longs: Number, enums: Number, bytes: Buffer, defaults: true });
  console.log(`GameOpeningInfoReq: ${JSON.stringify(inner)}`);
}
