'use strict';
const { EProtocol, EGroup } = require('../protocol');
const groups = require('../groups');
module.exports = {
  protocol: EProtocol.GROUP,
  subcmd: EGroup.ACCEPTJOIN,
  reqType: 'winggroup.F_tcp_GroupAcceptJoinReq',
  handler: (req, ctx) => groups.acceptJoin(ctx.account, req, ctx)
};
