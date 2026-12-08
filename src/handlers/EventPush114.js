'use strict';
const service = require('../services/eventPush114');
module.exports = { endpoints: [
  { endpoint: 'ReportEventPushInfo', reqType: 'wingcatalog.F_proto_CSReportEventPushInfo', resType: 'Empty',
    handler: (req, ctx) => service.execute('register', req, ctx) },
  { endpoint: 'RevokeEventPushToken', reqType: 'wingcatalog.F_proto_CSRevokeEventPushTokenReq', resType: 'Empty',
    handler: (req, ctx) => service.execute('revoke', req, ctx) }
] };
