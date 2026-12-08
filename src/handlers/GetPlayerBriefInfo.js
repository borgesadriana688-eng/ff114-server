'use strict';
const { getRepo } = require('../db/repo');
const { requireAccount, buildAccountInfoBasic } = require('./_shared');
async function handler(req, ctx) {
 const caller = requireAccount(ctx);
 if (!caller) return {};
 const id = req.account_id || caller.uid;
 const target = String(id) === String(caller.uid) ? caller : await getRepo().getById(id);
 if (!target) { const e = new Error('Player not found'); e.status = 404; throw e; }
 const basic = buildAccountInfoBasic(target);
 basic.account_prefers = { ...(target.account_prefers || {}) };
 const stored = target.social_info || target.social_basic_info || {};
 return { basic_info: basic, social_info: { ...stored, account_id: target.uid, signature: stored.signature || target.signature || '', rank_show: stored.rank_show == null ? 1 : stored.rank_show, battle_tag: stored.battle_tag || [], social_tag: stored.social_tag || [], battle_tag_count: stored.battle_tag_count || [] } };
}
module.exports = { endpoint:'GetPlayerBriefInfo', reqType:'AccountIDReq', resType:'AccountBriefInfo', handler };
