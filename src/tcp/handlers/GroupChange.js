'use strict';
const { EProtocol, EGroup } = require('../protocol');
const groups = require('../groups');
module.exports = {
  protocol: EProtocol.GROUP,
  subcmd: EGroup.CHANGE,
  reqType: 'tcp.GroupChangeReq',
  handler: (req, ctx) => groups.change(ctx.account, req, ctx)
};
