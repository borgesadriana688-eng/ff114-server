package main

import "log"

// Process seam (MULTIPLAYER_PLAN.md Step 8). The MatchManager routes and reaps matches through the
// MatchHandle interface and mints them through a MatchFactory, so it never names the concrete match
// type. The only implementation today is the in-process *Match (methods below), built by localFactory.
// A future procMatch could run a match in its own OS process on its own UDP port behind the SAME
// interface, and the manager's join/reap logic would not change — that is the point of the seam.
//
// SCOPE: this abstracts the manager's ADMISSION + LIFECYCLE surface only. The gameplay hot path (a
// session's inbound packets -> its *Match mailbox via s.match, which is typed *Match) is still
// concrete, so actually placing a match out-of-process would additionally need a transport that
// forwards those packets to the match's process. That is deliberately left as future work; Step 8
// only fixes the manager boundary so the rest can follow without touching routing.

// MatchHandle is the manager's view of a match: can it take another player, claim a slot, and wire a
// player in. Reaping compares handles by identity, so it needs no method here.
type MatchHandle interface {
	canAdmit(s *session) bool     // not ended, below the roster cap, and running the joiner's map/game mode
	reserve()                     // claim a roster slot (called under the manager lock)
	admit(s *session, fresh bool) // wire the player in; fresh == its first player (starts run())
}

// MatchFactory mints a fresh handle for a match's first player. Swapping the factory (local -> proc)
// is the single change needed to place new matches out-of-process; nothing in the manager moves.
type MatchFactory interface {
	create(first *session) MatchHandle
}

// localFactory makes in-process matches — the *Match implements MatchHandle directly.
type localFactory struct{}

func (localFactory) create(first *session) MatchHandle { return newMatch(first) }

// --- in-process MatchHandle: the *Match itself is the handle -----------------

// canAdmit gates the manager's join routing: a match takes a new player only while admissionOpen is true,
// below the roster cap, and on the same map + game mode. Ordinary modes require the same signed match ID;
// public BR queue entrants can use different per-player token mids because this process is their shared
// public lobby. Explicit custom-room team claims remain isolated.
//
// The cap is mode-dependent: a Clash Squad match holds maxPlayers (8), a Battle Royale match holds
// maxBRPlayers (48). Before this, BR matches were silently capped at 8 because the CS constant was
// used for every mode.
func (m *Match) canAdmit(s *session) bool {
	if !m.mode.sameAs(s.mode) {
		return false
	}
	// Explicit custom-room team claims must NEVER enter a public queue, even if a token
	// happens to reuse the same MID. PreferTeam is decoded from the signed prepare_token.
	if m.brPublicQueue && s.player.PreferTeam != 0 {
		return false
	}
	if m.matchID != s.player.MatchID {
		// Public BR queues are pooled matchmaking, not private rooms: friends may have different
		// individual token mids, but still need the same open match on this server.
		if !m.brPublicQueue || !brAllowDifferentMatchIDs() {
			return false
		}
	}
	// started means the CS-facing phase stream has begun. BR sets it during its waiting-island
	// countdown, so it cannot serve as the admission gate. ended and admissionOpen are changed under
	// MatchManager.mu; the gate is separate from started so the lobby can accept players while gathering.
	return !m.ended && m.admissionOpen.Load() && m.reserved < m.rosterCap()
}

// rosterCap is this match's maximum roster size for its mode.
func (m *Match) rosterCap() int {
	if m.battleRoyale {
		return maxBRPlayers
	}
	return maxPlayers
}

func (m *Match) reserve() {
	m.reserved++
	m.pendingAdmissions.Add(1)
}

// admit wires a joining player into this in-process match. The first player runs admitFirst inline
// (which starts run()); a later player's admit is enqueued onto the already-running loop and its
// inbound handlers route to that mailbox from now on (syncStarted).
func (m *Match) normalizeBRMatchID(s *session) {
	if m.brPublicQueue && s.player.PreferTeam == 0 && m.matchID != 0 && s.player.MatchID != m.matchID {
		log.Printf("[mm-udp] BR public queue match id normalized: acc=%d token_mid=%d -> match_mid=%d",
			s.player.AccountID, s.player.MatchID, m.matchID)
		s.player.MatchID = m.matchID
	}
}

func (m *Match) admit(s *session, fresh bool) {
	m.normalizeBRMatchID(s)
	s.match = m
	if fresh {
		defer m.pendingAdmissions.Add(-1)
		m.admitFirst(s)
		return
	}
	s.syncStarted = true
	if !s.enqueue(func() {
		defer m.pendingAdmissions.Add(-1)
		m.admitLater(s)
	}) {
		// A full match mailbox must not permanently consume capacity or block BR's drop transition.
		m.pendingAdmissions.Add(-1)
		matchManager.releaseReservation(m)
		s.syncStarted = false
	}
}
