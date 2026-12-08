/**
 * ChooseRegion  (CSChooseRegionReq -> CSChooseRegionRes)
 *
 * Persist the requested region onto the account and return CSChooseRegionRes
 * with the confirmed region string so 1.114.1 client successfully records
 * region choice and proceeds to RequestLogin.
 */

'use strict';

const { requireAccount, DEFAULT_REGION } = require('./_shared');

function handleChooseRegion(reqObj, ctx) {
  const account = requireAccount(ctx);
  const region = (reqObj && reqObj.region) || DEFAULT_REGION;
  if (account) {
    account.region = region;
    ctx.savePlayer();
  }
  return {
    region: region
  };
}

module.exports = {
  endpoint: 'ChooseRegion',
  reqType: 'CSChooseRegionReq',
  resType: 'CSChooseRegionRes',
  handler: handleChooseRegion
};
