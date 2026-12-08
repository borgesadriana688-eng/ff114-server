'use strict';
const { BR_SEASON, CS_SEASON } = require('../services/rankSeasons');

// Settlement worker �?" consumes the durable `match.result` Stream the Go match server
// publishes at match end and persists each player's result to Postgres. This is the
// path (Phase 3) that stops match rewards/stats from evaporating: the Go server has no
// DB, so it emits results on the bus and this worker records + credits them,
// idempotently �?" at-least-once Stream delivery can't double-credit (see the ledger PK).
// Requires DATABASE_URL (it writes the match_results ledger and credits accounts).
//
// O A�nico modo ranqueado deste servidor Ac Battle Royale. Apenas match_id com
// prefixo "br:" pode alterar br_rank_*. Eventos legados "cs:" sA�o rebaixados
// para casuais e tA�m rank_points zerado antes de qualquer persistA�ncia/push.
const config = require('../../config/default');
const logger = require('../logger');
const { Bus } = require('../bus');
const { getRepo } = require('../db/repo');
const { EProtocol, EStats } = require('../tcp/protocol');
const { buildStatsRes, buildStatsDetails } = require('../tcp/matchstats');
const accounts = require('../db/accounts');
const rank = require('../db/rank');

const GROUP = 'settlement';
const DEMOTE_PROTECT = process.env.RANKED_DEMOTE_PROTECT !== '0' && process.env.RANKED_DEMOTE_PROTECT !== 'false';

// Somente "br:<id>" Ac ranqueado. "cs:<id>" Ac aceito apenas para
// compatibilidade com executA�veis antigos e tratado como partida casual.
function parseRankedMatchId(mid) {
  if (typeof mid !== 'string') return { mode: null, raw: String(mid || ''), legacyCS: false };
  if (mid.startsWith('brc:')) return { mode: null, raw: mid.slice(4), legacyCS: false, gameMode: 'br' };
  if (mid.startsWith('br:')) return { mode: 'br', raw: mid.slice(3), legacyCS: false };
  if (mid.startsWith('csr:')) return { mode: 'cs', raw: mid.slice(4), legacyCS: false };
  if (mid.startsWith('cs:')) return { mode: 'cs', raw: mid.slice(3), legacyCS: false };
  return { mode: null, raw: mid, legacyCS: false };
}

