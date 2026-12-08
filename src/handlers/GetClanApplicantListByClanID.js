'use strict';

const { getRepo } = require('../db/repo');
const { requireAccount, accountToBasic } = require('./_shared');
const {
  idOf,
  resolveClanById,
  applicationsOf,
  memberEntry,
  isManager
} = require('./_clanStore');

async function handler(reqObj, ctx) {
  const account = requireAccount(ctx);
  if (!account) return { infos: [] };
  const clanId = idOf(reqObj && reqObj.clan_id || account.clan_id);
  const resolved = await resolveClanById(clanId);
  const uid = idOf(account.uid || account.account_id);
  if (!resolved || !memberEntry(resolved, uid) || !isManager(resolved, uid)) return { infos: [] };
  const infos = [];
  for (const application of applicationsOf(resolved.clan)) {
    const applicantId = idOf(application.account_id || application.uid);
    const applicant = await getRepo().getById(applicantId);
    if (!applicant) continue;
    const basic = accountToBasic(applicant);
    basic.clan_name = '';
    basic.role = 0;
    infos.push(basic);
  }
  ctx.logger.info(`[guild] GetClanApplicantListByClanID clan_id=${clanId} applicants=${infos.length}`);
  return { infos };
}

module.exports = {
  endpoint: 'GetClanApplicantListByClanID',
  reqType: 'CSClanIDReq',
  resType: 'AccountInfoBasicBundleRes',
  handler
};
