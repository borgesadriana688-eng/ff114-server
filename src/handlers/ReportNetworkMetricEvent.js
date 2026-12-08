'use strict';
module.exports = {
  endpoint: 'ReportNetworkMetricEvent',
  reqType: 'wingcatalog.F_proto_CSReportNetworkMetricEventReq',
  resType: 'Empty',
  handler: (req, ctx) => require('../services/networkMetrics114').report(req, ctx)
};
