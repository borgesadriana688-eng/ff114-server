/**
 * Billboard  (Empty -> CSGetAdvertRes)
 *
 * Reescrito em 10/08/2026.
 *
 * ANTES: `return {}` com tipos resolvidos para Empty/Empty â€” um stub que nunca
 * entregava nada, motivo pelo qual os outdoors do mapa jamais mudavam.
 *
 * AGORA: devolve os assets da categoria "Outdoors" no formato AdvertDesc.
 *
 * Nota sobre o vÃ­nculo com o mapa: `AdvertDesc` (proto.proto:622) nÃ£o possui
 * campo livre para um identificador textual, entÃ£o o vÃ­nculo com o outdoor
 * fÃ­sico Ã© feito por `id` + `sort_id`, ambos estÃ¡veis no assetStore. O outdoor
 * cadastrado como `outdoor_01` mantÃ©m o mesmo `id` mesmo quando a imagem Ã©
 * substituÃ­da, que Ã© exatamente o comportamento pedido.
 *
 * Este endpoint nÃ£o consta no endpoint_map.json, portanto os tipos sÃ£o
 * declarados aqui â€” o loader aceita esse override.
 */
'use strict';

const assets = require('./_adminAssets');

function handler(reqObj, ctx) {
  try {
    const baseUrl = assets.publicBaseUrl();
    const items = assets.buildBillboards(baseUrl);

    if (ctx && ctx.logger) {
      ctx.logger.info(`[assets] Billboard -> ${items.length} outdoor(s)`);
    }

    return { advert_items: items };
  } catch (error) {
    if (ctx && ctx.logger) ctx.logger.warn(`[assets] Billboard: ${error.message}`);
    return { advert_items: [] };
  }
}

module.exports = {
  endpoint: 'Billboard',
  reqType: 'Empty',
  resType: 'CSGetAdvertRes',
  handler
};

