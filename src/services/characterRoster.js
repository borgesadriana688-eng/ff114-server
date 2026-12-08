/**
 * Character Roster & Skill definitions for Free Fire (OB40 1.99.1).
 *
 * Defines all playable characters, their native skills, awakening pairs,
 * and 4-slot skill layouts with maximum unlocked level (level 6).
 */

'use strict';

const ROSTER_DEFINITIONS = [
  { id: 102000001, name: 'Primis', skill: 0, active: false },
  { id: 102000002, name: 'Nulla', skill: 0, active: false },
  { id: 102000003, name: 'Ford', skill: 106, active: false },
  { id: 102000004, name: 'Andrew', skill: 406, active: false },
  { id: 102000005, name: 'Kelly', skill: 506, active: false },
  { id: 102000006, name: 'Olivia', skill: 206, active: false },
  { id: 102000007, name: 'Nikita', skill: 706, active: false },
  { id: 102000008, name: 'Misha', skill: 806, active: false },
  { id: 102000009, name: 'Maxim', skill: 906, active: false },
  { id: 102000010, name: 'Kla', skill: 1006, active: false },
  { id: 102000011, name: 'Paloma', skill: 1106, active: false },
  { id: 102000012, name: 'Miguel', skill: 1206, active: false },
  { id: 102000013, name: 'Caroline', skill: 1306, active: false },
  { id: 102000014, name: 'Antonio', skill: 1406, active: false },
  { id: 102000015, name: 'Wukong', skill: 1506, active: true },
  { id: 102000016, name: 'Hayato', skill: 1606, active: false },
  { id: 102000017, name: 'Laura', skill: 1706, active: false },
  { id: 102000018, name: 'Rafael', skill: 1806, active: false },
  { id: 102000019, name: 'A124', skill: 1906, active: true },
  { id: 102000020, name: 'Joseph', skill: 2006, active: false },
  { id: 102000021, name: 'Shani', skill: 2106, active: false },
  { id: 102000022, name: 'Alok', skill: 2206, active: true },
  { id: 102000023, name: 'Alvaro', skill: 2306, active: false },
  { id: 102000024, name: 'Notora', skill: 2406, active: false },
  { id: 102000025, name: 'Steffie', skill: 2506, active: true },
  { id: 102000026, name: 'Jota', skill: 2606, active: false },
  { id: 102000027, name: 'Kapella', skill: 2706, active: false },
  { id: 102000028, name: 'Wolfrahh', skill: 2806, active: false },
  { id: 102000029, name: 'Luqueta', skill: 2906, active: false },
  { id: 102000030, name: 'Hayato Awaken', skill: 3006, active: false },
  { id: 102000031, name: 'Jai', skill: 3106, active: false },
  { id: 102000032, name: 'K', skill: 3206, active: true },
  { id: 102000033, name: 'Kelly Awaken', skill: 3306, active: false },
  { id: 102000034, name: 'Dasha', skill: 3406, active: false },
  { id: 102000035, name: 'Chrono', skill: 3506, active: true },
  { id: 102000036, name: 'Shirou', skill: 3606, active: false },
  { id: 102000037, name: 'Skyler', skill: 3706, active: true },
  { id: 102000038, name: 'Xayne', skill: 3806, active: true },
  { id: 102000039, name: 'Maro', skill: 3906, active: false },
  { id: 102000040, name: 'D-Bee', skill: 4006, active: false },
  { id: 102000041, name: 'Dimitri', skill: 4106, active: true },
  { id: 102000042, name: 'Thiva', skill: 4206, active: false },
  { id: 102000043, name: 'Leon', skill: 4306, active: false },
  { id: 102000044, name: 'Otho', skill: 4406, active: false },
  { id: 102000045, name: 'Nairi', skill: 4506, active: false },
  { id: 102000046, name: 'Moco Awaken', skill: 4606, active: false },
  { id: 102000047, name: 'Kenta', skill: 4706, active: true },
  { id: 102000048, name: 'Homer', skill: 4806, active: true },
  { id: 102000049, name: 'Iris', skill: 4906, active: true },
  { id: 102000050, name: 'J.Biebs', skill: 5006, active: false },
  { id: 102000051, name: 'Tatsuya', skill: 5106, active: true },
  { id: 102000052, name: 'Luna', skill: 5206, active: false },
  { id: 102000053, name: 'Santino', skill: 5306, active: true },
  { id: 102000054, name: 'Orion', skill: 5406, active: true },
  { id: 102000055, name: 'Alok Awaken', skill: 5506, active: true },
  { id: 102000056, name: 'Sonia', skill: 5606, active: false }
];

