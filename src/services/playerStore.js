'use strict';
const { BR_SEASON, CS_SEASON } = require('./rankSeasons');
const verification = require('../verified');
const { isVerified, getEffectiveRole, VERIFIED_ROLE_MASK } = verification;

/**
 * playerStore �?" acesso e mutaAA�o das contas de jogador.
 *
 * Criado em 10/08/2026 para corrigir as regressA�es da auditoria:
 *
 *  - Patentes: o painel gravava apenas em `state.rank`/`state.ranking_points`,
 *    mas o jogo lA� `acc.br_rank_tier || acc.rank` e `acc.cs_rank_tier || 1`
 *    (src/handlers/_shared.js). Agora escrevemos nas COLUNAS e no state.
 *  - Likes: nA�o existia campo algum; `_shared.js` devolvia `liked: 9999` fixo.
 *    Agora existe `state.likes` e o painel controla o valor.
 *  - Troca de UID: a versA�o antiga sA3 fazia UPDATE na tabela accounts e deixava
 *    amigos, convites e guilda apontando para o UID antigo. Agora a troca Ac
 *    transacional e atualiza todas as referA�ncias conhecidas.
 */

// Internal engine TierID stays 0..30; API/panel values use native OBB IDs.
const presentation = require('./rankPresentation114');
const master = require('./rankMaster114');
const PANEL_MAX_TIER = 30;
const RANKS = presentation.list('br');
const CS_RANKS = presentation.list('cs');

function clampInt(value, min, max, fallback = min) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function parseJson(value, fallback = {}) {
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value || '{}') : value;
    return parsed && typeof parsed === 'object' ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function readState(row) {
  const state = verification.applyRow(parseJson(row && row.state, {}), row);
  if (!state.wallet) state.wallet = { coins: state.coins || 0, gems: state.gems || 0 };
  if (!state.selected_items) state.selected_items = {};
  return state;
}

/**
 * Extrai os emotes tanto do formato proto ({ emotes: [{slot_id, emote_id}] })
 * quanto do formato antigo (array simples de ids).
 */
function readEmotes(selectedItems = {}) {
  const raw = selectedItems.emotes;
  if (!raw) return [];
  if (Array.isArray(raw)) return raw.map(Number).filter(Boolean);
  if (Array.isArray(raw.emotes)) return raw.emotes.map((entry) => Number(entry.emote_id)).filter(Boolean);
  return [];
}

