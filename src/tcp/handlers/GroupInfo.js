'use strict';
const { EProtocol, EGroup } = require('../protocol');
const groups = require('../groups');
module.exports = {
  protocol: EProtocol.GROUP,
  subcmd: EGroup.GROUPINFO,
  reqType: 'tcp.GroupInfoReq',
  resType: 'tcp.GroupInfo',
  handler: (req, ctx) => groups.info(ctx.account, req, ctx)
};
