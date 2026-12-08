'use strict';

/**
 * Locally hosted expansion files for the client download center (clothes,
 * cosmetics and other optional resources). The filenames, revisions and
 * contents must originate from the SAME APK/OBB version. This handler does
 * not invent game files. Requests not present locally continue to the game's
 * existing CDN route / official upstream proxy.
 *
 * Put files below data/cdn/expansion, preserving the request path:
 *   data/cdn/expansion/android/optional/<kind>/<revision>/fileinfo
 *   data/cdn/expansion/android/optional/<kind>/<revision>/gameassetbundles/<hash>
 */
const express = require('express');
const fs = require('fs');
const path = require('path');

// OB50 pode reutilizar um bundle ja indexado, pedindo revisao 0.
// Resolver somente o MESMO kind/plataforma/nome com hash, se houver arquivo local.
function revisionZeroLocations(projectRoot, diskRoot, variants) {
  const found = [];
  const cdnRoot = path.join(projectRoot, 'data', 'cdn');
  const organized = [];
  try {
    for (const entry of fs.readdirSync(cdnRoot, {withFileTypes: true})) {
      if (entry.isDirectory() && /^optional-\d+$/.test(entry.name)) {
        organized.push({root: path.join(cdnRoot, entry.name), rev: entry.name.slice(9)});
      }
    }
  } catch (_) { /* CDN expansion can be empty */ }
  for (const variant of variants) {
    const match = /^(android(?:_astc)?)\/optional\/([a-z0-9_-]+)\/0\/gameassetbundles\/([A-Za-z0-9_.~+%-]+)$/i.exec(variant);
    if (!match) continue;
    const [, platform, kind, filename] = match;
    const localDir = path.join(diskRoot, platform, 'optional', kind);
    let revisions = [];
    try {
      revisions = fs.readdirSync(localDir, {withFileTypes:true})
        .filter(entry => entry.isDirectory() && /^\d+$/.test(entry.name) && entry.name !== '0')
        .map(entry => entry.name);
    } catch (_) { /* no local skin cache */ }
    revisions.sort((a,b) => Number(b) - Number(a));
    for (const revision of revisions) {
      found.push({storageRoot:diskRoot,
        candidate:`${platform}/optional/${kind}/${revision}/gameassetbundles/${filename}`});
    }
    for (const {root,rev} of organized) {
      found.push({storageRoot:root,
        candidate:`${platform}/optional/${kind}/${rev}/gameassetbundles/${filename}`});
    }
  }
  return found;
}

function makeExpansionAssets() {
  const projectRoot = path.resolve(__dirname, '..', '..');
  const configured = process.env.EXPANSION_PACK_DIR || 'data/cdn/expansion';
  const diskRoot = path.resolve(projectRoot, configured);
  const router = express.Router();
  // Avoid any path other than the downloads subtrees, and prevent traversal.
  router.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    let relative;
    try { relative = decodeURIComponent(req.path).replace(/^\/+/, ''); }
    catch (_) { return res.status(400).end(); }
    if (!relative || relative.length > 1024 ||
        /[\\\x00-\x1f:#?]/.test(relative) ||
        relative.split('/').some(part => !part || part === '.' || part === '..' || part.startsWith('.'))) {
      return next(); // Existing gameAssets handles invalid requests.
    }
    if (!/^android(?:_astc)?\/optional\/[a-z0-9_-]+\/\d+\/(?:fileinfo|versioninfo|gameassetbundles\/[A-Za-z0-9_.~+%-]+)$/i.test(relative)) {
      return next();
    }
    const variants = [relative];
    if (relative.startsWith('android_astc/')) {
      variants.push('android/' + relative.slice('android_astc/'.length));
    }
    // CDN organizada: data/cdn/optional-REVISION/android/optional/KIND/REVISION/
    // Conservar expansion como fallback para clientes antiguos.
    const revisionMatch = /^android(?:_astc)?\/optional\/[a-z0-9_-]+\/(\d+)\//i.exec(relative);
    const revisionRoot = revisionMatch
      ? path.resolve(projectRoot, 'data', 'cdn', 'optional-' + revisionMatch[1]) : null;
    const roots = revisionRoot ? [revisionRoot, diskRoot] : [diskRoot];
    const locations = roots.flatMap(storageRoot => variants.map(candidate => ({storageRoot, candidate})));
    locations.push(...revisionZeroLocations(projectRoot, diskRoot, variants));
    // O importador antigo salva os bundles no formato plano, sem /android/optional.
    // O cliente OB50 usa nomes optionalab_*.HASH, nao apenas optionalclothres_*.
    // Nunca servir index (fileinfo/versioninfo) de outro pacote nem trocar hash.
    const clothMatch = /^android(?:_astc)?\/optional\/optionalclothres\/\d+\/gameassetbundles\/([A-Za-z0-9_-]+\.[A-Za-z0-9~+%-]{12,})$/i.exec(relative);
    if (clothMatch) {
      for (const folder of ['ropa-por-hash', 'bundles-importados']) {
        locations.push({storageRoot:diskRoot, candidate:folder + '/' + clothMatch[1]});
      }
    }
    for (const {storageRoot, candidate} of locations) {
      const full = path.resolve(storageRoot, ...candidate.split('/'));
      if (!full.startsWith(storageRoot + path.sep)) continue;
      let stat;
      try { stat = fs.statSync(full); } catch (_) { continue; }
      if (!stat.isFile()) continue;
      // No directory traversal via symlinks in an externally modified asset dir.
      let actual;
      try { actual = fs.realpathSync(full); } catch (_) { continue; }
      if (!actual.startsWith(storageRoot + path.sep)) continue;
      res.set('Content-Type', 'application/octet-stream');
      res.set('Cache-Control', 'public, max-age=300, no-transform');
      res.set('X-Content-Type-Options', 'nosniff');
      return res.sendFile(full, { dotfiles: 'deny', acceptRanges: true,
        cacheControl: false }, error => {
          if (error && !res.headersSent && error.code !== 'ECONNABORTED') next(error);
        });
    }
    return next();
  });
  return router;
}

module.exports = makeExpansionAssets;
