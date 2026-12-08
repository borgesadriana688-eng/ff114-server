'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const required = ['dotenv','express','express-async-errors','cors','helmet','express-rate-limit','ioredis','pg','protobufjs','winston'];

function fail(msg) { console.error(`[preflight] ERROR: ${msg}`); process.exit(1); }
function commandVersion(cmd, args) {
  try { return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore','pipe','pipe'] }).trim(); }
  catch (_) { return null; }
}

if (!fs.existsSync(path.join(root, 'package.json'))) fail('package.json not found.');
for (const name of required) {
  try { require.resolve(name, { paths: [root] }); }
  catch (_) { fail(`Missing Node dependency "${name}". Run: npm ci`); }
}

const node = process.versions.node.split('.').map(Number);
if (node[0] < 22 || (node[0] === 22 && node[1] < 13)) fail(`Node ${process.versions.node} is too old. Node 22.13+ is required.`);

const go = commandVersion('go', ['version']);
if (!go) fail('Go is not installed. Full startup requires Go 1.25+ to build match-server.');
const m = go.match(/go(\d+)\.(\d+)(?:\.(\d+))?/);
if (m && (Number(m[1]) < 1 || (Number(m[1]) === 1 && Number(m[2]) < 25))) {
  fail(`Go ${m[0]} detected. Go 1.25+ is required by match-server.`);
}

console.log(`[preflight] OK: Node ${process.versions.node}, ${go}`);
