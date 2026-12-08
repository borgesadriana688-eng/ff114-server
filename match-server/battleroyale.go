package main

import (
	"fmt"
	"log"
	"math"
	"math/rand"
	"os"
	"sort"
	"strconv"
	"time"

	"libmadoka/match-server/message"
	"libmadoka/match-server/packet"
)

// Battle Royale is intentionally a separate gameplay path from Clash Squad.
// It does not use CS teams, rounds, shop/economy, arena rotation, CS bot filling,
// teammate revive, or round transitions. The only shared code is the low-level
// packet/replication transport that the 1.70.1 client itself also shares.
// matchMode is the gameplay path a joining player was matched into. It comes from the
// signed prepare_token (token.Claims.MapID / GameMode), which the matchmaker fills from the
// queue entry — never from the client's own cmd-440 bytes, which a modified client controls.
// The zero value is Clash Squad, so an old token (or a manual test join with no token) keeps
// the previous behaviour exactly.
type matchMode struct {
	mapID uint32
	game  uint8
}

// Game-mode ids as the lobby/matchmaker uses them. CS is 15; BR is 1 on map 1 (Bermuda).
const (
	gmBattleRoyale uint8  = 1
	gmClashSquad   uint8  = 15
	brMapID        uint32 = 1
)

// isBattleRoyale reports whether this mode selects the BR path. Requiring BOTH the map and the
// game mode keeps an unexpected/garbage token on the CS path rather than half-starting BR.
func (mm matchMode) isBattleRoyale() bool { return mm.game == gmBattleRoyale && mm.mapID == brMapID }

// sameAs gates match routing: a joining player may only be admitted into a match running the
// SAME map + game mode, so a BR player can never land in a Clash Squad match (and vice versa).
func (mm matchMode) sameAs(o matchMode) bool { return mm.mapID == o.mapID && mm.game == o.game }

// brStage is the BR match state machine. It is deliberately separate from csPhase: BR has no
// buy phase, no rounds and no round transitions, so reusing csPhase would mean gating every CS
// transition on a mode flag. The csPhase the client is told about is set by enter() as usual.
type brStage int

const (
	brWaiting brStage = iota
	brAirplane
	brFight
	brMatchEnd
)

// maxBRPlayers caps a BR match's roster. 48 mirrors the live BR lobby size and is what
// MM_BR_MATCH_SIZE on the matchmaker side forms queues against.
const maxBRPlayers = 48

const (
	brCenterX = 180.0
	brCenterZ = 120.0
	// The initial circle covers the whole legal BR play area.
	brOuterRadius  = 1350.0
	brInnerRadius  = 80.0
	brWaitDuration = 60 * time.Second
	// BR zone: four stages. Players get 3 full minutes between stage transitions;
	// each transition itself takes 30 seconds to close.
	brZoneStageWait  = 3 * time.Minute
	brShrinkDuration = 30 * time.Second
	brDamage         = 12
	brDamageEvery    = 2 * time.Second
)

var brRand = rand.New(rand.NewSource(time.Now().UnixNano()))

// brHoldsOnIsland reports whether BR should keep joining players on the waiting island until the
// gathering countdown ends, instead of dropping them straight onto the battle map. Set
// MATCH_BR_ISLAND=0 to go back to the old behaviour (cmd 110 at join time).
func brHoldsOnIsland() bool { return os.Getenv("MATCH_BR_ISLAND") != "0" }

// brAllowDifferentMatchIDs pools ordinary BR queue entrants into the same open lobby even when
// individual prepare_tokens have distinct mids. This is standard public BR matchmaking; explicit
// room/team claims are excluded by canAdmit. Set MATCH_BR_ALLOW_MID_MISMATCH=0 for strict mids.
func brAllowDifferentMatchIDs() bool { return os.Getenv("MATCH_BR_ALLOW_MID_MISMATCH") != "0" }

