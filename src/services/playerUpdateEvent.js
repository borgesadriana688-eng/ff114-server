'use strict';
const {Envelope,encode}=require('../bus/proto');
function encodePlayerUpdated(uid){
  return Buffer.from(Envelope.encode(Envelope.create({type:'player.updated',source:'admin-panel',correlation_id:'',ts_unix_ms:Date.now(),payload:encode('PlayerUpdated',{account_id:Number(uid)})})).finish());
}
module.exports={encodePlayerUpdated};
