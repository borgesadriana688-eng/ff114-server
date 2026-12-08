'use strict';
const { EProtocol, EGroup } = require('../protocol');
const groups = require('../groups');
module.exports = {
  protocol: EProtocol.GROUP,
  subcmd: EGroup.LEAVE,
  reqType: 'tcp.GroupLeaveReq',
  handler: (req, ctx) => groups.leave(ctx.account, req, ctx)
};
