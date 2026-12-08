// diag_login.js - mostra o formato REAL das respostas do servidor
'use strict';
const http = require('http');
const aes = require('./src/protocol/aes');
const protos = require('./src/protocol/protos');
const accounts = require('./src/db/accounts');

function post(path, body) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port: 3000, path, method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': body.length } },
      (res) => {
        const ch = [];
        res.on('data', d => ch.push(d));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(ch) }));
      });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

const enc = (type, obj) => aes.encrypt(Buffer.from(protos.lookup(type).encode(protos.lookup(type).fromObject(obj)).finish()));

function show(step, r) {
  console.log('\n=== ' + step + ' ===');
  console.log('HTTP status :', r.status);
  console.log('content-type:', r.headers['content-type'] || '(nenhum)');
  console.log('body length :', r.body.length, 'bytes');
  console.log('body hex    :', r.body.toString('hex').slice(0, 96));
  console.log('body utf8   :', r.body.toString('utf8').slice(0, 80).replace(/[^\x20-\x7E]/g, '.'));
}

function tryDecode(type, buf, label) {
  try {
    const obj = protos.lookup(type).toObject(protos.lookup(type).decode(buf), { longs: String, enums: Number, defaults: true });
    console.log('  [' + label + '] OK ->', JSON.stringify(obj).slice(0, 300));
    return true;
  } catch (e) {
    console.log('  [' + label + '] FALHOU ->', e.message);
    return false;
  }
}

(async () => {
  try { accounts.db.prepare("DELETE FROM accounts WHERE open_id = ?").run('guest-default'); } catch (e) {}

  const loginReq = { open_id_type: '', plat_id: 1, language: 'en', client_version: '1.70.0' };

  const r1 = await post('/MajorLogin', enc('LoginReq', loginReq));
  show('1) MajorLogin (conta nova, deve dar 404)', r1);

  const r2 = await post('/MajorRegister', enc('PlatformRegisterReq', { nickname: 'GuestPlayer' }));
  show('2) MajorRegister (criar conta)', r2);

  const r3 = await post('/MajorLogin', enc('LoginReq', loginReq));
  show('3) MajorLogin (conta existente -> era aqui que o teste quebrava)', r3);

  console.log('\n--- Decodificando a resposta do passo 3 ---');
  tryDecode('MajorLoginRes', r3.body, 'A) body cru como protobuf');
  try {
    const dec = aes.decrypt(r3.body);
    console.log('  [B] AES decrypt OK ->', dec.length, 'bytes');
    console.log('      hex do texto claro:', dec.toString('hex').slice(0, 96));
    tryDecode('MajorLoginRes', dec, 'B2) decrypt -> protobuf');
  } catch (e) {
    console.log('  [B] AES decrypt FALHOU ->', e.message);
  }
})().catch(e => { console.error('ERR', e); process.exit(1); });
