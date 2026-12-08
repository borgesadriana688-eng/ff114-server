const express = require('express');
const fs = require('fs');
const path = require('path');
const https = require('https');
const { createPayloadResolver } = require('../services/optionalPayloadPaths');

function proxyUpstream(resource, req, res, log) {
  const headers = {};
  if (req.get('Range')) headers.Range = req.get('Range');
  const upstream = https.request('https://dl.cdn.freefiremobile.com/live/ABHotUpdates/' + encodeURI(resource),
    { method: req.method, headers }, response => {
      res.status(response.statusCode || 502);
      for (const name of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'last-modified']) {
        if (response.headers[name]) res.set(name, response.headers[name]);
      }
      // A transient CDN error must not remain cached after the file becomes available.
      res.set('Cache-Control', response.statusCode >= 200 && response.statusCode < 300
        ? 'public, max-age=3600, no-transform' : 'no-store');
      log({ path: resource, upstream: true, status: response.statusCode,
        bytes: Number(response.headers['content-length'] || 0) });
      res.set('X-Content-Type-Options', 'nosniff');
      response.on('error', () => res.destroy());
      response.pipe(res);
    });
  upstream.setTimeout(20000, () => upstream.destroy(new Error('Asset upstream timeout')));
  upstream.on('error', error => {
    log({ path: resource, error: error.message });
    if (!res.headersSent) res.status(502).end(); else res.destroy();
  });
  res.once('close', () => { if (!res.writableFinished) upstream.destroy(); });
  upstream.end();
}

module.exports = function createGameAssetsRouter(options = {}) {
  const root35 = options.root || path.resolve(__dirname, '../../data/cdn/language35-aa9da5f2');
  const root46 = options.root46 || path.resolve(__dirname, '../../data/cdn/language46');
  const log = options.log || (entry => console.log('[ASSET] ' + JSON.stringify(entry)));

  const mirrors = [];
  if (fs.existsSync(path.join(root46, 'manifest.json'))) {
    const m46 = JSON.parse(fs.readFileSync(path.join(root46, 'manifest.json'), 'utf8'));
    mirrors.push({
      root: root46,
      prefix: 'android/optional/optionallocres/46/',
      files: new Set(m46.files.map(f => f.path))
    });
  }
  if (fs.existsSync(path.join(root35, 'manifest.json'))) {
    const m35 = JSON.parse(fs.readFileSync(path.join(root35, 'manifest.json'), 'utf8'));
    mirrors.push({
      root: root35,
      prefix: 'android/optional/optionallocres/35/',
      files: new Set(m35.files.map(f => f.path))
    });
  }
  const optionalRoot = options.optionalRoot || path.resolve(__dirname, '../../data/cdn/optional-1991');
  const optionalManifestPath = path.join(optionalRoot, 'manifest.json');
  // Recarregar o indice quando o importador publica manifest.json, sem
  // precisar derrubar a CDN. Em uma escrita incompleta preservar o ultimo valido.
  let index = {stamp: null, files:new Set(), payloads:new Set(),
    resolvePayload: createPayloadResolver([]), nativePrefixes:[], astcFallback:false};
  function currentIndex() {
    let stamp = null;
    try {
      const stat = fs.statSync(optionalManifestPath);
      stamp = stat.mtimeMs + ':' + stat.size;
    } catch (_) { /* manifest not imported yet */ }
    if (stamp !== index.stamp) {
      try {
        const manifest = stamp
          ? JSON.parse(fs.readFileSync(optionalManifestPath, 'utf8')) : { files: [] };
        const files = new Set((Array.isArray(manifest.files) ? manifest.files : [])
          .map(file => file && file.path).filter(p => typeof p === 'string'));
        const payloads = new Set((Array.isArray(manifest.payloads) ? manifest.payloads : [])
          .filter(p => typeof p === 'string'));
        index = {stamp, files, payloads, resolvePayload:createPayloadResolver(payloads),
          nativePrefixes: Array.isArray(manifest.nativePrefixes) ? manifest.nativePrefixes : [],
          astcFallback:manifest.androidAstcFallback === true};
        log({manifest_reload:true, entries:files.size, payloads:payloads.size});
      } catch (error) {
        // Nao substituir o indice valido por um JSON parcialmente escrito.
        log({manifest_error:error.message});
      }
    }
    return index;
  }
  const router = express.Router();

  router.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.set('Allow', 'GET, HEAD').status(405).end();
      return;
    }
    let resource;
    try {
      resource = decodeURIComponent(req.path).replace(/^\//, '');
    } catch (_) {
      res.status(400).end();
      return;
    }
    if (!resource || resource.length > 1024 || /[\\\x00-\x1f:#?]/.test(resource) ||
        resource.split('/').some(part => !part || part === '.' || part === '..' || part.startsWith('.'))) {
      res.status(400).end();
      return;
    }
    const {files:optionalFiles, payloads, resolvePayload, nativePrefixes, astcFallback} = currentIndex();
    resource = resolvePayload(resource);
    if (astcFallback &&
        !nativePrefixes.some(prefix => resource.startsWith(prefix))) {
      resource = resource.replace(/^android_astc\/optional\//i, 'android/optional/');
    }
    if (optionalFiles.has(resource)) {
      const full = path.resolve(optionalRoot, ...resource.split('/'));
      let exists = false;
      try {
        exists = full.startsWith(optionalRoot + path.sep) &&
          fs.statSync(full).isFile() &&
          fs.realpathSync(full).startsWith(fs.realpathSync(optionalRoot) + path.sep);
      } catch (_) { /* arquivo referenciado mas ainda nao importado */ }
      if (exists) {
        res.set('Content-Type', 'application/octet-stream');
        res.set('Cache-Control', 'public, max-age=300, no-transform');
        res.set('X-Content-Type-Options', 'nosniff');
        return res.sendFile(full, { dotfiles: 'deny',
          acceptRanges: true, cacheControl: false }, error => {
          if (error && !res.headersSent && error.code !== 'ECONNABORTED') next(error);
        });
      }
      log({path:resource, missing_local:true, note:'manifest lists missing file'});
    }
    if (payloads.has(resource)) {
      return proxyUpstream(resource, req, res, log);
    }
    const matchedMirror = mirrors.find(m => resource.toLowerCase().startsWith(m.prefix));
    if (!matchedMirror) {
      // Stream directly from upstream rather than 307 redirecting (which Unity asset downloader fails on)
      return proxyUpstream(resource, req, res, log);
    }
    resource = matchedMirror.prefix + resource.slice(matchedMirror.prefix.length);
    let finished = false;
    res.once('finish', () => {
      finished = true;
      log({path: resource, status: res.statusCode, range: (req.get('Range') || '').slice(0, 100),
        bytes: Number(res.get('Content-Length') || 0)});
    });
    res.once('close', () => {
      if (!finished) log({path: resource, aborted: true});
    });
    if (!matchedMirror.files.has(resource)) {
      return proxyUpstream(resource, req, res, log);
    }
    res.set('Content-Type', 'application/octet-stream');
    res.set('Cache-Control', 'public, max-age=3600, no-transform');
    res.set('X-Content-Type-Options', 'nosniff');
    res.sendFile(resource, {root: matchedMirror.root, dotfiles: 'deny', acceptRanges: true,
      cacheControl: false, lastModified: true}, error => {
      if (!error) return;
      if (error.code === 'ECONNABORTED' || res.headersSent) return;
      if (error.status === 416) {
        if (error.headers) res.set(error.headers);
        res.status(416).end();
        return;
      }
      next(error);
    });
  });
  return router;
};
