'use strict';

const { getRepo } = require('../db/repo');
const { clanOf, clanInfoFromAccount } = require('./_clan');

const MEMBER_NORMAL = 1;
const MEMBER_VICE_CAPTAIN = 2;
const MEMBER_CAPTAIN = 3;
const MEMBER_DEPUTY_CAPTAIN = 4;

function idOf(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
}

function uidOf(account) {
  return idOf(account && (account.uid || account.account_id));
}

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function memberId(member) {
  if (member && typeof member === 'object') return idOf(member.account_id || member.uid || member.id);
  return idOf(member);
}

function ensureClan(account) {
  if (!account) return null;
  let clan = account.clan;
  const indexedId = idOf(account.clan_id);
  const clanId = idOf(clan && (clan.id || clan.clan_id)) || indexedId;
  if (!clanId) return null;
  if (!clan || typeof clan !== 'object') clan = {};
  clan.id = clanId;
  clan.clan_id = clanId;
  clan.name = String(clan.name || 'Clan');
  clan.captain_id = idOf(clan.captain_id) || uidOf(account);
  clan.members = Array.isArray(clan.members) ? clan.members : [];
  clan.member_num = idOf(clan.member_num) || clan.members.length;
  account.clan = clan;
  account.clan_id = clanId;
  return clan;
}

function roleFor(clan, uid, rawMember) {
  const captain = idOf(clan && clan.captain_id);
  if (uid && uid === captain) return MEMBER_CAPTAIN;
  const vice = String((clan && clan.vice_captains) || '')
    .split(/[,:;|\s]+/)
    .map(idOf)
    .filter(Boolean);
  if (vice.includes(uid)) return MEMBER_VICE_CAPTAIN;
  if (uid && idOf(clan && clan.deputy_captain) === uid) return MEMBER_DEPUTY_CAPTAIN;
  const raw = idOf(rawMember && rawMember.member_type);
  return raw >= MEMBER_NORMAL && raw <= MEMBER_DEPUTY_CAPTAIN ? raw : MEMBER_NORMAL;
}

function mergedMembers(clan, accounts) {
  const byId = new Map();
  const rawMembers = Array.isArray(clan && clan.members) ? clan.members : [];
  for (const raw of rawMembers) {
    const uid = memberId(raw);
    if (!uid) continue;
    byId.set(uid, {
      ...(raw && typeof raw === 'object' ? clone(raw) : {}),
      account_id: uid,
      uid,
      member_type: roleFor(clan, uid, raw),
      join_at: idOf(raw && raw.join_at) || idOf(clan.create_at),
      honor_point: idOf(raw && raw.honor_point),
      race_point: idOf(raw && raw.race_point),
      last_gain_rp_at: idOf(raw && raw.last_gain_rp_at)
    });
  }
  for (const account of accounts || []) {
    const uid = uidOf(account);
    const accountClanId = idOf(account && account.clan_id) || idOf(account && account.clan && (account.clan.id || account.clan.clan_id));
    if (!uid || accountClanId !== idOf(clan && (clan.id || clan.clan_id))) continue;
    const previous = byId.get(uid) || {};
    byId.set(uid, {
      ...previous,
      account_id: uid,
      uid,
      member_type: roleFor(clan, uid, previous),
      join_at: idOf(previous.join_at) || idOf(clan.create_at),
      honor_point: idOf(previous.honor_point),
      race_point: idOf(previous.race_point),
      last_gain_rp_at: idOf(previous.last_gain_rp_at)
    });
  }
  const captain = idOf(clan && clan.captain_id);
  if (captain && !byId.has(captain)) {
    byId.set(captain, {
      account_id: captain,
      uid: captain,
      member_type: MEMBER_CAPTAIN,
      join_at: idOf(clan.create_at),
      honor_point: idOf(clan.honor_point),
      race_point: idOf(clan.race_point),
      last_gain_rp_at: idOf(clan.last_gain_rp_at)
    });
  }
  return [...byId.values()].sort((a, b) => (b.member_type === MEMBER_CAPTAIN) - (a.member_type === MEMBER_CAPTAIN) || a.uid - b.uid);
}

async function allAccounts() {
  const repo = getRepo();
  const accounts = typeof repo.listAccountsWithClans === 'function'
    ? await repo.listAccountsWithClans()
    : [];
  return (accounts || []).filter(Boolean).map((account) => {
    ensureClan(account);
    return account;
  });
}

