'use strict';
const c = require('../services/commerce114');
const type = n => n ? 'wing114.proto_' + n : null;
const route = (endpoint, req, res, handler) => ({ endpoint, reqType: type(req), resType: type(res), handler });
module.exports = { endpoints: [
  route('GetStore', 'CSGetStoreReq', 'CSGetStoreRes', (r, ctx) => c.store(ctx.account)),
  route('Purchase', 'CSPurchaseReq', 'CSPurchaseRes', (r, ctx) => c.execute('purchase', r, ctx)),
  route('GetGachaDesc', null, 'CSGetGachaDescRes', () => c.desc()),
  route('GetGachaInfo', null, 'CSGetGachaInfoRes', (r, ctx) => c.info(ctx.account)),
  route('PurchaseGacha', 'CSLotteryReq', 'CSLotteryRes', (r, ctx) => c.execute('draw', r, ctx)),
  route('GetGachaProbability', 'CSGetLotteryProbabilityReq', 'CSGetLotteryProbabilityRes', r => c.probability(r)),
  route('GetLotteryProbability', 'CSGetLotteryProbabilityReq', 'CSGetLotteryProbabilityRes', r => c.probability(r)),
  route('GetGachaSpecialExchangeDesc', null, 'CSGetGachaSpecialExchangeDescRes', (r, ctx) => c.exchanges(ctx.account)),
  route('DoGachaSpecialExchange', 'CSDoGachaSpecialExchangeReq', 'CSDoGachaSpecialExchangeRes', (r, ctx) => c.execute('exchange', r, ctx))
] };
