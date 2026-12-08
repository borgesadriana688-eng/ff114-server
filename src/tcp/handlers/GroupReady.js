'use strict';
const { EProtocol, EGroup } = require('../protocol');
const groups = require('../groups');
module.exports = {
  protocol: EProtocol.GROUP,
  subcmd: EGroup.READY,
  reqType: 'tcp.GroupReadyReq',
  handler: (req, ctx) => groups.setReady(ctx.account, req, ctx)
};