// These are BR world spawn points, not CS arenas. They are spread over the Bermuda
// play area so a 48-player match does not stack everybody at one CS gate.
var brSpawnPoints = []message.Vec3{
	{X: 366.6, Y: 16.2, Z: -261.5}, {X: 158.8, Y: 0.8, Z: -148.4}, {X: -146.4, Y: 30.5, Z: 320.5},
	{X: 131.0, Y: 2.6, Z: 415.6}, {X: 306.0, Y: 10.2, Z: 769.7}, {X: 565.5, Y: 25.2, Z: -560.1},
	{X: 659.5, Y: 25.6, Z: -227.0}, {X: 909.9, Y: 49.6, Z: 450.5}, {X: 1010, Y: 12, Z: -120},
	{X: 760, Y: 18, Z: -720}, {X: 420, Y: 8, Z: -780}, {X: 50, Y: 4, Z: -650},
	{X: -250, Y: 8, Z: -520}, {X: -420, Y: 15, Z: -250}, {X: -520, Y: 10, Z: 40},
	{X: -460, Y: 12, Z: 330}, {X: -300, Y: 18, Z: 610}, {X: -20, Y: 10, Z: 760},
	{X: 260, Y: 12, Z: 620}, {X: 520, Y: 18, Z: 520}, {X: 800, Y: 30, Z: 650},
	{X: 1020, Y: 18, Z: 300}, {X: 1080, Y: 0, Z: 20}, {X: 980, Y: 20, Z: -350},
	{X: 780, Y: 8, Z: -500}, {X: 500, Y: 15, Z: -300}, {X: 260, Y: 8, Z: -120},
	{X: 20, Y: 5, Z: 40}, {X: -180, Y: 9, Z: 80}, {X: 60, Y: 15, Z: 260},
	{X: 360, Y: 10, Z: 280}, {X: 600, Y: 12, Z: 260}, {X: 760, Y: 10, Z: 180},
	{X: 440, Y: 20, Z: 470}, {X: 180, Y: 12, Z: 560}, {X: -80, Y: 20, Z: 520},
	{X: -260, Y: 14, Z: 400}, {X: -120, Y: 5, Z: -180}, {X: 40, Y: 8, Z: -360},
	{X: 300, Y: 10, Z: -500}, {X: 620, Y: 16, Z: -420}, {X: 880, Y: 12, Z: -620},
	{X: -600, Y: 15, Z: 620}, {X: -700, Y: 10, Z: 200}, {X: -680, Y: 8, Z: -180},
	{X: -500, Y: 6, Z: -500}, {X: 950, Y: 6, Z: 700}, {X: 200, Y: 4, Z: 900},
}

// --- admission ---------------------------------------------------------------
//
// BR reuses the join HANDSHAKE (cmd 100 / 101 / 130 / 176) but none of the Clash Squad world
// setup: no arena city, no filler bot, no shop, no round. Players gather in a small lobby area
// during brWaiting and are teleported to their drop point when the match starts.

// setupBattleRoyale initialises a fresh BR match's world for its first player.
// The selected arena still supplies the zone/region index needed by the client to stream a world.
// The waiting pawn itself uses battleRoyaleLobbySpawn (the configured lobby coordinate) while the
// actual match drop remains selected from brSpawnPoints when the round starts.
func (m *Match) setupBattleRoyale(s *session) {
	if m.arenasUsed == nil {
		m.arenasUsed = make(map[csArena]bool)
	}
	m.arena = choosePlayerSpawn(&s.player, m.arenasUsed)
	m.arenasUsed[m.arena] = true
	m.round = 1
	m.botEntity = 0
	m.addPlayer(s)
	if cfg.spawn == nil { // use the shared BR waiting-area point, matching later joiners
		s.player.SpawnPos, s.player.SpawnFace = battleRoyaleLobbySpawn(s.slot)
	}
	s.playerPos = s.player.SpawnPos
	log.Printf("[mm-udp] BR waiting area: city=%q zone=%d pos=(%.1f,%.1f,%.1f)",
		m.arena.City, m.arena.ZoneID, s.playerPos.X, s.playerPos.Y, s.playerPos.Z)
}

