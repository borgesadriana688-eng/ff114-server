'use strict';
const { EProtocol, EGroup } = require('../protocol');
const groups = require('../groups');
module.exports = {
  protocol: EProtocol.GROUP,
  subcmd: EGroup.INVITE,
  reqType: 'tcp.GroupInviteReq',
  handler: (req, ctx) => groups.invite(ctx.account, req, ctx)
};
