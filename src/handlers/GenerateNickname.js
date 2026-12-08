/**
 * GenerateNickname  (CSGenerateNicknameReq -> CSGenerateNicknameRes)
 */

'use strict';

const ADJECTIVES = ['Alpha', 'Delta', 'Nova', 'Shadow', 'Ghost', 'Viper', 'Cyber', 'Retro', 'Mega', 'Iron'];
const NOUNS = ['Player', 'Hunter', 'Sniper', 'Runner', 'Striker', 'Hero', 'Knight', 'Legend', 'Warrior', 'Ninja'];

function randomNickname() {
  const adj = ADJECTIVES[Math.floor(Math.random() * ADJECTIVES.length)];
  const noun = NOUNS[Math.floor(Math.random() * NOUNS.length)];
  const num = Math.floor(100 + Math.random() * 900);
  return `${adj}${noun}${num}`;
}

async function handleGenerateNickname(reqObj, ctx) {
  const nick = randomNickname();
  ctx.logger.info(`[register] GenerateNickname generated="${nick}"`);
  return {
    nickname: nick
  };
}

module.exports = {
  endpoint: 'GenerateNickname',
  reqType: 'CSGenerateNicknameReq',
  resType: 'CSGenerateNicknameRes',
  handler: handleGenerateNickname
};
