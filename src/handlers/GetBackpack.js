/**
 * GetBackpack  (CSGetBackpackReq -> CSGetBackpackRes)
 * reference: get_backpack @ htpp.py:3135 â€” return the player's wallet,
 * selected_items (synced from the selected profile) and backpack items.
 *
 * Ported from ported_0.js (handleGetBackpack), preserving logic exactly.
 */

'use strict';

const path = require('path');
const {
    requireAccount,
    selectedProfile,
    buildSelectedItems,
    applyAdminCosmetics,
    syncSelectedItemsFromProfile
} = require('./_shared');
const { ensureElitePassActive, getElitePassState } = require('../elitePass');
const GLOBAL_ITEMS = require(path.join(__dirname, '..', '..', 'config', 'items.json')).items;
const ANGELICAL_BANNER_ID = 901000276;
const ANGELICAL_AVATAR_HEAD_PIC = 902000306;

function handleGetBackpack(reqObj, ctx) {
    const account = requireAccount(ctx);
    if (!account) return {};

    if (ensureElitePassActive(account)) ctx.savePlayer();
    const elitePass = getElitePassState(account);

    const prof = selectedProfile(account);
    if (prof) {
        syncSelectedItemsFromProfile(account, prof);
        ctx.savePlayer();
    }

    const wallet = account.wallet || {
        coins: account.coins || 0,
        gems: account.gems || 0
    };

    // Remove seleções angelicais antigas quando o benefício foi revogado.
    // A lista do cofre também precisa respeitar a concessão: GLOBAL_ITEMS é
    // universal e contém itens que não pertencem a todos os jogadores.
    const cosmeticsChanged = applyAdminCosmetics(account);
    if (cosmeticsChanged) ctx.savePlayer();
    const cosmetics = account.admin_cosmetics || {};
    const blockedCosmetics = new Set();
    if (!cosmetics.angelical_banner) blockedCosmetics.add(ANGELICAL_BANNER_ID);
    if (!cosmetics.angelical_avatar) blockedCosmetics.add(ANGELICAL_AVATAR_HEAD_PIC);

    let items = GLOBAL_ITEMS.filter((item) => !blockedCosmetics.has(Number(item.id)));

    // Itens adquiridos na loja/presente Prime precisam aparecer no mesmo cofre.
    // Se o item já existe no catálogo global, preserva o descriptor e apenas
    // garante que a quantidade possuída não fique abaixo da compra persistida.
    const primeOwned = [ ...(Array.isArray(account.prime_owned_items) ? account.prime_owned_items : []),
      ...(Array.isArray(account.commerce_owned_items) ? account.commerce_owned_items : []) ];
    if (primeOwned.length) {
        const byId = new Map(items.map((item) => [Number(item.id), { ...item }]));
        for (const owned of primeOwned) {
            const id = Number(owned && owned.id);
            const cnt = Math.max(0, Number(owned && owned.cnt) || 0);
            if (!Number.isSafeInteger(id) || id <= 0 || cnt <= 0) continue;
            const existing = byId.get(id);
            if (existing) {
                existing.cnt = Math.max(Number(existing.cnt) || 0, cnt);
                existing.history_owned_cnt = Math.max(Number(existing.history_owned_cnt) || 0, cnt);
            } else {
                byId.set(id, {
                    id,
                    cnt,
                    expire_time: Number(owned.expire_time) || 0,
                    left_use_times: Number.isFinite(Number(owned.left_use_times)) ? Number(owned.left_use_times) : -1,
                    history_owned_cnt: Math.max(cnt, Number(owned.history_owned_cnt) || 0),
                    left_expire_time: Number(owned.left_expire_time) || 0,
                    item_status: Number(owned.item_status) || 1
                });
            }
        }
        items = [...byId.values()];
    }

    // Royale tokens are balances, not the universal cosmetic preview catalog.
    // Display the authoritative earned/spent quantity, including zero.
    const token = require('../services/commerce114').catalog.token;
    items = items.filter(i => Number(i.id) !== token);
    const tokens = account.commerce_owned_items?.find(i => Number(i.id) === token);
    if (tokens?.cnt > 0) items.push({ ...tokens });

    const epBadgeId = elitePass.badgeId;
    const epBadgeCount = elitePass.badgeCount;

    ctx.logger.info(`[backpack] GetBackpack uid=${account.uid} epBadgeId=${epBadgeId} epBadgeCount=${epBadgeCount} blockedCosmetics=${[...blockedCosmetics].join(',')} size=${items.length}`);

    items = items.filter(item => item.id !== epBadgeId);

    ctx.logger.info(`[backpack] GetBackpack uid=${account.uid} filtered size=${items.length}`);
    if (epBadgeCount > 0) {
        items.push({
            id: epBadgeId,
            cnt: epBadgeCount,
            expire_time: 0,
            left_use_times: -1,
            history_owned_cnt: epBadgeCount,
            item_status: 1
        });
    }

    ctx.logger.info(`[backpack] GetBackpack uid=${account.uid} final size=${items.length}`);
    return {
        wallet: {
            coins: wallet.coins || 0,
            gems: wallet.gems || 0
        },
        selected_items: buildSelectedItems(account),
        items
    };
}

module.exports = {
  endpoint: 'GetBackpack',
  reqType: 'CSGetBackpackReq',
  resType: 'CSGetBackpackRes',
  handler: handleGetBackpack
};