function findOwner(accounts, clanId) {
  const id = idOf(clanId);
  const candidates = (accounts || []).filter((account) => {
    const clan = ensureClan(account);
    return clan && idOf(clan.id || clan.clan_id) === id;
  });
  return candidates.find((account) => idOf(account.clan && account.clan.captain_id) === uidOf(account))
    || candidates.find((account) => idOf(account.clan && account.clan.captain_id) === id)
    || candidates[0]
    || null;
}

async function resolveClanById(clanId) {
  const id = idOf(clanId);
  if (!id) return null;
  const accounts = await allAccounts();
  const owner = findOwner(accounts, id);
  if (!owner) return null;
  const clan = ensureClan(owner);
  clan.members = mergedMembers(clan, accounts);
  clan.member_num = clan.members.length;
  return { owner, clan, accounts, memberEntries: clan.members };
}

async function searchClansByName(query) {
  const needle = String(query || '').trim().toLocaleLowerCase();
  const accounts = await allAccounts();
  const groups = new Map();
  for (const account of accounts) {
    const clan = ensureClan(account);
    if (!clan) continue;
    const name = String(clan.name || 'Clan');
    if (needle && !name.toLocaleLowerCase().includes(needle)) continue;
    const id = idOf(clan.id || clan.clan_id);
    if (!groups.has(id)) groups.set(id, account);
  }
  const results = [];
  for (const owner of groups.values()) {
    const resolved = await resolveClanById(owner.clan.id || owner.clan.clan_id);
    if (resolved) results.push(resolved);
    if (results.length >= 20) break;
  }
  return results;
}

function infoOf(resolved) {
  if (!resolved || !resolved.owner || !resolved.clan) return null;
  return clanInfoFromAccount({ ...resolved.owner, clan: resolved.clan });
}

function memberEntry(resolved, uid) {
  return (resolved && resolved.memberEntries || []).find((entry) => memberId(entry) === idOf(uid)) || null;
}

function accountFor(resolved, uid) {
  const id = idOf(uid);
  return (resolved && resolved.accounts || []).find((account) => uidOf(account) === id) || null;
}

function isManager(resolved, uid) {
  const entry = memberEntry(resolved, uid);
  return !!entry && (entry.member_type === MEMBER_CAPTAIN || entry.member_type === MEMBER_VICE_CAPTAIN || entry.member_type === MEMBER_DEPUTY_CAPTAIN);
}

function syncAccountToClan(account, clan, memberType) {
  if (!account || !clan) return account;
  account.clan = clone(clan);
  account.clan.members = clone(clan.members || []);
  account.clan_id = idOf(clan.id || clan.clan_id);
  const uid = uidOf(account);
  const type = memberType || roleFor(clan, uid, null);
  account.clan.role = type === MEMBER_CAPTAIN ? 'captain' : type === MEMBER_VICE_CAPTAIN ? 'vice_captain' : type === MEMBER_DEPUTY_CAPTAIN ? 'deputy_captain' : 'member';
  return account;
}

function applicationsOf(clan) {
  return Array.isArray(clan && clan.applications) ? clan.applications : [];
}

function invitationsOf(account) {
  return Array.isArray(account && account.clan_invitations) ? account.clan_invitations : [];
}

function emptyClan() {
  return { id: 0, clan_id: 0, name: null, role: 'none', rank: 0, points: 0, members: [], applications: [] };
}

function syncCurrentAccount(target, resolved) {
  const source = accountFor(resolved, uidOf(target));
  if (!source || source === target) return target;
  for (const key of Object.keys(target)) delete target[key];
  Object.assign(target, clone(source));
  return target;
}

async function persistAccounts(accounts) {
  const repo = getRepo();
  const seen = new Set();
  for (const account of accounts || []) {
    const uid = uidOf(account);
    if (!uid || seen.has(uid)) continue;
    seen.add(uid);
    await repo.save(account);
  }
}

module.exports = {
  MEMBER_NORMAL,
  MEMBER_VICE_CAPTAIN,
  MEMBER_CAPTAIN,
  MEMBER_DEPUTY_CAPTAIN,
  idOf,
  uidOf,
  ensureClan,
  mergedMembers,
  resolveClanById,
  searchClansByName,
  infoOf,
  memberEntry,
  accountFor,
  isManager,
  syncAccountToClan,
  emptyClan,
  applicationsOf,
  invitationsOf,
  syncCurrentAccount,
  persistAccounts,
  allAccounts
};
