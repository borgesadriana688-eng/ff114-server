/**
 * ChooseNewbieChoice  (CSChooseNewbieChoiceReq -> CSChooseNewbieChoiceRes)
 *
 * In 1.114.1, the client calls ChooseNewbieChoice when picking experience level.
 * When first_game_open is false, br_tutorial_open is false, and cs_tutorial_open is false,
 * the client does NOT attempt to connect to a non-existent battle server for tutorial,
 * but instead completes registration and enters the lobby.
 */

'use strict';

const { requireAccount } = require('./_shared');

async function handleChooseNewbieChoice(reqObj, ctx) {
  const choice = (reqObj && reqObj.newbie_choice) || 0;
  ctx.logger.info(`[register] ChooseNewbieChoice choice=${choice}`);

  const account = requireAccount(ctx);
  if (account) {
    account.newbie_choice = choice;
    // Ensure account level is ready for lobby
    if (!account.level || account.level < 2) {
      account.level = 100;
    }
    ctx.savePlayer();
  }

  return {
    first_game_open: false,
    br_tutorial_open: false,
    cs_tutorial_open: false,
    cs_abtest: false,
    basic_guide_open: false,
    mode_teach: false,
    basic_tutorial_voice_open: false,
    pop_up1_open: false
  };
}

module.exports = {
  endpoint: 'ChooseNewbieChoice',
  reqType: 'CSChooseNewbieChoiceReq',
  resType: 'CSChooseNewbieChoiceRes',
  handler: handleChooseNewbieChoice
};
