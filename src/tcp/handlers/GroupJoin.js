'use strict';
const { EProtocol, EGroup } = require('../protocol');
const groups = require('../groups');
module.exports = {
  protocol: EProtocol.GROUP,
  subcmd: EGroup.JOIN,
  reqType: 'tcp.GroupJoinReq',
  handler: (req, ctx) => groups.requestJoin(ctx.account, req, ctx)
};