// applyRankToAccounts aplica o rp_delta em cada jogador da partida ranqueada.
// Transacional, idempotente por (match_id, account_id, mode) via UNIQUE INDEX
// em rank_history. Rodada duas vezes com o mesmo match_id vira no-op.
function applyRankToAccounts(matchIdRaw, mode, players) {
  if (mode === 'cs') return applyCSStars(matchIdRaw, players);
  if (mode !== 'br') return 0;
  const modeCol = 'br';
  const db = accounts.db;
  const now = Math.floor(Date.now() / 1000);

  // Prepared statements �?" Node.js built-in SQLite Ac sA-ncrono e MUITO mais rA�pido com prep.
  const selectRank = db.prepare(`
    SELECT ${modeCol}_rank_tier    AS tier,
           ${modeCol}_rank_rp      AS rp,
           ${modeCol}_rank_peak    AS peak,
           ${modeCol}_rank_season  AS season,
           ${modeCol}_rank_matches AS matches
    FROM accounts WHERE account_id = ?
  `);
  const updateRank = db.prepare(`
    UPDATE accounts SET
      ${modeCol}_rank_tier    = @tier,
      ${modeCol}_rank_rp      = @rp,
      ${modeCol}_rank_peak    = @peak,
      ${modeCol}_rank_matches = @matches,
      ${modeCol}_rank_season  = @season
    WHERE account_id = @account_id
  `);
  const insertHistory = db.prepare(`
    INSERT OR IGNORE INTO rank_history
      (match_id, account_id, mode, rp_before, rp_delta, rp_after,
       tier_before, tier_after, kills, result, is_mvp, season, created_at)
    VALUES (@match_id, @account_id, @mode, @rp_before, @rp_delta, @rp_after,
            @tier_before, @tier_after, @kills, @result, @is_mvp, @season, @created_at)
  `);
  const selectHistory = db.prepare(`
    SELECT rp_before, rp_delta, rp_after, tier_before, tier_after
    FROM rank_history
    WHERE match_id = ? AND account_id = ? AND mode = 'br'
  `);

  // TransaAA�o: TODAS as mudanAas de rank da partida vA�o juntas, ou nenhuma.
  const tx = db.transaction((mid, mode, players) => {
    let applied = 0;
    for (const pr of players) {
      const delta = pr.rank_points | 0;
      if (!pr.account_id) continue;
      // rp_delta pode ser 0 (empate + zero kills). Ainda gravamos em
      // rank_history pra debug, mas nA�o incrementamos matches se delta==0?
      // DecisA�o: SEMPRE conta matches pra manter a estatA-stica correta.
      const before = selectRank.get(pr.account_id);
      if (!before) {
        logger.warn(`[settlement] rank: account ${pr.account_id} not found �?" skip`);
        continue;
      }
      const state = {
        tier: before.tier | 0,
        rp: before.rp | 0,
        peak: before.peak | 0,
        season: BR_SEASON,
        matches: before.matches | 0
      };
      const next = rank.applyDelta(state, delta, DEMOTE_PROTECT);
      pr._rank_before_internal = state.rp;
      pr._rank_after_internal = next.rp;
      pr._rank_before_tier = state.tier;
      pr._rank_after_tier = next.tier;
      pr._rank_applied_delta = next.rp - state.rp;

      // rank_history primeiro (idempotA�ncia: INSERT OR IGNORE por UNIQUE
      // (match_id, account_id, mode)). Se jA� existe, o UPDATE tambAcm Ac pulado.
      const hist = insertHistory.run({
        match_id: mid,
        account_id: pr.account_id,
        mode,
        rp_before: state.rp,
        rp_delta: next.rp - state.rp,
        rp_after: next.rp,
        tier_before: state.tier,
        tier_after: next.tier,
        kills: pr.kills | 0,
        result: mode === 'br'
          ? ((pr.placement | 0) || (pr.win ? 1 : 2)) // exact BR placement
          : (pr.win ? 1 : 0), // CS: 1 = win, 0 = loss
        is_mvp: 0, // marcador reservado �?" TODO: passar isMVP no PR
        season: BR_SEASON,
        created_at: now
      });
      if (hist.changes === 0) {
        // Redelivery: reuse the exact original before/after values so the
        // result animation remains deterministic even under floor/protection.
        const prior = selectHistory.get(mid, pr.account_id);
        if (prior) {
          pr._rank_before_internal = prior.rp_before | 0;
          pr._rank_after_internal = prior.rp_after | 0;
          pr._rank_before_tier = prior.tier_before | 0;
          pr._rank_after_tier = prior.tier_after | 0;
          pr._rank_applied_delta = (prior.rp_after | 0) - (prior.rp_before | 0);
        }
        continue;
      }
      updateRank.run({
        account_id: pr.account_id,
        tier: next.tier,
        rp: next.rp,
        peak: next.peak,
        matches: next.matches,
        season: BR_SEASON
      });
      applied++;
      logger.info(`[settlement] rank: acc=${pr.account_id} mode=${mode} delta=${delta >= 0 ? '+' : ''}${delta} ${rank.tierName(state.tier)}(${state.rp}) -> ${rank.tierName(next.tier)}(${next.rp})`);
    }
    return applied;
  });

  try {
    const applied = tx(matchIdRaw, mode, players);
    return applied;
  } catch (err) {
    logger.error(`[settlement] rank tx failed match=${matchIdRaw} mode=${mode}: ${err.message}`);
    return 0;
  }
}