// Awakening mapping (original -> awakened)
const AWAKENING_PAIRS = [
  { original_id: 102000005, awaken_id: 102000033, name: 'Kelly The Swift' },
  { original_id: 102000016, awaken_id: 102000030, name: 'Hayato Firebrand' },
  { original_id: 102000008, awaken_id: 102000046, name: 'Moco Enigma' },
  { original_id: 102000004, awaken_id: 102000040, name: 'Andrew The Fierce' },
  { original_id: 102000022, awaken_id: 102000055, name: 'Alok Awakened' },
  { original_id: 102000023, awaken_id: 102000053, name: 'Alvaro Awakened' }
];

/**
 * Returns default 4-slot skill layout for a character:
 * Slot 0: native skill
 * Slot 1: complementary passive (unlocked)
 * Slot 2: complementary passive (unlocked)
 * Slot 3: complementary passive (unlocked)
 */
function createDefaultSkills(avatarId, nativeSkill) {
  const skills = [];
  const s0 = nativeSkill || avatarId;
  skills.push({ slot_id: 0, skill_id: s0 });

  // Provide high-utility unlocked slots (Kelly speed 506, Hayato armor pen 1606, Maxim heal speed 906)
  const passives = [506, 1606, 906];
  for (let i = 0; i < passives.length; i++) {
    const slotId = i + 1;
    // Don't duplicate native skill
    const skillId = passives[i] === s0 ? 1006 : passives[i];
    skills.push({ slot_id: slotId, skill_id: skillId });
  }

  return skills;
}

/**
 * Creates or updates a full level 6 character profile document.
 */
function buildCharacterProfile(def, isSelected = false) {
  const nativeSkill = def.skill || def.id;
  return {
    avatar_id: def.id,
    unlocked_level: 6,
    skin_color: 5,
    clothes: [203000001, 204000001, 205000001],
    equiped_skills: createDefaultSkills(def.id, nativeSkill),
    is_selected: isSelected,
    pve_primary_weapon: 0,
    is_selected_awaken: false,
    end_time: 0
  };
}

/**
 * Returns the full list of all available skill IDs so the client's skill
 * selection menu displays every active and passive skill.
 */
function getAllSkillIds() {
  const ids = new Set();
  for (const def of ROSTER_DEFINITIONS) {
    if (def.skill > 0) {
      ids.add(def.skill);
    }
    ids.add(def.id);
  }
  // Common numeric variants
  const commonTiers = [
    106, 206, 306, 406, 506, 606, 706, 806, 906, 1006,
    1106, 1206, 1306, 1406, 1506, 1606, 1706, 1806, 1906, 2006,
    2106, 2206, 2306, 2406, 2506, 2606, 2706, 2806, 2906, 3006,
    3106, 3206, 3306, 3406, 3506, 3606, 3706, 3806, 3906, 4006,
    4106, 4206, 4306, 4406, 4506, 4606, 4706, 4806, 4906, 5006,
    5106, 5206, 5306, 5406, 5506, 5606
  ];
  for (const s of commonTiers) ids.add(s);
  return Array.from(ids).sort((a, b) => a - b);
}

/**
 * Ensures account has all roster characters available and leveled up.
 */
function ensureRosterComplete(account) {
  if (!account.profile) account.profile = {};
  if (!Array.isArray(account.profile.profiles)) account.profile.profiles = [];

  const existingMap = new Map();
  for (const p of account.profile.profiles) {
    if (p && p.avatar_id) existingMap.set(p.avatar_id, p);
  }

  let hasSelected = false;
  for (const p of account.profile.profiles) {
    if (p && p.is_selected) hasSelected = true;
  }

  let modified = false;
  for (let i = 0; i < ROSTER_DEFINITIONS.length; i++) {
    const def = ROSTER_DEFINITIONS[i];
    const existing = existingMap.get(def.id);
    if (!existing) {
      const isSel = !hasSelected && i === 0;
      if (isSel) hasSelected = true;
      const newP = buildCharacterProfile(def, isSel);
      account.profile.profiles.push(newP);
      existingMap.set(def.id, newP);
      modified = true;
    } else {
      // Ensure level 6 and at least 4 skill slots
      if ((existing.unlocked_level || 0) < 6) {
        existing.unlocked_level = 6;
        modified = true;
      }
      if (!Array.isArray(existing.equiped_skills) || existing.equiped_skills.length < 4) {
        existing.equiped_skills = createDefaultSkills(def.id, def.skill || def.id);
        modified = true;
      }
    }
  }

  return modified;
}

module.exports = {
  ROSTER_DEFINITIONS,
  AWAKENING_PAIRS,
  createDefaultSkills,
  buildCharacterProfile,
  getAllSkillIds,
  ensureRosterComplete
};