// admitFirstBattleRoyale is admitFirst's BR path: join handshake + lobby spawn, then run() starts
// the BR lifecycle (startBattleRoyaleLifecycle) instead of the CS phase machine.
func (m *Match) admitFirstBattleRoyale(s *session) {
	m.loadMatchSettings(s.player.MatchID)
	m.settings.noLoadout = true // BR: drop in with fists + medkits; every weapon comes from ground loot
	m.setupBattleRoyale(s)

	s.sendDataLog(packet.CmdJoinMatchRes, message.JoinMatchRes(0, m.settings.roomSetting, m.settings.roomSetting2), "cmd=100 join res (BR)")
	s.sendDataLog(packet.CmdPlayerJoin, message.PlayerJoin(s.player, m.serverTick()),
		fmt.Sprintf("cmd=101 BR self acc=%d ent=%#x %q", s.player.AccountID, s.player.EntityID, s.player.Name))
	s.holdOnIsland = brHoldsOnIsland() // stay on the waiting island until the countdown ends
	s.sendJoinTail("(BR)")
	s.sendDataLog(packet.CmdSyncRegionActivities, message.SyncRegionActivitiesDefault(),
		"cmd=176 SYNC_REGION_ACTIVITIES (DEFAULT) — dynamic-prefab visibility")

	// Everything below this line is what Clash Squad's admitFirst does and BR used to skip. Each of
	// these is part of what makes the client materialise the local pawn instead of parking the
	// camera over the map: the zone circle, the region index that names the city, the PRI binding
	// that maps RepIDs to entities, and the starting inventory the pawn renders holding.
	s.broadcastZone()      // cmd 117 — a circle to stand in
	m.broadcastZoneIndex() // cmd 412 — tells the client WHICH region to stream in (default 99 = miss)
	m.bindAll()            // cmd 118 — without it the cmd 900/901 PRI stream has no pawn to land on
	s.giveLoadout(true)    // cmd 174 + 124 — noLoadout is set for BR, so fists + medkits only

	s.startCSMatch() // starts run(), which branches to the BR lifecycle
}

// admitLaterBattleRoyale admits a 2nd+ player onto a BR match that is still gathering. It runs on
// run()'s goroutine (enqueued by admit), so mutating the roster here is safe.
func (m *Match) admitLaterBattleRoyale(s *session) {
	m.addPlayer(s)
	s.player.SpawnPos, s.player.SpawnFace = battleRoyaleLobbySpawn(s.slot)
	s.playerPos = s.player.SpawnPos
	m.hp[s.entityID] = m.settings.maxHP
	m.life[s.entityID] = lifeAlive

	s.sendDataLog(packet.CmdJoinMatchRes, message.JoinMatchRes(0, m.settings.roomSetting, m.settings.roomSetting2), "cmd=100 join res (BR, later)")
	s.sendDataLog(packet.CmdPlayerJoin, message.PlayerJoin(s.player, m.serverTick()), // own entity FIRST — the client adopts it as the local player
		fmt.Sprintf("cmd=101 BR self ent=%#x %q", s.player.EntityID, s.player.Name))
	for _, p := range m.players {
		if p != s {
			s.sendDataLog(packet.CmdPlayerJoin, message.PlayerJoin(p.player, m.serverTick()),
				fmt.Sprintf("cmd=101 BR other ent=%#x %q", p.player.EntityID, p.player.Name))
		}
	}
	for _, p := range m.players { // learn everyone's current inventory / mounted weapons
		if p != s {
			s.sendDataLog(packet.CmdSyncInventory, p.currentInventorySync(),
				fmt.Sprintf("cmd=174 existing ent=%#x inventory -> BR joiner", p.entityID))
			p.resendEquipTo(s)
			p.resendAttachTo(s)
		}
	}
	s.holdOnIsland = brHoldsOnIsland() && m.brPhase == brWaiting
	s.sendJoinTail("(BR later)")
	s.sendDataLog(packet.CmdSyncRegionActivities, message.SyncRegionActivitiesDefault(), "cmd=176 SYNC_REGION_ACTIVITIES (DEFAULT)")

	for _, p := range m.players { // everyone already in learns the joiner
		if p != s {
			p.sendDataLog(packet.CmdPlayerJoin, message.PlayerJoin(s.player, m.serverTick()),
				fmt.Sprintf("cmd=101 BR new player ent=%#x %q -> %v", s.player.EntityID, s.player.Name, p.remote))
		}
	}

	m.bindAll()
	s.giveLoadout(true) // noLoadout is set for BR -> fists + medkits only
	// A player admitted after the drop (rejoin path) must still see the world that already exists:
	// the ground loot placed at match start and the current safe-zone circle. Without these the
	// joiner sees an empty map and no zone, then takes "invisible" out-of-zone damage.
	if m.brLootSeeded {
		m.sendBattleRoyaleLootTo(s)
	}
	if m.zoneOn {
		m.broadcastBattleRoyaleZoneTo(s)
	}
	log.Printf("[mm-udp] BR admitted player slot=%d ent=%#08x (roster=%d/%d) %v", s.slot, s.entityID, len(m.players), maxBRPlayers, s.remote)
}