function createStore(db, { onPlayerUpdated } = {}) {
  verification.configureDatabase(db);
  const hasColumn = (() => {
    const columns = new Set(db.prepare('PRAGMA table_info(accounts)').all().map((row) => row.name));
    return (name) => columns.has(name);
  })();

  const HAS_BR_COLUMNS = hasColumn('br_rank_tier');
  const HAS_CS_COLUMNS = hasColumn('cs_rank_tier');
  const titleBoards = {};
  function masterLevel(uid, kind) {
    const row = getRow(uid);
    if (!row || Number(row[`${kind}_rank_season`]) !== master.seasonFor(kind)) return 0;
    const chosen = master.explicitLevel({...readState(row), ...row}, kind);
    if (chosen) return chosen;
    const model = require('../db/rank');
    if (Number(row[`${kind}_rank_tier`]) < model.TIER.CHALLENGER_1 ||
        kind === 'br' && Number(row.br_rank_rp) < model.TIER_MIN[model.TIER.CHALLENGER_1]) return 0;
    titleBoards[kind] ||= require('./rankLeaderboard').createLeaderboard(db,
      id => { const row = getRow(id); return row ? {...readState(row), ...row} : null; },
      () => ({}), kind === 'br' ? require('../db/rank').clientRP : Number, master.seasonFor(kind), kind);
    return master.levelForPosition(titleBoards[kind].peakPosition(uid));
  }

  function getRow(uid) {
    return db.prepare('SELECT * FROM accounts WHERE account_id = ?').get(Number(uid));
  }

  function exists(uid) {
    return !!db.prepare('SELECT 1 AS ok FROM accounts WHERE account_id = ?').get(Number(uid));
  }

  /** Resumo usado nas listagens do painel. */
  function summary(row, onlineSet = new Set()) {
    const state = readState(row);
    const selected = state.selected_items || {};
    const verifiedBadge = isVerified(state);
    const grantedRole = (Number(state.role) || 0) & 524287;
    const brMaster = masterLevel(row.account_id, 'br'), csMaster = masterLevel(row.account_id, 'cs');
    return {
      uid: Number(row.account_id),
      nickname: state.nickname || row.nickname || 'Player',
      level: Number(state.level || row.level || 1),
      exp: Number(state.exp || 0),
      coins: Number(state.coins || state.wallet?.coins || 0),
      gems: Number(state.gems || state.wallet?.gems || 0),
      likes: Number(state.likes ?? 0),
      rank: presentation.clientRank({...state,...row}, 'br'),
      br_master_level: brMaster,
      br_rank_label: master.divisions.find(d => d.value === brMaster)?.label || '',
      ranking_points: Number(row.br_rank_rp || state.ranking_points || 0),
      cs_rank: presentation.clientRank({...state,...row}, 'cs'),
      cs_master_level: csMaster,
      cs_rank_label: master.divisions.find(d => d.value === csMaster)?.label || '',
      cs_star: Number(row.cs_rank_star || state.cs_rank_star || 0),
      cs_ranking_points: Number(row.cs_rank_rp || state.cs_rank_rp || 0),
      show_rank: !!state.show_rank,
      banned: !!state.banned,
      ban_reason: state.ban_reason || '',
      // The panel edits grants, including aliases hidden in the client picker.
      verified: verifiedBadge,
      verified_badge: verifiedBadge,
      profile_verified_role: grantedRole & VERIFIED_ROLE_MASK,
      role: grantedRole,
      badge_info: verification.getDisplayBadge(state),
      badge_label: verification.badgeLabel(state),
      elite_pass: !!state.elite_pass,
      prime: !!state.prime || Number(state.prime_level || 0) > 0,
      prime_level: Number(state.prime_level || (state.prime ? 1 : 0)),
      angelical_banner: !!state.admin_cosmetics?.angelical_banner,
      angelical_avatar: !!state.admin_cosmetics?.angelical_avatar,
      region: state.region || row.region || '',
      language: state.language || row.language || '',
      clan_id: Number(row.clan_id || 0),
      clan_name: state.clan?.name || '',
      created_at: row.created_at,
      last_login_at: row.last_login_at,
      online: onlineSet.has(Number(row.account_id)),
      backpack_count: Array.isArray(state.backpack?.items) ? state.backpack.items.length : 0,
      friends_count: Array.isArray(state.friends) ? state.friends.length : 0,
      avatar_id: Number(selected.avatar_id || 0),
      banner_id: Number(selected.banner_id || 0),
      head_pic: Number(selected.head_pic || 0)
    };
  }

  /** Detalhe completo para o modal de gerenciamento. */
  function detail(uid, onlineSet = new Set(), { itemName } = {}) {
    const row = getRow(uid);
    if (!row) return null;
    const state = readState(row);
    const resolveName = typeof itemName === 'function' ? itemName : () => '';
    const backpack = Array.isArray(state.backpack?.items)
      ? state.backpack.items.map((item) => ({
        item_id: Number(item.item_id),
        count: Number(item.count || 1),
        created_at: item.created_at || null,
        name: resolveName(Number(item.item_id))
      }))
      : [];
    const selected = state.selected_items || {};
    return {
      ...summary(row, onlineSet),
      open_id: row.open_id,
      open_id_type: row.open_id_type,
      plat_id: row.plat_id,
      device_id: row.device_id,
      client_version: row.client_version,
      selected_items: selected,
      clothes: Array.isArray(selected.clothes) ? selected.clothes.map(Number).filter(Boolean) : [],
      emotes: readEmotes(selected),
      skin_color: Number(selected.skin_color || 0),
      friends: Array.isArray(state.friends) ? state.friends : [],
      clan: state.clan || null,
      mails: Array.isArray(state.mails) ? state.mails.slice(-50).reverse() : [],
      backpack,
      rank_meta: {
        br_peak: presentation.clientPeak({...state,...row}, 'br'),
        br_season: BR_SEASON,
        br_matches: Number(row.br_rank_matches || 0),
        cs_peak: presentation.clientPeak({...state,...row}, 'cs'),
        cs_season: CS_SEASON,
        cs_matches: Number(row.cs_rank_matches || 0),
        cs_streak: Number(row.cs_rank_streak || 0),
        cs_protect: Number(row.cs_rank_protect || 0)
      },
      state_flags: {
        match_token_num: Number(state.match_token_num || 999),
        ep_badge_count: Number(state.ep_badge_count || 0),
        ep_badge_id: Number(state.ep_badge_id || 0),
        skateboard_id: Number(state.skateboard_id || 0)
      }
    };
  }

  /**
   * Aplica um mutator ao state e persiste. `columns` permite atualizar colunas
   * dedicadas na mesma transaAA�o (usado por patentes).
   */
  function write(uid, mutator, options = {}) {
    const result = db.transaction(() => writeLocked(uid, mutator, options)).immediate();
    if (result && typeof onPlayerUpdated === 'function') Promise.resolve(onPlayerUpdated(Number(uid))).catch(() => {});
    return result;
  }
  function writeLocked(uid, mutator, { columns = null } = {}) {
    const row = getRow(uid);
    if (!row) return null;
    const state = readState(row);
    const before = JSON.parse(JSON.stringify(state));
    mutator(state, row);
    if (state.coins !== undefined) state.wallet = { ...(state.wallet || {}), coins: state.coins };
    if (state.gems !== undefined) state.wallet = { ...(state.wallet || {}), gems: state.gems };

    const runner = db.transaction(() => {
      if (state.role !== before.role || JSON.stringify(state.badge_info) !== JSON.stringify(before.badge_info) || !verification.validBadge(state, state.badge_info)) verification.persist(db, uid, state);
      db.prepare('UPDATE accounts SET state = ?, nickname = ?, level = ? WHERE account_id = ?').run(
        JSON.stringify(state),
        state.nickname || row.nickname,
        Number(state.level || row.level || 1),
        Number(uid)
      );
      if (columns && Object.keys(columns).length) {
        const usable = Object.entries(columns).filter(([name]) => hasColumn(name));
        if (usable.length) {
          const assignments = usable.map(([name]) => `${name} = ?`).join(', ');
          db.prepare(`UPDATE accounts SET ${assignments} WHERE account_id = ?`)
            .run(...usable.map(([, value]) => value), Number(uid));
        }
      }
    });
    runner();

    return { before, after: state };
  }

  /** Define ou ajusta os likes de um jogador. */
  function setLikes(uid, { mode = 'set', likes = 0, hardCap = 999999999 }) {
    const amount = clampInt(likes, -hardCap, hardCap, 0);
    let applied = 0;
    const result = write(uid, (state) => {
      const current = Number(state.likes || 0);
      const next = mode === 'add' ? current + amount : amount;
      applied = Math.min(hardCap, Math.max(0, next));
      state.likes = applied;
    });
    return result ? { ...result, likes: applied } : null;
  }

  /** Atualiza patente BR e/ou Clash Squad nas colunas e no state. */
  function setRanks(uid, payload = {}, limits = {}) {
    const pointsCap = limits.rank_points_hard_cap ?? 999999;
    const starCap = limits.cs_star_hard_cap ?? 999;
    const row = getRow(uid);
    if (!row) return null;

    const previous = {...readState(row),...row};
    const brMaster = payload.br_master_level === undefined ? undefined : master.requestedLevel(payload.br_master_level);
    const csMaster = payload.cs_master_level === undefined ? undefined : master.requestedLevel(payload.cs_master_level);
    const brSelection = presentation.selection(brMaster ? master.baseFor('br') : payload.rank, previous, 'br');
    const csSelection = presentation.selection(csMaster ? master.baseFor('cs') : payload.cs_rank, previous, 'cs');
    const brRank = brSelection.tier;
    const brPoints = payload.ranking_points === undefined
      ? Number(row.br_rank_rp || 0)
      : clampInt(payload.ranking_points, 0, pointsCap, 0);
    const csRank = csSelection.tier;
    const csPoints = payload.cs_ranking_points === undefined
      ? Number(row.cs_rank_rp || 0)
      : clampInt(payload.cs_ranking_points, 0, pointsCap, 0);
    const csStar = payload.cs_star === undefined
      ? Number(row.cs_rank_star || 0)
      : clampInt(payload.cs_star, 0, starCap, 0);
    const showRank = payload.show_rank === undefined ? true : !!payload.show_rank;

    const columns = {};
    if (HAS_BR_COLUMNS) {
      columns.br_rank_tier = brRank;
      columns.br_rank_rp = brPoints;
      columns.br_rank_peak = Math.min(PANEL_MAX_TIER, Math.max(Number(row.br_rank_peak || 0), brRank));
      if (hasColumn('br_rank_season')) columns.br_rank_season = BR_SEASON;
    }
    if (HAS_CS_COLUMNS) {
      columns.cs_rank_tier = csRank;
      columns.cs_rank_rp = csPoints;
      columns.cs_rank_star = csStar;
      columns.cs_rank_peak = Math.min(PANEL_MAX_TIER, Math.max(Number(row.cs_rank_peak || 0), csRank));
      if (hasColumn('cs_rank_season')) columns.cs_rank_season = CS_SEASON;
    }

    const result = write(uid, (state) => {
      presentation.remember(state, 'br', brSelection, previous);
      presentation.remember(state, 'cs', csSelection, previous);
      master.remember(state, 'br', brMaster, brSelection, previous);
      master.remember(state, 'cs', csMaster, csSelection, previous);
      state.rank = brRank;
      state.ranking_points = brPoints;
      state.max_rank = Math.min(PANEL_MAX_TIER, Math.max(Number(state.max_rank || 0), brRank));
      state.max_ranking_points = Math.max(Number(state.max_ranking_points || 0), brPoints);
      state.br_rank_tier = brRank;
      state.br_rank_rp = brPoints;
      state.br_rank_season = BR_SEASON;
      state.cs_rank_tier = csRank;
      state.cs_rank_rp = csPoints;
      state.cs_rank_star = csStar;
      state.cs_rank_season = CS_SEASON;
      state.show_rank = showRank;
    }, { columns });

    if (!result) return null;
    return {
      ...result,
      rank: RANKS.find((item) => item.value === brSelection.id) || null,
      cs_rank: CS_RANKS.find((item) => item.value === csSelection.id) || null,
      applied: { rank: brSelection.id, ranking_points: brPoints, cs_rank: csSelection.id, cs_star: csStar, cs_ranking_points: csPoints,
        br_master_level: masterLevel(uid, 'br'), cs_master_level: masterLevel(uid, 'cs') }
    };
  }

  /**
   * Troca o UID de uma conta atualizando todas as referA�ncias.
   * Retorna { from, to, cascaded: [descriAA�o das tabelas/campos atualizados] }.
   */
  function changeUid(oldUid, newUid) {
    const from = Number(oldUid);
    const to = Number(newUid);
    if (!Number.isInteger(to) || to <= 0) throw new Error('O novo UID deve ser um nA�mero inteiro positivo');
    if (to > 9007199254740991) throw new Error('O novo UID excede o limite suportado');
    if (from === to) throw new Error('O novo UID Ac igual ao atual');
    const row = getRow(from);
    if (!row) throw new Error('Jogador nA�o encontrado');
    if (exists(to)) throw new Error(`O UID ${to} jA� estA� em uso por outra conta`);

    const cascaded = [];
    const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((entry) => entry.name));

    const runner = db.transaction(() => {
      // 1. Conta principal.
      db.prepare('UPDATE accounts SET account_id = ? WHERE account_id = ?').run(to, from);
      cascaded.push('accounts.account_id');

      // 2. Campos do prA3prio state que carregam o UID.
      const updatedRow = getRow(to);
      const state = readState(updatedRow);
      state.uid = to;
      state.account_id = to;
      if (state.clan && Number(state.clan.leader_id) === from) state.clan.leader_id = to;
      db.prepare('UPDATE accounts SET state = ? WHERE account_id = ?').run(JSON.stringify(state), to);
      cascaded.push('accounts.state (uid/account_id/clan.leader_id)');

      // 3. ReferA�ncias dentro do state das OUTRAS contas: amigos, convites, guilda.
      const others = db.prepare('SELECT account_id, state FROM accounts WHERE account_id <> ?').all(to);
      let touchedFriends = 0;
      for (const other of others) {
        const otherState = readState(other);
        let changed = false;

        const remap = (list) => {
          if (!Array.isArray(list)) return list;
          return list.map((entry) => {
            if (Number(entry) === from) { changed = true; return to; }
            if (entry && typeof entry === 'object') {
              for (const key of ['account_id', 'uid', 'target_id', 'from_id', 'to_id', 'player_id']) {
                if (Number(entry[key]) === from) { entry[key] = to; changed = true; }
              }
            }
            return entry;
          });
        };

        otherState.friends = remap(otherState.friends);
        otherState.requests = remap(otherState.requests);
        if (otherState.clan) {
          if (Number(otherState.clan.leader_id) === from) { otherState.clan.leader_id = to; changed = true; }
          if (Array.isArray(otherState.clan.members)) otherState.clan.members = remap(otherState.clan.members);
        }

        if (changed) {
          db.prepare('UPDATE accounts SET state = ? WHERE account_id = ?').run(JSON.stringify(otherState), other.account_id);
          touchedFriends += 1;
        }
      }
      if (touchedFriends) cascaded.push(`${touchedFriends} conta(s) com amigos/convites/guilda remapeados`);

      // 4. Tabelas auxiliares que referenciam a conta.
      const auxiliary = [
        ['rank_history', 'account_id'],
        ['auth_pairings', 'account_id'],
        ['web_users', 'account_id']
      ];
      for (const [table, column] of auxiliary) {
        if (!tables.has(table)) continue;
        const columns = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((entry) => entry.name));
        if (!columns.has(column)) continue;
        const info = db.prepare(`UPDATE ${table} SET ${column} = ? WHERE ${column} = ?`).run(to, from);
        if (info.changes) cascaded.push(`${table}.${column} (${info.changes})`);
      }
    });

    runner();
    if (typeof onPlayerUpdated === 'function') {
      Promise.resolve(onPlayerUpdated(to)).catch(() => {});
    }
    return { from, to, cascaded };
  }

  return {
    RANKS,
    CS_RANKS,
    PANEL_MAX_TIER,
    getRow,
    exists,
    readState,
    summary,
    detail,
    write,
    setLikes,
    setRanks,
    changeUid,
    hasColumn
  };
}

module.exports = { createStore, RANKS, CS_RANKS, PANEL_MAX_TIER, readState, readEmotes, clampInt, parseJson };

