'use strict';

// Generated from the 1.114.1 OBB. See catalog-sources-v76.json and EVIDENCE-V76.md.
const data = require('../../config/nativeCatalog114.json');
const clone = value => JSON.parse(JSON.stringify(value));
const error = message => Object.assign(new Error(message), { status: 400 });

function requestedIDs(values) {
  if (values === undefined) return [];
  // Local request-size limit; this is not an official client restriction.
  if (!Array.isArray(values) || values.length > 16384 ||
      values.some(id => !Number.isInteger(id) || id < 0 || id > 0xffffffff)) {
    throw error('Lista de itens inválida');
  }
  return [...new Set(values)];
}

function bundles(request) {
  const ids = request === undefined ? Object.keys(data.bundles).map(Number) : requestedIDs(request);
  return { bundle_show: ids.flatMap(id => Object.hasOwn(data.bundles, id)
    ? [{ id, bundles: clone(data.bundles[id]) }] : []) };
}

function weaponUpgrades(request, account) {
  const ids = requestedIDs(request);
  const region = String(account?.region || 'BR').toUpperCase();
  const rows = data.weapon_upgrades[region];
  if (!rows) throw error('Região sem tabela de evolução de armas');
  return { weapon_skin_upgrade_desc: ids.flatMap(id => Object.hasOwn(rows, id) ? [clone(rows[id])] : []) };
}

module.exports = { bundles, weaponUpgrades };