// dropBattleRoyaleLoot spills an eliminated player's carried items onto the ground where they
// fell, so the kill is worth taking (BATTLE_ROYALE.md: "Eliminated players drop their carried
// loot"). It reuses the ordinary drop path, so the items merge into a nearby box and every client
// is told about them exactly as a manual cmd-112 drop would. The player's own inventory is then
// cleared, which also stops a spectating corpse from appearing to still carry a gun.
func (m *Match) dropBattleRoyaleLoot(victim uint32) {
	s := m.sessionByEntity(victim)
	if s == nil || len(s.clientUIDs) == 0 {
		return
	}
	pos := s.snapPlayerPos()
	if pos == (message.Vec3{}) {
		pos = s.player.SpawnPos
	}
	// Iterate in a stable order (map iteration is randomised) so the emitted packet order is
	// reproducible — it makes a desync in a capture readable.
	uniques := make([]uint32, 0, len(s.clientUIDs))
	for uid := range s.clientUIDs {
		uniques = append(uniques, uid)
	}
	sort.Slice(uniques, func(i, j int) bool { return uniques[i] < uniques[j] })

	var out []outPkt
	for _, uid := range uniques {
		it := s.clientUIDs[uid]
		if it.data == 0 { // the fist is fixed to the melee slot and is never dropped
			continue
		}
		out = s.dropToGround(it, pos, out)
	}
	s.clientUIDs = map[uint32]lootItem{}
	s.weapons = map[byte]csWeapon{}
	s.equipment = []message.Equipment{{Slot: message.SlotMelee, Data: 0, Unique: 0}}
	s.itemOnHand = 0
	s.flush(out)
	log.Printf("[mm-udp] BR death drop ent=%#x items=%d at (%.1f,%.1f,%.1f)", victim, len(uniques), pos.X, pos.Y, pos.Z)
}

// battleRoyaleResults emits the per-player cmd 103 for a finished BR match. It cannot use the CS
// matchEnd(), which ranks by m.winnerTeam: in BR every player is its own team, so a team compare
// would hand the win to whoever holds that team id rather than to the last survivor.
func (m *Match) battleRoyaleResults() {
	for _, p := range m.players {
		rank, result := uint16(2), "LOSE"
		if p.entityID == m.brWinner {
			rank, result = 1, "WIN"
		}
		p.sendDataLog(packet.CmdMatchEnd, message.MatchEnd(rank),
			fmt.Sprintf("cmd=103 BR MatchEnd rank=%d %s ent=%#x kills=%d roster=%d",
				rank, result, p.entityID, m.kills[p.entityID], len(m.players)))
	}
	m.publishResult() // durable settlement to the bus, if enabled
}

