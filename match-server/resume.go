package main

import (
	"fmt"
	"log"

	"libmadoka/match-server/message"
	"libmadoka/match-server/packet"
)

// Reconnect-by-account, for clients that re-dial mid-join.
//
// cmd 110 BattleStart is what pulls a pre-1.70 client off the waiting island, but the
// client implements it as LoadMPBattleGame(CREATE_NEW_CONN): it drops the UDP socket,
// opens a NEW one, and posts its join again. Without the handling here that re-join looks
// like a brand-new player, so the manager hands it a fresh roster slot — and then sends it
// cmd 110 again, which makes it re-dial again. That is the loading-screen ↔ map-screen loop:
// each pass burns another slot (1, 2, 3, …) with the same human behind all of them.
//
// The account id from the signed prepare_token is stable across the re-dial, so it is the
// identity to route on: a join whose account is already on a roster RESUMES that player —
// same entity id, same slot, same inventory — on the new connection, and the join tail then
// omits cmd 110 (resumed == true) so the client settles instead of re-dialing forever.

// findByAccount returns the live match holding this account and that player's session, or
// (nil, nil). Called under the manager lock from join().
func (mgr *MatchManager) findByAccount(accountID uint64) (*Match, *session) {
	if accountID == 0 {
		return nil, nil
	}
	route, ok := mgr.accounts[accountID]
	if !ok || route.match == nil || route.session == nil || route.match.ended {
		return nil, nil
	}
	return route.match, route.session
}

// resume moves a player's identity and gameplay state from its old (dead) connection onto
// the new one, then replays the join handshake on the new socket. It runs on the match
// loop's goroutine, so touching m.players here is safe.
//
// What carries over is everything the client cannot tell us again: the entity/RepID the
// rest of the match already knows this player by, the roster slot and team, the inventory
// and equipment, and the last known position. What does NOT carry over is cmd 110 — see
// sendJoinTail — because re-sending it is what caused the re-dial in the first place.
func (m *Match) resume(old, s *session) {
	// Public BR combines queue entrants under the first match's lifecycle/settlement id. Keep
	// reconnects on that same id even when the user's renewed token still carries their old mid.
	// Disable the replaced writer before touching the roster: queued CS packets (especially cmd 394)
	// must not leak into the newly connected client socket after it has rejoined another scene.
	old.stopped.Store(true)
	if old.out != nil {
		old.out.disable()
	}
	m.normalizeBRMatchID(s)
	s.entityID, s.repID, s.faction, s.team, s.slot = old.entityID, old.repID, old.faction, old.team, old.slot
	s.player.EntityID = s.entityID
	s.player.TeamIdx = old.player.TeamIdx
	s.player.SpawnPos, s.player.SpawnFace = old.player.SpawnPos, old.player.SpawnFace
	s.playerPos = old.playerPos
	// BR flight state belongs to the roster slot across cmd=110's forced re-dial.
	// Reset the one-shot init flag because the replacement UDP session needs its own
	// ONBOARD sync; preserve whether this player already descended from the plane.
	s.brPlaneSawAltitude = old.brPlaneSawAltitude
	s.brPlaneJumped = old.brPlaneJumped
	s.brPlaneInitSent = false

	// Carry the loadout so the player does not come back empty-handed.
	s.coins = old.coins
	s.uidCounter = old.uidCounter
	s.equipment = old.equipment
	s.weapons = old.weapons
	s.clientUIDs = old.clientUIDs
	s.itemOnHand = old.itemOnHand
	s.attachments = old.attachments

	s.resumed = true
	s.match = m

	// Swap the new connection into the roster in place of the dead one.
	for i, p := range m.players {
		if p == old {
			m.players[i] = s
			break
		}
	}
	if m.s == old {
		m.s = s
	}
	matchManager.replaceSession(m, old, s)

	log.Printf("[mm-udp] resume: acc=%d ent=%#x slot=%d moved to %v (was %v) — no BattleStart this time",
		s.player.AccountID, s.entityID, s.slot, s.remote, old.remote)

	m.sendResumeHandshake(s)
}

// sendResumeHandshake replays the packets the freshly-dialed client needs to rebuild its
// view: the join result, every entity on the roster (its OWN first, so the client adopts it
// as the local player), the join tail, and a re-bind so the PRI stream routes again.
func (m *Match) sendResumeHandshake(s *session) {
	s.sendDataLog(packet.CmdJoinMatchRes,
		message.JoinMatchRes(0, m.settings.roomSetting, m.settings.roomSetting2), "cmd=100 join res (resume)")
	s.sendDataLog(packet.CmdPlayerJoin, message.PlayerJoin(s.player, m.serverTick()),
		fmt.Sprintf("cmd=101 self ent=%#x %q (resume)", s.player.EntityID, s.player.Name))
	for _, p := range m.players {
		if p != s {
			s.sendDataLog(packet.CmdPlayerJoin, message.PlayerJoin(p.player, m.serverTick()),
				fmt.Sprintf("cmd=101 other ent=%#x (resume)", p.player.EntityID))
		}
	}
	if m.botEntity != 0 {
		s.sendDataLog(packet.CmdPlayerJoin, message.PlayerJoin(m.bot, m.serverTick()),
			fmt.Sprintf("cmd=101 bot ent=%#x (resume)", m.bot.EntityID))
	}
	s.sendJoinTail("(resume)")
	s.sendDataLog(packet.CmdSyncRegionActivities, message.SyncRegionActivitiesDefault(),
		"cmd=176 SYNC_REGION_ACTIVITIES (resume)")
	m.bindAll()
	if m.arena.City != "" {
		m.broadcastZoneIndex() // cmd 412 — the re-dialed client lost its region index; without it the
	} // round-intro resolves zone 99 and no world region streams in
	for _, p := range m.players { // the pawns render holding their current weapon again
		s.sendDataLog(packet.CmdSyncInventory, p.currentInventorySync(),
			fmt.Sprintf("cmd=174 ent=%#x inventory (resume)", p.entityID))
		p.resendEquipTo(s)
		p.resendAttachTo(s)
	}
	if m.battleRoyale && m.brLootSeeded {
		m.sendBattleRoyaleLootTo(s) // the ground loot already placed before the re-dial
	}
	s.startCSMatch() // no-op when the loop is already running
}
