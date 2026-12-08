'use strict';
// Servidor unico para plataformas que expoem UMA porta HTTP (Render, etc).
// Monta live + login + main no mesmo Express. TCP/UDP nao sobem aqui.
require('dotenv').config();
const express = require('express');
require('express-async-errors');
const logger = require('./logger');
const applyRequestLogger = require('./middleware/requestLogger');
const errorHandler = require('./middleware/errorHandler');
const createProtocolRouter = require('./protocol/router');
const { AUTH_COMMANDS } = require('./protocol/authCommands');

const app = express();
app.disable('x-powered-by');
app.set('etag', false);
applyRequestLogger(app);

app.use('/live', require('./routes/version'));

// CDN de expansao/assets (igual ao liveApp original): serve local e faz proxy
// para o CDN oficial quando o arquivo nao existe aqui.
const expansion = require('./routes/expansionAssets')();
const gameAssets = require('./routes/gameAssets')();
for (const prefix of ['/assets/ABHotUpdates', '/live/ABHotUpdates']) {
  app.use(prefix, expansion, gameAssets);
}
app.use('/wing114', require('express').static(require('path').join(__dirname, '../public/wing114'), {
  immutable: true, maxAge: '7d', fallthrough: true
}));
app.use('/', createProtocolRouter({ filter: (c) => AUTH_COMMANDS.has(c) }));
app.use('/', createProtocolRouter({ filter: (c) => !AUTH_COMMANDS.has(c) }));
app.use('/api', require('./routes/index'));

app.get('/health', (req, res) => res.json({ status: 'ok', server: 'render', version: require('../config/default').version }));
app.use((req, res) => { res.type('text/plain'); res.status(404).send('Not implemented!!'); });
app.use(errorHandler);

const port = Number(process.env.PORT || 10000);
const server = app.listen(port, '0.0.0.0', () => logger.info(`[render] listening on ${port}`));
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;
