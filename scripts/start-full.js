'use strict';

// Full launcher for VPS and Termux.
// It can bootstrap missing Node dependencies and, on Android/Termux shared
// storage, moves the runnable copy into Termux's private home directory so
// node_modules/native modules are not blocked by /storage/emulated/0 permissions.

const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const sourceRoot = path.resolve(__dirname, '..');
const isAndroid = process.platform === 'android';
const isSharedStorage = /^\/storage\/emulated\/0(?:\/|$)/.test(sourceRoot);
const privateMode = process.env.FF22_PRIVATE_RUNTIME === '1';

function copyProjectToPrivateRoot() {
  const home = process.env.HOME || process.env.TMPDIR || '/tmp';
  const target = path.join(home, '.ff22-v2-runtime');
  fs.mkdirSync(target, { recursive: true });

  // Copy source files while deliberately excluding generated/runtime folders.
  fs.cpSync(sourceRoot, target, {
    recursive: true,
    force: true,
    filter: (src) => {
      const rel = path.relative(sourceRoot, src);
      if (!rel) return true;
      const first = rel.split(path.sep)[0];
      return !['node_modules', '.runtime', 'logs'].includes(first);
    }
  });

  return target;
}

if (isAndroid && isSharedStorage && !privateMode) {
  const target = copyProjectToPrivateRoot();
  console.log(`[start-full] Termux shared storage detected; using private runtime: ${target}`);
  const env = { ...process.env, FF22_PRIVATE_RUNTIME: '1' };
  const child = spawnSync(process.execPath, [path.join(target, 'scripts', 'start-full.js')], {
    cwd: target,
    env,
    stdio: 'inherit'
  });
  process.exit(child.status == null ? 1 : child.status);
}

const root = privateMode ? path.join(process.env.HOME || '/tmp', '.ff22-v2-runtime') : sourceRoot;
const packageJson = path.join(root, 'package.json');
const required = [
  'dotenv', 'express', 'express-async-errors', 'cors', 'helmet',
  'express-rate-limit', 'ioredis', 'pg', 'protobufjs', 'winston'
];

function hasModule(name) {
  try {
    require.resolve(name, { paths: [root] });
    return true;
  } catch (_) {
    return false;
  }
}

function ensureDependencies() {
  if (!fs.existsSync(packageJson)) {
    console.error('[start-full] package.json not found.');
    process.exit(1);
  }

  const missing = required.filter((name) => !hasModule(name));
  if (!missing.length) return;

  console.log(`[start-full] installing missing Node dependencies: ${missing.join(', ')}`);
  const npmArgs = fs.existsSync(path.join(root, 'package-lock.json'))
    ? ['ci', '--omit=dev', '--no-audit', '--no-fund']
    : ['install', '--omit=dev', '--no-audit', '--no-fund'];

  const result = spawnSync(process.env.npm_execpath || 'npm', npmArgs, {
    cwd: root,
    stdio: 'inherit',
    shell: process.platform === 'win32'
  });

  if (result.error || result.status !== 0) {
    console.error('[start-full] dependency installation failed.');
    process.exit(result.status || 1);
  }

  const stillMissing = required.filter((name) => !hasModule(name));
  if (stillMissing.length) {
    console.error(`[start-full] dependencies still missing: ${stillMissing.join(', ')}`);
    process.exit(1);
  }
}

ensureDependencies();

// dotenv is loaded only after dependencies have been bootstrapped.
require('dotenv').config({ path: path.join(root, '.env') });

const { spawn: spawnProcess, spawnSync: spawnSyncProcess } = require('child_process');
const gamePort = Number(process.env.GAME_SERVER_PORT || 10100);
const port = String(gamePort);
const host = process.env.MATCH_PUBLIC_HOST || process.env.SERVER_PUBLIC_HOST || process.env.PUBLIC_IP || '';
const secret = process.env.MATCH_JWT_SECRET || 'dev-match-secret-change-me';
const runtime = path.join(root, '.runtime');
const binary = path.join(runtime, process.platform === 'win32' ? 'match-server.exe' : 'match-server');
const children = [];
let shuttingDown = false;

