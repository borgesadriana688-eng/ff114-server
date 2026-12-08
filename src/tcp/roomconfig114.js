'use strict';

// Wire semantics: RoomCreateReq.max_member_num is the TOTAL player capacity.
// APK 1.114.1 CheckIsValidPlayerNumSetting divides it by the group size;
// MapConfig in the OBB supplies (map,mode) = (1,1), (1,15), (11,43).
// Capacities are this server's supported limits, not claimed Garena defaults.
const brConfig = require('../../config/battle-royale.json');
const BR_MAX = Math.min(48, Math.max(4, Number(brConfig.max_players) || 48));
const GROUP_SIZES = { 0: 1, 1: 2, 3: 4 };

function capacityOptions(mode, groupMode) {
  if (Number(mode) !== 1) return [8, 6, 4, 2];
  const size = GROUP_SIZES[groupMode];
  if (!size) return [];
  return [...new Set([BR_MAX, 48, 40, 32, 24, 16, 12, 8, 4, 2, 1])]
    .filter(n => n <= BR_MAX && n % size === 0).sort((a, b) => b - a);
}

function geometry(room) {
  if (Number(room.game_mode) === 1) {
    const seats = GROUP_SIZES[room.group_mode];
    return { teams: Math.ceil(room.max_member_num / seats), seats };
  }
  return { teams: 2, seats: room.max_member_num / 2 };
}

function validate(room, errors) {
  if (![1, 2].includes(Number(room.room_type))) return errors.INVALIDROOMTYPE;
  const mode = Number(room.game_mode), map = Number(room.map_id);
  if (!((mode === 1 || mode === 15) && map === 1) && !(mode === 43 && map === 11)) return errors.INVALIDOPTIONS;
  if ((mode !== 1 && room.group_mode !== 3) || !GROUP_SIZES[room.group_mode]) return errors.INVALIDOPTIONS;
  if (!capacityOptions(mode, room.group_mode).includes(room.max_member_num)) return errors.INVALIDMEMBERNUM;
  if (![0, 1, 2, 4, 8].includes(room.max_spectator_num)) return errors.INVALIDOPTIONS;
  if (room.is_cs_advanced && mode !== 15) return errors.INVALIDOPTIONS;
  return null;
}

module.exports = { capacityOptions, geometry, validate, GROUP_SIZES };