// battleRoyaleLobbySpawn positions BR players in the configured waiting area before the drop.
// Slot 1 uses the configured centre exactly; later players are distributed around it to avoid
// starting in the same capsule. These coordinates are supplied for this project and must match
// walkable terrain in the target map.
func battleRoyaleLobbySpawn(slot byte) (message.Vec3, message.Vec3) {
	base := message.Vec3{X: -1.2, Y: 6.3, Z: 7.5}
	face := message.Vec3{X: 0, Y: 0, Z: 1}
	if slot <= 1 {
		return base, face
	}
	i := float64(slot - 2)
	ang := i * 2.3999632297 // golden angle — spreads slots evenly around the ring
	r := 4.0 + math.Mod(i, 6)*2.5
	return message.Vec3{
		X: base.X + math.Cos(ang)*r,
		Y: base.Y + 1.0,
		Z: base.Z + math.Sin(ang)*r,
	}, face
}

// battleRoyaleSpawn is the actual ground drop position.
func battleRoyaleSpawn(slot byte) (message.Vec3, message.Vec3) {
	// Always a LISTED point (wrapping when there are more players than points). The
	// previous overflow branch invented a coordinate on a ring around the zone centre,
	// which can land inside terrain or water — the pawn then spawns stuck with a fixed
	// camera. Wrapping puts two players near each other at worst, which BR tolerates.
	base := brSpawnPoints[int(slot-1)%len(brSpawnPoints)]
	ang := brRand.Float64() * 2 * math.Pi
	r := 4.0 + brRand.Float64()*10.0
	pos := message.Vec3{X: base.X + math.Cos(ang)*r, Y: base.Y + 1.5, Z: base.Z + math.Sin(ang)*r}
	face := message.Vec3{X: 0, Y: 0, Z: 1}
	return pos, face
}

func (m *Match) battleRoyaleZoneGeometry() (message.Vec3, float64) {
	return message.Vec3{X: brCenterX, Y: 0, Z: brCenterZ}, brOuterRadius
}

// startBattleRoyaleLifecycle is the BR-only match state machine bootstrap.
// The match remains admission-open during the gathering countdown despite started=true (that flag is
// needed for the client-facing Prepare state); admission closes when the plane/drop sequence starts.
// brAlivePlayerCount is the value the Sigma BR HUD calls EGRI_ALIVE_PLAYERCOUNT. It counts
// only living human roster members; each BR player is a solo team and is eliminated on death.
func (m *Match) brAlivePlayerCount() uint8 {
	var n uint8
	for _, p := range m.players {
		if m.lifeOf(p.entityID) == lifeAlive && n < 255 {
			n++
		}
	}
	return n
}

func (m *Match) startBattleRoyaleLifecycle(now time.Time) {
	m.brPhase = brWaiting
	// The CS-facing phase matters even though BR has no rounds: the GRI phase is what decides whether
	// the client leaves the pawn FROZEN. phSetupWait maps to CSPhaseWaiting ("waiting for players"),
	// which holds the camera and never hands over control — that was the overhead-map symptom. phPrepare
	// is the unfrozen-at-the-gate phase, and m.started=true keeps matchState from raising the waiting
	// overlay on top of it. BR's own gathering countdown still runs off m.deadline exactly as before.
	m.started = true
	wait := brWaitDuration
	if v := os.Getenv("MATCH_BR_WAIT"); v != "" { // seconds; lets a solo tester linger in the waiting area
		if secs, err := strconv.Atoi(v); err == nil && secs > 0 {
			wait = time.Duration(secs) * time.Second
		}
	}
	m.enter(now, phPrepare, wait)
	m.brLootSeeded = false
	log.Printf("[mm-udp] BR lifecycle started: gathering up to %d players for %v", maxBRPlayers, wait)
}

