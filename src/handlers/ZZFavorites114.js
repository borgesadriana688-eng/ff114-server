'use strict';
const protocol=require('../protocol/protos');
protocol.root.addJSON(require('../../protocol/protos/favorites114.json').nested);
// Preserve fields across all existing profile/selection/clothes responses, not
// just the new favorite endpoints. Legacy tag 2 is retained for compatibility.
for (const name of ['AvatarProfile','AvatarSkillSlot','PetInfo']) {
  const old=protocol.lookup('proto.'+name);
  const native=protocol.root.lookupType('wingfavorites.F_proto_'+name);
  for (const field of native.fieldsArray) {
    if (old.fields[field.name]) continue;
    const type=field.type.startsWith('F_proto_')?'wingfavorites.'+field.type:field.type;
    old.add(new protocol.protobuf.Field(field.name,field.id,type,field.rule));
  }
}
protocol.root.resolveAll();
const service=require('../services/favorites114');
const type=n=>n==='Empty'?'Empty':'wingfavorites.F_proto_'+n;
const ep=(endpoint,req,res,handler)=>({endpoint,reqType:type(req),resType:type(res),handler});
module.exports={endpoints:[
  ep('MarkProfileStar','CSMarkProfileStarReq','Empty',service.markProfile),
  ep('MarkPetStar','CSMarkPetStarReq','Empty',service.markPet),
  ep('UpdatePinnedWeapons','CSUpdatePinnedWeaponsReq','Empty',service.updatePins),
  ep('UpdateStarSetIDs','CSUpdateStarSetIDsReq','Empty',service.updateSets),
  ep('GetStarSetIDs','Empty','CSGetStarSetIDsRes',service.getSets),
  ep('GetPetList','Empty','CSGetPetListRes',service.getPets),
  ep('GetProfiles','Empty','CSGetProfileListRes',service.getProfiles),
  ep('LoginGetProfile','Empty','LoginProfileRes',service.loginProfile)
]};
