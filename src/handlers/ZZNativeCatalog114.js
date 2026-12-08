'use strict';

const protocol = require('../protocol/protos');
protocol.root.addJSON(require('../../protocol/protos/catalog114.json').nested);
protocol.root.resolveAll();
const catalog = require('../services/nativeCatalog114');
const type = name => 'wingcatalog.F_proto_' + name;

module.exports = { endpoints: [
  { endpoint: 'GetBundleByIDs', reqType: type('CSGetBundleByIDsReq'), resType: type('CSGetBundleRes'),
    handler: req => catalog.bundles(req.bundle_id_list || []) },
  { endpoint: 'GetWeaponSkinUpgrade', reqType: type('CSGetWeaponSkinUpgradeReq'), resType: type('CSGetWeaponSkinUpgradeRes'),
    handler: (req, ctx) => catalog.weaponUpgrades(req.weapon_skin || [], ctx.account) }
] };
