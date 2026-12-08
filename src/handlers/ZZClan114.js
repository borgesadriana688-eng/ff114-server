'use strict';
const protocol = require('../protocol/protos');
protocol.root.addJSON(require('../../protocol/protos/clan114.json').nested);
protocol.root.resolveAll();
const service = require('../services/clan114');
const type = name => name === 'Empty' ? 'Empty' : 'wingclan.F_proto_' + name;
const endpoint = (name,req,res,handler) => ({endpoint:name,reqType:type(req),resType:type(res),handler});
module.exports = {endpoints:[
  endpoint('GetClanApplicationsAndInvitations','CSClanIDReq','CSGetClanApplicationsAndInvitationsRes',service.applications),
  endpoint('ReadClanApplicationsList','CSReadClanApplicationsListReq','Empty',service.readApplications),
  endpoint('DeclineJoinClanInvitation','CSProcessInviteToClanReq','Empty',(r,c)=>service.processInvitation(r,c,false)),
  endpoint('GetClanMainPageInfo','CSGetClanMainPageInfoReq','CSGetClanMainPageInfoRes',service.mainPage),
  endpoint('GetClanMembers','CSClanIDReq','ClanMemberListWithAccountInfo',service.members),
  endpoint('ApproveJoinClanApplication','CSProcessJoinClanReq','Empty',(r,c)=>service.processApplication(r,c,true)),
  endpoint('DeclineJoinClanApplication','CSProcessJoinClanReq','Empty',(r,c)=>service.processApplication(r,c,false)),
  endpoint('ApproveJoinClanInvitation','CSProcessInviteToClanReq','CSProcessInviteToClanRes',(r,c)=>service.processInvitation(r,c,true))
]};
