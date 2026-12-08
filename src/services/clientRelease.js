'use strict';

// Config/NewVersion in the supplied 1.114.1 APK/OBB is "OB50".
// The client compares this release token, not the numeric resource version.
const RELEASE_VERSION = process.env.GAME_RELEASE_VERSION || 'OB50';

function releaseVersions() {
  // A single supported release makes ProcessReleaseVersion clear its dual-
  // version window and mark this client as current. Native protobuf tag: 63.
  return [{ name: RELEASE_VERSION, start_time: 1767225600, end_time: 1924991999 }];
}

module.exports = { RELEASE_VERSION, releaseVersions };
