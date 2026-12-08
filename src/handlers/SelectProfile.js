'use strict';
const { transaction, select } = require('./OB50Equipment');
module.exports = {
  endpoint: 'SelectProfile', reqType: 'CSSelectProfileReq', resType: 'CSSelectProfileRes',
  handler: (req, ctx) => transaction(ctx, draft => select(draft, req))
};
