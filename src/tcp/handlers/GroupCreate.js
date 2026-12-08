'use strict';
const { EProtocol, EGroup, EGroupErr } = require('../protocol');
const groups = require('../groups');
module.exports = {
  protocol: EProtocol.GROUP,
  subcmd: EGroup.CREATE,
  reqType: 'tcp.GroupCreateReq',
  resType: 'tcp.GroupInfo',
  handler(req, ctx) {
    if(req.group_mode!==undefined && ![0,1,2,3].includes(Number(req.group_mode))){ctx.ret=EGroupErr.INVALIDGROUPMODE;return {};}
    const group = groups.create(ctx.account, req);
    ctx.logger.info(`[group] CREATE leader_uid=${ctx.account.uid} group_id=${group && group.group_id} native_leader=${Number(group && group.group_id) === Number(ctx.account.uid)}`);
    return groups.toInfo(group);
  }
};
