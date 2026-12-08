'use strict';

require('dotenv').config();
const config = require('../../config/default');
const logger = require('../logger');
const { createGateway, SERVICE } = require('../tcp/gateway');

const lobbyPort = Number(config.ports.tcp || 10300);
const chatPort = Number(config.ports.chat || 10200);

if (!Number.isInteger(lobbyPort) || lobbyPort <= 0) {
  throw new Error(`[tcp] invalid TCP_PORT: ${config.ports.tcp}`);
}
if (!Number.isInteger(chatPort) || chatPort <= 0) {
  throw new Error(`[chat-tcp] invalid CHAT_PORT: ${config.ports.chat}`);
}
if (lobbyPort === chatPort) {
  throw new Error('[tcp] TCP_PORT and CHAT_PORT must be different');
}

const lobbyServer = createGateway({ service: SERVICE.LOBBY });
const chatServer = createGateway({ service: SERVICE.CHAT });

lobbyServer.listen(lobbyPort, '0.0.0.0', () => {
  logger.info(`[tcp] lobby/notification gateway listening on 0.0.0.0:${lobbyPort}`);
});
chatServer.listen(chatPort, '0.0.0.0', () => {
  logger.info(`[chat-tcp] chat gateway listening on 0.0.0.0:${chatPort}`);
});

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info(`[tcp] received ${signal}. Shutting down lobby and chat gateways.`);

  let pending = 2;
  const done = () => {
    pending -= 1;
    if (pending <= 0) {
      logger.info('[tcp] lobby/chat shutdown complete.');
      process.exit(0);
    }
  };

  try { lobbyServer.close(done); } catch (e) { done(); }
  try { chatServer.close(done); } catch (e) { done(); }
  setTimeout(() => process.exit(0), 1500).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

module.exports = { lobbyServer, chatServer };
