'use strict';
const verification=require('../verified');
module.exports={endpoint:'SetAccountBadge',reqType:'CSSetAccountBadgeReq',resType:'Empty',handler:async(q,c)=>{
  if(!c.account){c.res.status(401).end();return;}
  if(!verification.validBadge(c.account,q.badge_info)){c.res.status(400).end();return;}
  const db=require('../db/accounts').db;
  // A client can select only an already owned badge; it never grants a role.
  db.transaction(()=>{
    const row=db.prepare('SELECT * FROM accounts WHERE account_id=?').get(c.account.uid);
    verification.applyRow(c.account,row);
    if(!verification.validBadge(c.account,q.badge_info))throw new Error('Selo revogado');
    c.account.badge_info=q.badge_info;verification.persist(db,c.account.uid,c.account);
  }).immediate();
  c.savePlayer();return {};
}};