func (m *Match) startBattleRoyaleAirplane(now time.Time) {
	// Freeze admission before taking the passenger roster snapshot.
	matchManager.closeAdmission(m)
	m.started = true
	m.brPhase = brAirplane
	m.brRoster = len(m.players)
	m.brBooyahEnabled = len(m.players) >= 2
	m.brLootSeeded = false

	for _, p := range m.players {
		pos := brAirplaneRoute.boardingPosition(p.slot)
		face := brAirplaneRoute.facing()
		p.player.SpawnPos, p.player.SpawnFace = pos, face
		p.playerPos = pos
		p.brPlaneSawAltitude = false
		p.brPlaneJumped = false
		p.brPlaneInitSent = false
		p.sendBattleStart("(BR airplane boarding)")
	}
	duration := brPlaneDurationForMatch()
	// Keep the client in Prepare while the transport phase is active. Streaming
	// CS GRI Fight here makes clients that use the GRI phase as the pawn-state
	// trigger immediately enter the skydiving/falling path, even though the
	// transport window has only just started. Fight is entered by
	// beginBattleRoyaleDrop after the flight window ends.
	m.enter(now, phPrepare, duration)
	m.deadline = now.Add(duration)
	log.Printf("[mm-udp] BR airplane boarding: GRI=Prepare roster=%d route-start=(%.1f,%.1f,%.1f) route-end=(%.1f,%.1f,%.1f) hold=%v",
		len(m.players), brAirplaneRoute.Start.X, brAirplaneRoute.Start.Y, brAirplaneRoute.Start.Z,
		brAirplaneRoute.End.X, brAirplaneRoute.End.Y, brAirplaneRoute.End.Z, duration)
}

// beginBattleRoyaleDrop transitions once from the passenger-flight phase to the
// parachute phase. Players whose movement updates confirm an early jump keep their
// positions; players still aboard are released above a listed drop point. The server
// never simulates a fake descent with repeated teleports, so client gravity and steering
// remain authoritative.
func (m *Match) beginBattleRoyaleDrop(now time.Time) {
	m.brPhase = brFight
	m.brRoster = len(m.players)
	for _, p := range m.players {
		if p.brPlaneJumped {
			p.player.SpawnPos = p.playerPos // preserve position if the player reconnects after jumping
			continue
		}
		pos, face := battleRoyaleSpawn(p.slot)
		pos.Y = brPlaneAltitude - 47.0 // 300m release altitude
		p.player.SpawnPos, p.player.SpawnFace = pos, face
		p.playerPos = pos
		m.tpSeq++
		p.sendDataLog(packet.CmdForceSync, message.ForceTeleport(p.entityID, m.tpSeq, pos, face, brParachutingPhysState),
			fmt.Sprintf("BR airplane -> parachute release slot=%d xyz=(%.1f,%.1f,%.1f)", p.slot, pos.X, pos.Y, pos.Z))
	}
	if !m.brLootSeeded {
		m.broadcastBattleRoyaleLoot()
		m.brLootSeeded = true
	}
	m.startBattleRoyaleZone()
	m.enter(now, phFight, holdDur)
	log.Printf("[mm-udp] BR airplane ended: drop started players=%d; client physics controls parachute descent", len(m.players))
}

func (m *Match) startBattleRoyaleFight(now time.Time) {
	m.beginBattleRoyaleDrop(now)
}

func (m *Match) advanceBattleRoyale(now time.Time) {
	switch m.brPhase {
	case brWaiting:
		// Start early once the lobby is full — otherwise 48 players sit through the rest of the
		// gathering countdown while nobody else can possibly join (canAdmit is already false).
		if len(m.players) < maxBRPlayers && now.Before(m.deadline) {
			return
		}
		// Close the gate first, then wait for any joins reserved just before that lock to finish
		// their mailbox handshake. Otherwise the drop snapshot can omit a player already counted
		// against the 48-slot cap.
		matchManager.closeAdmission(m)
		if m.pendingAdmissions.Load() > 0 {
			return
		}
		// BR never falls back to the CS bot. One player is allowed for private testing,
		// but the participant is still a BR player and all BR rules remain active.
		m.startBattleRoyaleAirplane(now)
	case brAirplane:
		// cmd=110 forces a client reconnect. Send ONBOARD once on the replacement
		// session, not after a fixed delay on the socket that is about to be closed.
		// Repeated ForceTeleport packets used to stomp the client's jump/plane motion.
		for _, p := range m.players {
			if p.brPlaneInitSent || !p.resumed || p.brPlaneJumped {
				continue
			}
			pos := p.playerPos
			if pos == (message.Vec3{}) {
				pos = p.player.SpawnPos
			}
			m.tpSeq++
			p.sendDataLog(packet.CmdForceSync, message.ForceTeleport(p.entityID, m.tpSeq, pos,
				brAirplaneRoute.facing(), brBoardingPhysState),
				fmt.Sprintf("BR airplane ONBOARD init slot=%d xyz=(%.1f,%.1f,%.1f)", p.slot, pos.X, pos.Y, pos.Z))
			p.brPlaneInitSent = true
		}
		if now.Before(m.deadline) {
			return
		}
		m.beginBattleRoyaleDrop(now)
		return
	case brFight:
		// The client owns falling, parachute steering and terrain collision. Forced
		// Y-=2m/tick was 20m/s, ignored jump movement and tunneled through terrain.
		m.stepBattleRoyaleZone(now)
		m.checkBattleRoyaleEnd()
	case brMatchEnd:
		if !m.brResultsSent {
			if m.deadline.IsZero() || now.Before(m.deadline) {
				return
			}
			m.battleRoyaleResults()
			m.markEnded()
			m.brResultsSent = true
			m.enter(now, phMatchEnd, matchStatsHold)
			m.deadline = now.Add(matchStatsHold)
			return
		}
		if now.Before(m.deadline) {
			return
		}
		if !m.tearingDown {
			m.tearingDown = true
			close(m.done)
		}
	}
}

