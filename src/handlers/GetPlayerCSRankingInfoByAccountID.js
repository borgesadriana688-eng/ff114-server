
'use strict';
const { buildCSRankingPayload } = require('./_rankPayload');
const { requireAccount } = require('./_shared');
const { getRepo } = require('../db/repo');
function payload(a) { return buildCSRankingPayload(a); }
async function handler(req,ctx){const me=requireAccount(ctx);if(!me)return {};const a=await getRepo().getById(Number(req.account_id)||me.uid);return a?payload(a):{};}
module.exports={endpoint:'GetPlayerCSRankingInfoByAccountID',reqType:'CSGetPlayerCSRankingInfoByAccountIDReq',resType:'CSPlayerCSRankingInfoRes',handler};

