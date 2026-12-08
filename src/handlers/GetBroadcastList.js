/**
 * GetBroadcastList  (-> CSGetBroadcastListRes)  [ref @4453]
 * Lobby scrolling broadcast messages. Ported from ported_1.js.
 */

'use strict';

const { nowMs } = require('./_shared');
const assets = require('./_adminAssets');
const serverSettings = require('../services/serverSettings');

function handleGetBroadcastList(reqObj, ctx) {
  const config = serverSettings.load();
  const messages = [];
  const marquee = serverSettings.marqueeText();
  if (config.broadcast_enabled && marquee) {
    messages.push({
      nickname: 'System',
      navigation_type: 0,
      source: marquee,
      item_id: 0,
      time_stamp: nowMs(),
      source_id: 1
    });
  }
  if (config.broadcast_enabled) {
    for (const item of assets.activeAnnouncements().slice(0, 20)) {
      const id = Number(item.id || 0);
      const timestamp = Date.parse(item.updated_at || '') || nowMs();
      messages.push({
        nickname: 'Wing',
        navigation_type: item.action_url ? 1 : 0,
        source: String(item.title || item.description || ''),
        item_id: id,
        time_stamp: timestamp,
        source_id: id || messages.length + 1
      });
    }
  }
  if (ctx && ctx.logger) ctx.logger.info(`[assets] GetBroadcastList -> ${messages.length} mensagem(ns)`);
  return {
    broadcast_messages: messages,
    silence_show_switch: !config.broadcast_enabled
  };
}

module.exports = {
  endpoint: 'GetBroadcastList',
  reqType: null,
  resType: 'CSGetBroadcastListRes',
  handler: handleGetBroadcastList
};
