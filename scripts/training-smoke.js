'use strict';

const assert = require('assert');
const express = require('express');
const http = require('http');

// The production project uses SQLite, but this smoke test deliberately injects
// a tiny in-memory repository so it can run on any architecture without
// opening a real account database.
const repoModule = require.resolve('../src/db/repo');
require.cache[repoModule] = {
  id: repoModule,
  filename: repoModule,
  loaded: true,
  exports: {
    getRepo: () => ({
      async getById(uid) {
        return Number(uid) === 1000000
          ? { uid: 1000000, nickname: 'GARENA' }
          : null;
      }
    })
  }
};

const trainingRouter = require('../src/routes/index');

function request(port, method, route, body) {
  return new Promise((resolve, reject) => {
    const payload = body == null ? null : Buffer.from(JSON.stringify(body));
    const req = http.request({
      host: '127.0.0.1',
      port,
      method,
      path: route,
      headers: payload
        ? { 'content-type': 'application/json', 'content-length': payload.length }
        : {}
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch (_) {}
        resolve({ status: res.statusCode, body: json });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

(async () => {
  const app = express();
  app.use('/api', trainingRouter);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = server.address().port;

  try {
    let response = await request(port, 'POST', '/api/training/session', {
      uid: 1000000,
      map_id: 1
    });
    assert.strictEqual(response.status, 201);
    assert.strictEqual(response.body.nickname, 'GARENA');
    assert.strictEqual(response.body.status, 'waiting');
    const id = response.body.id;

    response = await request(port, 'POST', `/api/training/session/${id}/start`);
    assert.strictEqual(response.status, 200);
    assert.strictEqual(response.body.status, 'active');

    response = await request(port, 'POST', `/api/training/session/${id}/state`, {
      hp: 87,
      ammo: 30,
      score: 2,
      position: { x: 10, y: 0, z: -4 }
    });
    assert.strictEqual(response.status, 200);
    assert.strictEqual(response.body.state.hp, 87);
    assert.strictEqual(response.body.state.position.x, 10);

    response = await request(port, 'GET', `/api/training/session/${id}`);
    assert.strictEqual(response.status, 200);
    assert.strictEqual(response.body.status, 'active');

    response = await request(port, 'POST', `/api/training/session/${id}/finish`);
    assert.strictEqual(response.status, 200);
    assert.strictEqual(response.body.status, 'finished');

    response = await request(port, 'DELETE', `/api/training/session/${id}`);
    assert.deepStrictEqual(response.body, { ok: true, id });

    response = await request(port, 'GET', `/api/training/session/${id}`);
    assert.strictEqual(response.status, 404);
    console.log('training-smoke OK: create/start/state/get/finish/delete');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
})().catch((err) => {
  console.error(err.stack || err);
  process.exitCode = 1;
});
