'use strict';
const { EProtocol, EGroup } = require('../protocol');
const groups=require('../groups');
module.exports = {
  protocol: EProtocol.GROUP,
  subcmd: EGroup.REFUSE,
  reqType: 'winggroup.F_tcp_GroupRefuseReq',
  handler(req,ctx) { return groups.refuse(ctx.account,req,ctx); }
};
