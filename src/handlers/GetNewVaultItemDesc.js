/**
 * GetNewVaultItemDesc  (-> CSGetNewVaultItemDescRes)
 *
 * Provides vault metadata for new items, tags, and navigation in the Vault (Cofre).
 */

'use strict';

const { requireAccount } = require('./_shared');

function handleGetNewVaultItemDesc(reqObj, ctx) {
  const account = requireAccount(ctx);
  if (!account) return { new_vault_items: [] };

  return {
    new_vault_items: []
  };
}

module.exports = {
  endpoint: 'GetNewVaultItemDesc',
  reqType: null,
  resType: 'CSGetNewVaultItemDescRes',
  handler: handleGetNewVaultItemDesc
};
