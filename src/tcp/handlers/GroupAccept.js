'use strict';
const { EProtocol, EGroup } = require('../protocol');
const groups = require('../groups');
module.exports = {
  protocol: EProtocol.GROUP,
  subcmd: EGroup.ACCEPT,
  reqType: 'tcp.GroupAcceptReq',
  handler: (req, ctx) => groups.accept(ctx.account, req, ctx)
};
