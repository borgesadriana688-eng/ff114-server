'use strict';
const { EProtocol, EGroup, EMatchmaking } = require('../protocol');
const party = require('../partyMatch114');
module.exports = [
  { protocol: EProtocol.GROUP, subcmd: EGroup.START, resCmd: EGroup.START_NTF,
    reqType: 'wing114.tcp_GroupStartReq', resType: 'wing114.tcp_GroupStartNtf', handler: party.start },
  { protocol: EProtocol.GROUP, subcmd: EGroup.STOP, resCmd: EGroup.STOP_NTF,
    reqType: 'wing114.tcp_GroupStopReq', resType: 'wing114.tcp_GroupStopNtf', handler: party.stop },
  { protocol: EProtocol.MATCHMAKING, subcmd: EMatchmaking.GROUPSTART, resCmd: EMatchmaking.START_NTF,
    reqType: 'wing114.tcp_MatchmakingGroupStartReq', resType: 'tcp.MatchmakingStartNtf', handler: party.start },
  { protocol: EProtocol.MATCHMAKING, subcmd: EMatchmaking.GROUPCANCEL, resCmd: EMatchmaking.STOP_NTF,
    reqType: null, resType: null, handler: party.stop }
];