func (m *Match) startBattleRoyaleZone() {
	center, outer := m.battleRoyaleZoneGeometry()
	m.zoneCenter = center
	m.zoneOuterR = outer
	m.zoneInnerR = outer
	m.zoneStage = 1
	m.zoneWaitEnd = time.Now().Add(brZoneStageWait)
	m.zoneShrink = false
	m.zoneShrinkStart = time.Time{}
	m.zoneLastDmg = time.Now()
	m.zoneOn = true
	m.broadcastBattleRoyaleZone()
}

func (m *Match) broadcastBattleRoyaleZone() {
	for _, p := range m.players {
		m.broadcastBattleRoyaleZoneTo(p)
	}
}

func (m *Match) broadcastBattleRoyaleZoneTo(p *session) {
	if p == nil || p.out == nil {
		return
	}
	nowMs := uint32(time.Since(m.matchStart).Milliseconds())
	if m.zoneShrink {
		endMs := nowMs + uint32(brShrinkDuration.Milliseconds())
		body := message.SafeZoneChange(byte(m.zoneStage), m.zoneCenter, m.zoneOuterR, m.zoneCenter, m.zoneInnerR, message.ZoneShrinking, nowMs, endMs)
		p.sendData(packet.CmdSafeZoneChange, body)
		return
	}
	endMs := nowMs + uint32(time.Until(m.zoneWaitEnd).Milliseconds())
	if int32(endMs-nowMs) < 0 {
		endMs = nowMs
	}
	body := message.SafeZoneChange(byte(m.zoneStage), m.zoneCenter, m.zoneOuterR, m.zoneCenter, m.zoneOuterR, message.ZoneWaiting, nowMs, endMs)
	p.sendData(packet.CmdSafeZoneChange, body)
}

