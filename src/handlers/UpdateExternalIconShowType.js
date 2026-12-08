'use strict';

// EAccount.ExternalIconShowType in the 1.114.1 dump: NONE=0, FRIEND=1, ALL=2.
const handler = (request, ctx) => require('../services/externalIcons114').updateShowType(request, ctx);

module.exports = {
  endpoint: 'UpdateExternalIconShowType',
  reqType: 'CSExternalIconShowTypeReq',
  resType: 'Empty',
  handler
};
