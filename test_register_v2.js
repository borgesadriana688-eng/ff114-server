// test_register_v2.js - fluxo completo de criação de conta.
// Detecta sozinho se a resposta vem pura ou AES-criptografada.
'use strict';
const http = require('http');
const aes = require('./src/protocol/aes');
const protos = require('./src/protocol/protos');
const accounts = require('./src/db/accounts');

function post(path, body, token) {
  return new Promise((resolve, reject) => {
    const headers = { 'Content-Type': 'application/octet-stream', 'Content-Length': body.length };
    if (token) headers['Authorization'] = 'Bearer ' + token;
    const req = http.request({ host: '127.0.0.1', port: 3000, path, method: 'POST', headers },
      (res) => { const ch = []; res.on('data', d => ch.push(d));
        res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(ch) })); });
    req.on('error', reject); req.write(body); req.end();
  });
}

const enc = (type, obj) => aes.encrypt(Buffer.from(protos.lookup(type).encode(protos.lookup(type).fromObject(obj)).finish()));

// Tenta decodificar: primeiro como protobuf puro, depois com AES decrypt.
function decodeAny(type, buf) {
  const out = [];
  try {
    const m = protos.lookup(type).toObject(protos.lookup(type).decode(buf), { longs: String, enums: Number, defaults: true });
    out.push({ via: 'plaintext', ok: true, obj: JSON.stringify(m).slice(0, 200) });
  } catch (e) { out.push({ via: 'plaintext', ok: false, err: e.message }); }
  try {
    const dec = aes.decrypt(buf);
    const m = protos.lookup(type).toObject(protos.lookup(type).decode(dec), { longs: String, enums: Number, defaults: true });
    out.push({ via: 'aes', ok: true, obj: JSON.stringify(m).slice(0, 200) });
  } catch (e) { out.push({ via: 'aes', ok: false, err: e.message }); }
  return out;
}

function show(step, r) {
  console.log(step, '-> HTTP', r.status, '| body', r.body.length, 'bytes | utf8:', JSON.stringify(r.body.toString('utf8').slice(0, 40)));
  console.log('    hex:', r.body.toString('hex').slice(0, 64));
}

(async () => {
  try { accounts.db.prepare("DELETE FROM accounts WHERE open_id = ?").run('guest-default'); } catch (e) {}

  const loginReq = { open_id_type: '', plat_id: 1, language: 'en', client_version: '1.70.0' };

  const r1 = await post('/MajorLogin', enc('LoginReq', loginReq));
  show('1. MajorLogin (conta nova)', r1);

  const r2 = await post('/MajorRegister', enc('PlatformRegisterReq', { nickname: 'GuestPlayer' }));
  show('2. MajorRegister (criar conta)', r2);
  console.log('   decode:', JSON.stringify(decodeAny('MajorRegisterRes', r2.body)));

  const r3 = await post('/MajorLogin', enc('LoginReq', loginReq));
  show('3. MajorLogin (conta existente)', r3);
  const d3 = decodeAny('MajorLoginRes', r3.body);
  console.log('   decode:', JSON.stringify(d3));
  const loginObj = (d3.find(x => x.ok) || {}).obj ? JSON.parse(d3.find(x => x.ok).obj) : {};
  const token = loginObj.token;

  if (!token) { console.log('\n>>> SEM TOKEN - o servidor nao devolveu login valido. Me cola essa saida.'); process.exit(1); }

  const r4 = await post('/GetLoginData', enc('LoginReq', loginReq), token);
  show('4. GetLoginData (com Bearer token)', r4);
  console.log('   decode:', JSON.stringify(decodeAny('LoginRes', r4.body)));

  console.log('\n=== RESULTADO ===');
  console.log('ACCOUNT_ID :', loginObj.account_id);
  console.log('TOKEN      :', token.slice(0, 24) + '...');
  console.log(r1.status === 404 && r2.status === 200 && r3.status === 200 && token
    ? 'FLUXO DE CRIACAO DE CONTA: FUNCIONANDO'
    : 'FLUXO INCOMPLETO - veja os status acima');
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
