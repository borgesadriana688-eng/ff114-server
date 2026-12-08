
'use strict';
const { buildCSRankingPayload } = require('./_rankPayload');
const { requireAccount } = require('./_shared');
const { getRepo } = require('../db/repo');
function payload(a) { return buildCSRankingPayload(a); }
function handler(req,ctx){const a=requireAccount(ctx);return a?payload(a):{};}
module.exports={endpoint:'InitPlayerCSRankingInfo',reqType:'CSPlayerCSRankingInfoReq',resType:'CSPlayerCSRankingInfoRes',handler};