function hasCommand(cmd) {
  const r = spawnSyncProcess(cmd, ['version'], { stdio: 'ignore', shell: process.platform === 'win32' });
  return !r.error && r.status === 0;
}

function shutdown(code) {
  for (const c of children) {
    try { c.kill('SIGTERM'); } catch (_) {}
  }
  setTimeout(() => process.exit(code), 500).unref();
}

const goAvailable = hasCommand('go');
const goVersion = goAvailable ? spawnSyncProcess('go', ['version'], { encoding: 'utf8' }) : null;
const goMatch = goAvailable ? String(goVersion.stdout || '').match(/go(\d+)\.(\d+)(?:\.(\d+))?/) : null;
const goSupported = !!(goMatch && (Number(goMatch[1]) > 1 || (Number(goMatch[1]) === 1 && Number(goMatch[2]) >= 25)));
const skipMatchServer = process.env.FF22_SKIP_MATCH_SERVER === '1' || (process.platform === 'android' && !goSupported);
if (!goSupported && !skipMatchServer) {
  console.error('[start-full] Go 1.25+ is required for the UDP match server.');
  process.exit(1);
}

if (!Number.isInteger(gamePort) || gamePort < 1 || gamePort > 65535) {
  console.error(`[start-full] Invalid GAME_SERVER_PORT: ${process.env.GAME_SERVER_PORT}`);
  process.exit(1);
}

if (!skipMatchServer && !fs.existsSync(binary)) {
  fs.mkdirSync(runtime, { recursive: true });
  console.log('[start-full] building UDP match server...');
  const buildEnv = { ...process.env, GOFLAGS: [process.env.GOFLAGS, '-mod=mod'].filter(Boolean).join(' ') };
  const r = spawnSyncProcess('go', ['build', '-trimpath', '-o', binary, '.'], {
    cwd: path.join(root, 'match-server'),
    env: buildEnv,
    stdio: 'inherit',
    shell: process.platform === 'win32'
  });
  if (r.status !== 0) {
    console.error('[start-full] failed to build match-server');
    process.exit(r.status || 1);
  }
}

const env = {
  ...process.env,
  MATCH_JWT_SECRET: secret,
  GAME_SERVER_PORT: port,
  ...(host ? { MATCH_PUBLIC_HOST: host, MATCH_ADVERTISE: `${host}:${port}` } : {})
};

if (!skipMatchServer) {
  console.log(`[start-full] starting UDP match server on :${port}/udp${host ? ` -> ${host}:${port}` : ''}`);
  const match = spawnProcess(binary, ['-addr', `:${port}`], { cwd: root, env, stdio: 'inherit' });
  children.push(match);
  match.on('exit', (code, signal) => {
    if (!shuttingDown) {
      console.error(`[start-full] match-server exited code=${code} signal=${signal || 'none'}`);
      shutdown(code || 1);
    }
  });
} else {
  console.log('[start-full] UDP match server skipped; Node stack will start normally.');
}

setTimeout(() => {
  if (shuttingDown) return;
  console.log('[start-full] starting Node HTTP/TCP stack...');
  const node = spawnProcess(process.execPath, [path.join(root, 'src/server.js')], {
    cwd: root,
    env,
    stdio: 'inherit'
  });
  children.push(node);
  node.on('exit', (code, signal) => {
    if (!shuttingDown) {
      console.error(`[start-full] node stack exited code=${code} signal=${signal || 'none'}`);
      shutdown(code || 1);
    }
  });
}, 1500);

process.on('SIGINT', () => { shuttingDown = true; shutdown(0); });
process.on('SIGTERM', () => { shuttingDown = true; shutdown(0); });
