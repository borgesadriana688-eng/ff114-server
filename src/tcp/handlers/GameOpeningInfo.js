'use strict';
const {EProtocol,EMatchmaking}=require('../protocol');
const {handler}=require('../../services/gameModes114');
module.exports={protocol:EProtocol.MATCHMAKING,subcmd:EMatchmaking.GAMEOPENINGINFO,reqType:'GameOpeningInfoReq',resType:'GameOpeningInfoRes',handler};
