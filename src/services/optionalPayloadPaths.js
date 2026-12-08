'use strict';

// Resolve only content-addressed payloads already listed in the local catalogs.
// OB50 may request a cached catalog's bundle with revision 0 after ver.php stops
// advertising that catalog. Never guess a revision or substitute another hash.
function createPayloadResolver(payloads) {
  const aliases = new Map();
  const pattern = /^(android(?:_astc)?)\/optional\/([a-z0-9_]+)\/([0-9]+)\/gameassetbundles\/([A-Za-z0-9_.~+-]+)$/;
  for (const resource of payloads) {
    const match = pattern.exec(resource);
    if (!match || match[3] === '0') continue;
    const key = `${match[1]}/optional/${match[2]}/0/gameassetbundles/${match[4]}`;
    if (!aliases.has(key)) aliases.set(key, resource);
  }
  return resource => aliases.get(resource) || resource;
}

module.exports = { createPayloadResolver };
