/**
 * GetScrollMarquee  (CSScrollMarqueeReq -> CSScrollMarqueeRes)  [types resolved]
 *
 * Ported from ported_0.js (handleGetScrollMarquee).
 * reference: handle_GetScrollMarquee @ htpp.py:6221 â€” empty stub. Not present in
 * endpoint_map.json, so types are supplied explicitly.
 */

'use strict';

const serverSettings = require('../services/serverSettings');

function handler(reqObj, ctx) {
  const content = serverSettings.marqueeText();
  if (ctx && ctx.logger) ctx.logger.info(`[settings] GetScrollMarquee -> ${content ? '1 mensagem' : 'desativado'}`);
  return {
    scrollMarquees: content
      ? [{ content, language: 'pt-BR', region: 'BR' }]
      : []
  };
}

module.exports = {
  endpoint: 'GetScrollMarquee',
  reqType: 'CSScrollMarqueeReq',
  resType: 'CSScrollMarqueeRes',
  handler
};

