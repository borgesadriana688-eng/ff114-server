'use strict';

const { getRepo } = require('../db/repo');

const read = (endpoint, resType, handler, reqType = 'Empty') => ({ endpoint, reqType, resType, handler });
async function target(req, ctx) {
  if (!req.account_id || String(req.account_id) === String(ctx.account.uid)) return ctx.account;
  const account = await getRepo().getById(req.account_id);
  if (!account) { const error = new Error('Jogador não encontrado'); error.status = 404; throw error; }
  return account;
}

module.exports = { endpoints: [
  // Optional catalogs have no configured entries yet; an empty catalog is not
  // an invented achievement, reward or leaderboard position.
  read('GetTreasureBoxVaultConfig', 'CSGetTreasureBoxVaultConfigRes', () => ({ vault_config: { open_box_type_max: 1 } })),
  read('GetAllAchievementDesc', 'CSGetAllAchievementDescRes', () => ({})),
  read('GetAccountAchievementInfo', 'CSGetAccountAchievementInfoRes', async (req, ctx) => {
    const account = await target(req, ctx);
    return { ach_entry_info: account.ach_entry_info || [], ach_level_stats: account.ach_level_stats || [] };
  }, 'AccountIDReq'),
  read('GetWeaponPowerLeaderboardInfo', 'CSWeaponPowerLeaderboardInfoRes', async (req, ctx) => {
    const account = await target(req, ctx);
    return account.weapon_power_leaderboard_info || {};
  }, 'AccountIDReq'),
  read('GetLevelRewardsDisplayConfig', 'CSGetLevelRewardsDisplayRes', () => ({})),
  read('GetPlayerGalleryShowInfo', 'CSGetPlayerGalleryInfoSettingRes', async (req, ctx) => {
    const account = await target(req, ctx);
    return require('./OB50ProfileEditing').gallery(account);
  }, 'CSGetPlayerGalleryInfoSettingReq'),
  read('GetStarSetIDs', 'CSGetStarSetIDsRes', (req, ctx) => {
    const ids = ctx.account.star_set_ids || [];
    if (ids.length) return { star_set_ids: ids };
    // Explicit zero-length packed array: OB50 distinguishes [] from null.
    ctx.res.type('application/octet-stream').send(Buffer.from([0x0a, 0x00]));
  }),
  read('GetWeaponEntrance', 'CSGetWeaponEntranceRes', () => ({})),
  read('GetWeaponExpSetting', 'CSGetWeaponExpSettingRes', () => ({})),
  read('GetWeaponSkinStat', 'CSGetWeaponSkinStatRes', (req, ctx) => ({ weapon_skin_stat: ctx.account.weapon_skin_stat || [] })),
] };
