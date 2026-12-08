'use strict';
const protocol=require('../protocol/protos');
protocol.root.addJSON(require('../../protocol/protos/settings114.json').nested);protocol.root.resolveAll();
const types={settings:protocol.lookup('wingsettings.F_COW_SettingDetail'),hud:protocol.lookup('wingsettings.F_COW_HudConfigs')};
const service=require('../services/settings114');
const ep=(endpoint,req,res,action)=>({endpoint,reqType:'wingsettings.F_proto_'+req,resType:'wingsettings.F_proto_'+res,
  handler:(r,c)=>service.current(types)[action](c.account.uid||c.account.account_id,r)});
module.exports={endpoints:[
 ep('QueryOrUploadSettingsInfo','CSPlayerSettingsReq','CSSettingsTransferRes','upload'),
 ep('QueryOrDownloadSettingsInfo','CSDownloadPlayerSettingsReq','CSPlayerSettingsRes','download'),
 ep('GetHudSettingsShareCode','Empty','CSGetHudSettingsShareCodeRes','list'),
 ep('GenerateHudSettingsShareCode','CSGenerateHudSettingsShareCodeReq','CSGenerateHudSettingsShareCodeRes','generate'),
 ep('UseHudSettingsShareCode','CSUseHudSettingsShareCodeReq','CSUseHudSettingsShareCodeRes','use')
]};