function csStarsRequired(tier) { if (tier <= 6) return 3; if (tier <= 14) return 4; if (tier <= 18) return 5; if (tier >= 19 && tier < 30) return 50; return 0; }
function applyCSStars(matchIdRaw, players) {
  const db = accounts.db; const now = Math.floor(Date.now()/1000);
  const seen = db.prepare("SELECT 1 FROM rank_history WHERE match_id=? AND account_id=? AND mode='cs'");
  const sel = db.prepare('SELECT cs_rank_tier tier, cs_rank_star star, cs_rank_peak peak, cs_rank_season season, cs_rank_matches matches, cs_rank_protect protect, cs_rank_streak streak FROM accounts WHERE account_id=?');
  const upd = db.prepare('UPDATE accounts SET cs_rank_tier=@tier,cs_rank_star=@star,cs_rank_rp=@star,cs_rank_peak=@peak,cs_rank_matches=@matches,cs_rank_season=@season,cs_rank_protect=@protect,cs_rank_streak=@streak WHERE account_id=@account_id');
  const hist = db.prepare("INSERT OR IGNORE INTO rank_history(match_id,account_id,mode,rp_before,rp_delta,rp_after,tier_before,tier_after,kills,result,is_mvp,season,created_at) VALUES(@match_id,@account_id,'cs',@before,@delta,@after,@tier_before,@tier_after,@kills,@result,0,@season,@created_at)");
  let applied=0;
  db.transaction(()=>{for(const pr of players){if(!pr.account_id||seen.get(matchIdRaw,pr.account_id))continue;const s=sel.get(pr.account_id);if(!s)continue;let tier=s.tier||0,star=s.star||0;const bt=tier,bs=star;let d=pr.rank_points|0;if(d>0){if(tier<=0)tier=1;while(d-- >0){if(tier>=30){star++;continue;}star++;const need=csStarsRequired(tier);if(need&&star>=need){star-=need;tier=Math.min(30,tier+1);}}}else if(d<0){if(star>0)star--;else if(tier>1){tier--;star=Math.max(0,csStarsRequired(tier)-1);}}const delta=(pr.rank_points|0);hist.run({match_id:matchIdRaw,account_id:pr.account_id,before:bs,delta,after:star,tier_before:bt,tier_after:tier,kills:pr.kills|0,result:pr.win?1:0,season:CS_SEASON,created_at:now});upd.run({account_id:pr.account_id,tier,star,peak:Math.max(s.peak||0,tier),matches:(s.matches||0)+1,season:CS_SEASON,protect:s.protect||0,streak:pr.win?(s.streak||0)+1:0});pr._rank_before_internal=bs;pr._rank_after_internal=star;pr._rank_before_tier=bt;pr._rank_after_tier=tier;pr._rank_applied_delta=delta;applied++;}})();
  return applied;
}

async function handleMatchResult(env, repo, bus) {
  const mr = Bus.payload(env, 'MatchResult');
  if (!mr.match_id || !Array.isArray(mr.players)) {
    logger.warn('[settlement] match.result missing match_id/players �?" dropping');
    return;
  }

  // V18: descobre modo (cs/br/null) pelo prefixo do match_id.
  const { mode, raw: rawMatchId, legacyCS } = parseRankedMatchId(mr.match_id);
  if (legacyCS) {
    logger.warn(`[settlement] legacy cs: result forced casual match=${rawMatchId}; RP ignored`);
    for (const pr of mr.players) pr.rank_points = 0;
    mr.match_id = rawMatchId;
  }
  if (!mode) { for (const pr of mr.players) { pr.rank_points = 0; pr.placement_points=0; pr.kill_points=0; } }
  if (mode === 'br' || mode === 'cs') {
    // Injeta o match_id "cru" (sem prefixo) nos player results pra manter a
    // idempotA�ncia do repo.settleMatchResult (que espera o mid histA3rico).
    const rankApplied = applyRankToAccounts(rawMatchId, mode, mr.players);
    if (rankApplied) {
      logger.info(`[settlement] rank applied match=${rawMatchId} mode=${mode} players=${rankApplied}`);
    }
    // Refresh the gateway's cached account before the client returns to the
    // lobby, otherwise the next prepare_token can still carry the old RP/tier.
    for (const pr of mr.players) {
      if (!pr.account_id) continue;
      await bus.publishPS('player.updated', 'PlayerUpdated', {
        account_id: Number(pr.account_id),
        changed_fields: mode === 'cs' ? ['cs_rank_star','cs_rank_rp','cs_rank_tier','cs_rank_matches'] : ['br_rank_rp','br_rank_tier','br_rank_matches']
      }).catch((e) => logger.warn(`[settlement] player.updated acc=${pr.account_id}: ${e.message}`));
    }
  }

  // Fluxo antigo �?" coins/xp/kills no ledger Postgres (se DATABASE_URL setado).
  let credited = 0;
  for (const pr of mr.players) {
    if (!pr.account_id) continue;
    try {
      const r = await repo.settleMatchResult(rawMatchId, pr);
      if (r && r.credited) credited++;
    } catch (err) {
      // Modo SQLite-only nA�o implementa settleMatchResult �?" nA�o Ac erro fatal
      // quando o A�nico objetivo era aplicar rank. Log em debug.
      if (!/requires the Postgres/i.test(err.message)) throw err;
    }
  }
  logger.info(`[settlement] match=${mr.match_id} players=${mr.players.length} credited=${credited}${mode ? ` ranked=${mode}` : ''}`);
  try {
    // First push primes UIModelMatch BEFORE cmd 103 opens the result controller.
    await pushMatchStats(mr, repo, bus);
    // A second, idempotent push lands just after the controller opens. Different
    // FF 1.70 builds consume the notification on opposite sides of that edge.
    const retry = setTimeout(() => {
      pushMatchStats(mr, repo, bus).catch((e) => logger.warn(`[settlement] match-stats retry: ${e.message}`));
    }, 1600);
    if (retry.unref) retry.unref();
  } catch (e) {
    logger.warn(`[settlement] match-stats push: ${e.message}`);
  }
}

