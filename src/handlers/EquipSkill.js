'use strict';
const { transaction, equip } = require('./OB50Equipment');
module.exports = {
  endpoint: 'EquipSkill', reqType: 'CSEquipSkillReq', resType: 'CSEquipSkillRes',
  handler: (req, ctx) => transaction(ctx, draft => equip(draft, {
    avatar_id: req.avatar_id, slot_ids: [req.slot_id], skill_ids: [req.skill_id]
  }))
};