func (m *Match) stepBattleRoyaleZone(now time.Time) {
	if !m.zoneOn || m.brPhase != brFight {
		return
	}

	// Four BR stages: 1=1350m, 2=900m, 3=550m, 4=250m, then the final
	// radius is held. The 3-minute timer is the time spent at each stage.
	stageRadii := [...]float64{1350, 900, 550, 250}

	if !m.zoneShrink && !now.Before(m.zoneWaitEnd) && m.zoneStage < 4 {
		nextRadius := stageRadii[m.zoneStage] // zoneStage is 1-based here
		nowMs := uint32(time.Since(m.matchStart).Milliseconds())
		endMs := nowMs + uint32(brShrinkDuration.Milliseconds())
		body := message.SafeZoneChange(byte(m.zoneStage+1), m.zoneCenter, m.zoneOuterR, m.zoneCenter, nextRadius, message.ZoneShrinking, nowMs, endMs)
		m.broadcastData(packet.CmdSafeZoneChange, body, fmt.Sprintf("BR SafeZone stage %d->%d r=%.0f->%.0f", m.zoneStage, m.zoneStage+1, m.zoneOuterR, nextRadius))
		m.zoneShrink = true
		m.zoneShrinkStart = now
		m.zoneInnerR = nextRadius
	}

	if m.zoneShrink {
		elapsed := now.Sub(m.zoneShrinkStart)
		t := elapsed.Seconds() / brShrinkDuration.Seconds()
		if t >= 1 {
			if m.zoneStage < 4 {
				m.zoneStage++
			}
			m.zoneOuterR = m.zoneInnerR
			m.zoneShrink = false
			m.zoneShrinkStart = time.Time{}
			m.zoneWaitEnd = now.Add(brZoneStageWait)
			m.broadcastBattleRoyaleZone()
		} else {
			radius := m.zoneOuterR + (m.zoneInnerR-m.zoneOuterR)*t
			m.zoneCurrentR = radius
		}
	} else {
		m.zoneCurrentR = m.zoneOuterR
	}

	if now.Sub(m.zoneLastDmg) < brDamageEvery {
		return
	}
	m.zoneLastDmg = now
	radius := m.damageRadius(now)
	for _, p := range m.players {
		if m.lifeOf(p.entityID) != lifeAlive {
			continue
		}
		if dist2D(p.playerPos, m.zoneCenter) > radius {
			m.applyDamage(p.entityID, 0, brDamage, 0)
		}
	}
}

// damageRadius is the radius the out-of-zone check uses this tick. While the circle is closing it
// is evaluated zoneClientLag in the PAST, exactly like the Clash Squad zone does: the client lerps
// its own circle off a local sim clock that trails ours by the network latency plus sim jitter, so
// its VISIBLE circle is always a little larger than a same-instant lerp. Without this the BR zone
// damages players who are still standing inside the circle they can see — the single most common
// "the zone is killing me for no reason" report. Never smaller than the final radius.
func (m *Match) damageRadius(now time.Time) float64 {
	if !m.zoneShrink {
		if m.zoneOuterR > 0 {
			return m.zoneOuterR
		}
		return brOuterRadius
	}
	elapsed := now.Sub(m.zoneShrinkStart) - zoneClientLag
	t := elapsed.Seconds() / brShrinkDuration.Seconds()
	if t <= 0 {
		return m.zoneOuterR
	}
	if t >= 1 {
		return m.zoneInnerR
	}
	return m.zoneOuterR + (m.zoneInnerR-m.zoneOuterR)*t
}

func (m *Match) checkBattleRoyaleEnd() {
	if !m.battleRoyale || m.brPhase != brFight || m.brWinner != 0 || !m.brBooyahEnabled {
		return
	}
	// A one-player BR is a valid private/test session. Do not immediately declare
	// that player the winner and return them to the lobby; this was the main cause
	// of the apparent "automatic elimination" when testing BR alone.
	//
	// The check is against the roster AT THE DROP, not the CURRENT roster: with len(m.players)
	// a real match whose last two players quit would drop to 1 and hang forever instead of
	// crowning the survivor. brRoster is fixed once the match starts, so only a genuine solo
	// test session (dropped alone) stays open-ended.
	if m.brRoster < 2 {
		return
	}
	alive := 0
	var winner uint32
	for _, p := range m.players {
		if m.lifeOf(p.entityID) == lifeAlive {
			alive++
			winner = p.entityID
		}
	}
	if alive == 1 {
		m.brWinner = winner
		m.winnerTeam = 1
		m.stopZone()
		m.brPhase = brMatchEnd
		m.enter(time.Now(), phMatchEndPause, matchEndPause)
		log.Printf("[mm-udp] BR winner ent=%#x roster=%d", winner, len(m.players))
	} else if alive == 0 {
		m.brWinner = ^uint32(0)
		m.winnerTeam = 0
		m.stopZone()
		m.brPhase = brMatchEnd
		m.enter(time.Now(), phMatchEndPause, matchEndPause)
	}
}

// BR uses the same ground-loot wire protocol as the existing world-loot system,
// but the table is owned only by this BR match and is never reset by CS rounds.
func minInt(a, b int) int {
	if a < b {
		return a
	}
	return b
}