// Push the post-match result UI to each connected player (protocol STATS /
// MATCHSTATS_NTF) via the gw.push relay, built from the same settled data.
async function pushMatchStats(mr, repo, bus) {
  const accts = {};
  await Promise.all(mr.players.map(async (pr) => {
    accts[pr.account_id] = await repo.getById(pr.account_id).catch(() => null);
  }));
  let pushed = 0;
  const parsed = parseRankedMatchId(mr.match_id);
  for (const pr of mr.players) {
    const details = buildStatsDetails(pr, mr.players, accts, mr.match_id);
    if (!details) continue;
    const { incomeObj, matchStatsObj, resBuffer } = details;
    if (accts[pr.account_id]) require('../services/profileStats114').current().record(
      mr.match_id, pr.account_id, details, Math.floor(Date.now()/1000),
      parsed.mode === 'br' ? BR_SEASON : parsed.mode === 'cs' ? CS_SEASON : 0);

    let cached = false;
    try {
      if (bus) {
        await bus.setKey(`match_stats:${pr.account_id}`, JSON.stringify({ income: incomeObj, stats: matchStatsObj }), 3600);
        await bus.setKey(`pending_match_stats:${pr.account_id}`, resBuffer.toString('base64'), 300);
        cached = true;
      }
    } catch (e) {
      logger.warn(`[settlement] cache match stats acc=${pr.account_id}: ${e.message}`);
    }

    if (cached && (parsed.mode === 'br' || parsed.gameMode === 'br')) await bus.setKey(`match:${parsed.raw}:br-stats-ready:${pr.account_id}`, '1', 45);
    if (cached && parsed.mode === 'cs') await bus.setKey(`match:${parsed.raw}:csr-stats-ready:${pr.account_id}`, '1', 45);

    try {
      await bus.publishPS('gw.push', 'GatewayPush', {
        target_account_id: pr.account_id,
        protocol: EProtocol.STATS,
        cmd: EStats.MATCHSTATS_NTF,
        content: resBuffer
      });
      pushed++;
    } catch (e) {
      logger.warn(`[settlement] publish gw.push acc=${pr.account_id}: ${e.message}`);
    }
  }
  if (pushed) logger.info(`[settlement] processed match-stats for ${pushed} player(s) for match=${mr.match_id}`);
}

async function main() {
  // V18 �?" settlement pode rodar sem Postgres agora (sA3 coins/xp exigem
  // Postgres; rank vive em SQLite). Se DATABASE_URL nA�o estiver setado,
  // seguimos ativos pro rank/match-stats, e cada settleMatchResult falha
  // com "requires the Postgres" que handleMatchResult ignora.
  if (!config.postgres.url) {
    logger.warn('[settlement] DATABASE_URL not set �?" running rank+push only (coins/xp ledger disabled).');
  }
  const repo = getRepo();
  const bus = new Bus({ url: config.redis.url, source: 'settlement', node: config.nodeId });
  const consumer = config.nodeId;
  // A handler throw (e.g. a DB blip) leaves the message PENDING for redelivery �?" safe
  // because settleMatchResult is idempotent on (match_id, account_id) and the rank
  // path uses INSERT OR IGNORE on rank_history (also idempotent).
  bus.subscribeStream('match.result', GROUP, consumer, (env) => handleMatchResult(env, repo, bus));
  logger.info(`[settlement] up �?" consuming stream:match.result as ${GROUP}/${consumer}`);

  const shutdown = async (sig) => {
    logger.info(`[settlement] ${sig} �?" shutting down`);
    try { await bus.close(); } catch (_) { /* ignore */ }
    try { if (repo.close) await repo.close(); } catch (_) { /* ignore */ }
    process.exit(0);
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

module.exports = { parseRankedMatchId, applyRankToAccounts, handleMatchResult, pushMatchStats };

if (require.main === module) {
  main().catch((err) => { logger.error(`[settlement] fatal: ${err.message}`); process.exit(1); });
}

