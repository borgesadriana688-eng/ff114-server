'use strict';

// Espelho JavaScript de match-server/rank.go — mesmos tiers, mesmos thresholds,
// mesma lógica de Apply. Mantido em sincronia à mão: se editar rank.go, edite
// aqui (só umas 60 linhas — não vale a pena um code generator).
//
// Usado pelo matchmaker.js (pra montar o rank_cs/rank_br do JWT) e pelo
// settlement.js (pra aplicar o rp_delta em accounts + gravar rank_history).

const CLIENT_START_RP = 1000;

const TIER = {
  UNRANKED: 0,
  BRONZE_1: 1, BRONZE_2: 2, BRONZE_3: 3,
  SILVER_1: 4, SILVER_2: 5, SILVER_3: 6,
  GOLD_1: 7, GOLD_2: 8, GOLD_3: 9, GOLD_4: 10,
  PLATINUM_1: 11, PLATINUM_2: 12, PLATINUM_3: 13, PLATINUM_4: 14,
  DIAMOND_1: 15, DIAMOND_2: 16, DIAMOND_3: 17, DIAMOND_4: 18,
  MASTER_1: 19, MASTER_2: 20, MASTER_3: 21, MASTER_4: 22,
  ELITE_1: 23, ELITE_2: 24, ELITE_3: 25, ELITE_4: 26,
  CHALLENGER_1: 27, CHALLENGER_2: 28, CHALLENGER_3: 29, CHALLENGER_4: 30,
  // Legacy names remain valid for older callers; the new ladder is 1..30.
  HEROIC: 19,
  GRAND_MASTER: 20,
  MAX: 30
};

// RP mínimo por tier (mesmos valores de rank.go:tierMin).
const TIER_MIN = [
  0,      // UNRANKED (não usado — index 0)
  0,      // BRONZE_1
  100,    // BRONZE_2
  200,    // BRONZE_3
  300,    // SILVER_1
  400,    // SILVER_2
  500,    // SILVER_3
  600,    // GOLD_1
  700,    // GOLD_2
  800,    // GOLD_3
  900,    // GOLD_4
  1000,   // PLATINUM_1
  1100,   // PLATINUM_2
  1200,   // PLATINUM_3
  1300,   // PLATINUM_4
  1400,   // DIAMOND_1
  1500,   // DIAMOND_2
  1600,   // DIAMOND_3
  1700,   // DIAMOND_4
  1800,   // MASTER I
  3000,   // MASTER II
  4000,   // MASTER III
  5000,   // MASTER IV
  6000,   // ELITE I
  7000,   // ELITE II
  8000,   // ELITE III
  9000,   // ELITE IV
  10000,  // CHALLENGER I
  12000,  // CHALLENGER II
  14000,  // CHALLENGER III
  16000   // CHALLENGER IV
];


// O servidor persiste RP BR relativo ao início da temporada (Bronze I = 0).
// O cliente 1.70, porém, desenha a barra usando a pontuação absoluta da
// temporada, cujo início é 1000. Centralizamos a conversão para o lobby e
// para a tela pós-partida nunca divergirem novamente.
function clientRP(internalRP) {
  return CLIENT_START_RP + Math.max(0, Number(internalRP || 0));
}

function internalRP(clientScore) {
  return Math.max(0, Number(clientScore || 0) - CLIENT_START_RP);
}

function tierForRP(rp) {
  if (rp < 0) return TIER.BRONZE_1;
  for (let t = TIER.MAX; t >= TIER.BRONZE_1; t--) {
    if (rp >= TIER_MIN[t]) return t;
  }
  return TIER.BRONZE_1;
}

const TIER_NAMES = [
  'Unranked',
  'Bronze I', 'Bronze II', 'Bronze III',
  'Silver I', 'Silver II', 'Silver III',
  'Gold I', 'Gold II', 'Gold III', 'Gold IV',
  'Platinum I', 'Platinum II', 'Platinum III', 'Platinum IV',
  'Diamond I', 'Diamond II', 'Diamond III', 'Diamond IV',
  'Master I', 'Master II', 'Master III', 'Master IV',
  'Elite I', 'Elite II', 'Elite III', 'Elite IV',
  'Challenger', 'Challenger II', 'Challenger III', 'Challenger IV'
];

function tierName(tier) {
  return TIER_NAMES[tier] || '?';
}

// applyDelta soma delta ao RP atual e devolve o novo estado. Se demoteProtect
// estiver true, o tier nunca cai abaixo do atual (RP snap pro mínimo do tier).
// Espelha rank.go:RankState.Apply.
function applyDelta(state, delta, demoteProtect) {
  const next = {
    tier: state.tier | 0,
    rp: (state.rp | 0) + (delta | 0),
    peak: state.peak | 0,
    season: state.season | 0,
    matches: (state.matches | 0) + 1
  };
  if (next.rp < 0) next.rp = 0;

  let newTier = tierForRP(next.rp);
  if (demoteProtect && newTier < state.tier && state.tier !== TIER.UNRANKED) {
    newTier = state.tier;
    if (next.rp < TIER_MIN[state.tier]) next.rp = TIER_MIN[state.tier];
  }
  next.tier = newTier;
  if (newTier > next.peak) next.peak = newTier;
  return next;
}

module.exports = {
  CLIENT_START_RP,
  clientRP,
  internalRP,
  TIER,
  TIER_MIN,
  tierForRP,
  tierName,
  applyDelta
};
