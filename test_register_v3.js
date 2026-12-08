'use strict';
const http = require('http');
const aes = require('./src/protocol/aes');
const protos = require('./src/protocol/protos');

function post(port, path, body, token) {
  return new Promise((resolve, reject) => {
    const headers = { 'Content-Type': 'application/octet-stream', 'Content-Length': body.length };
    if (token) headers['Authorization'] = 'Bearer ' + token;
    const req = http.request({ host: '127.0.0.1', port, path, method: 'POST', headers },
      (res) => { const ch = []; res.on('data', d => ch.push(d));
        res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(ch) })); });
    req.on('error', reject); req.write(body); req.end();
  });
}

const enc = (type, obj) => aes.encrypt(Buffer.from(protos.lookup(type).encode(protos.lookup(type).fromObject(obj)).finish()));

function decodeAny(type, buf) {
  const tries = [];
  try { const m = protos.lookup(type).toObject(protos.lookup(type).decode(buf), { longs: String, enums: Number, defaults: true }); tries.push({ via: 'plaintext', ok: true, obj: m }); } catch (e) { tries.push({ via: 'plaintext', ok: false }); }
  try { const dec = aes.decrypt(buf); const m = protos.lookup(type).toObject(protos.lookup(type).decode(dec), { longs: String, enums: Number, defaults: true }); tries.push({ via: 'aes', ok: true, obj: m }); } catch (e) { tries.push({ via: 'aes', ok: false }); }
  return tries.find(t => t.ok) || tries[0];
}

(async () => {
  console.log('=== 0. PROBE: onde cada porta responde? ===');
  for (const port of [3000, 3001, 3002]) {
    const r = await post(port, '/MajorRegister', enc('PlatformRegisterReq', { nickname: 'Probe' + port }));
    console.log('  porta', port, ': MajorRegister -> HTTP', r.status, r.status === 200 ? '<-- LOGIN VIVE AQUI' : '');
  }

  console.log('\n=== 1. MajorLogin (conta nova) -> 3001 ===');
  const loginReq = { open_id_type: '', plat_id: 1, language: 'en', client_version: '1.70.0' };
  const r1 = await post(3001, '/MajorLogin', enc('LoginReq', loginReq));
  console.log('  -> HTTP', r1.status, '(404 = conta nao existe, esperado)');

  console.log('\n=== 2. MajorRegister (criar conta) -> 3001 ===');
  const r2 = await post(3001, '/MajorRegister', enc('PlatformRegisterReq', { nickname: 'GuestPlayer' }));
  const d2 = decodeAny('MajorRegisterRes', r2.body);
  console.log('  -> HTTP', r2.status, '| decode:', d2.ok ? JSON.stringify(d2.obj).slice(0, 200) : '(resposta nao decodifica)');

  console.log('\n=== 3. MajorLogin (conta existente) -> 3001 ===');
  const r3 = await post(3001, '/MajorLogin', enc('LoginReq', loginReq));
  const d3 = decodeAny('MajorLoginRes', r3.body);
  console.log('  -> HTTP', r3.status, '| decode:', d3.ok ? JSON.stringify(d3.obj).slice(0, 300) : '(resposta nao decodifica)');
  const token = d3.ok ? d3.obj.token : '';
  if (!token) { console.log('\n>>> SEM TOKEN - me cola essa saida'); process.exit(1); }

  console.log('\n=== 4. GetLoginData (Bearer) -> 3002 ===');
  const r4 = await post(3002, '/GetLoginData', enc('LoginReq', loginReq), token);
  const d4 = decodeAny('LoginRes', r4.body);
  console.log('  -> HTTP', r4.status, '| decode:', d4.ok ? JSON.stringify(d4.obj).slice(0, 300) : '(resposta nao decodifica)');

  console.log('\n=== 5. GetWallet (Bearer) -> 3002 ===');
  const r5 = await post(3002, '/GetWallet', enc('CSGetWalletReq', {}), token);
  const d5 = decodeAny('CSGetWalletRes', r5.body);
  console.log('  -> HTTP', r5.status, '| decode:', d5.ok ? JSON.stringify(d5.obj).slice(0, 200) : '(resposta nao decodifica)');

  console.log('\n=== RESULTADO ===');
  const pass = r2.status === 200 && r3.status === 200 && !!token && r4.status === 200;
  console.log(pass ? 'FLUXO DE CRIACAO DE CONTA + ENTRADA NO JOGO: FUNCIONANDO' : 'AINDA INCOMPLETO - cole a saida acima');
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
