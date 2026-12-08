package main

import (
	"log"
	"sync"
)

// maxPlayers caps a CS match's roster at the user's 8-player limit; the minimum of 2 comes for
// free because a lone human always has the enemy bot for company. The MatchManager enforces the
// cap when routing a joining player (Step 4b wires the routing; until Step 5 there is only ever
// one human per match, so the cap is not yet exercised).
const maxPlayers = 8

// MatchManager owns every live Match in the process and routes a joining player to one: an
// existing match with a free slot, else a fresh match. Step 4b introduces it as the central
// registry (the match list was implicit in main.go's sessions map before); Step 5 uses join()
// to drop a second player into an existing match; Step 7 reaps finished matches from it.
//
// mu guards the match list, reserved-slot counts, and the admission-open transition. join() uses it
// while routing/reserving, and the match loop takes it briefly when closing admission at the drop/lock
// edge. Gameplay state remains single-owner; only this tiny routing gate is shared.
type accountRoute struct {
	match   *Match
	session *session
}

type MatchManager struct {
	mu       sync.Mutex
	matches  []MatchHandle
	accounts map[uint64]accountRoute // guarded by mu; avoids reading the match-loop-owned players slice
	factory  MatchFactory
}

// matchManager is the process-wide registry. It mints matches through the factory (localFactory ships
// in-process today) and only ever handles them as MatchHandle — the process seam (Step 8, matchhandle.go).
var matchManager = &MatchManager{factory: localFactory{}, accounts: make(map[uint64]accountRoute)}

// join routes a joining human to a match — an existing one with a free slot, else a fresh one — and
// admits them. m.reserved (manager-owned under mu) is the race-safe roster-size view; run() owns
// m.players. The first player of a fresh match runs admitFirst inline (which starts run()); a later
// player's admit is enqueued onto the already-running match loop, and its inbound handlers are routed
// to that mailbox from now on (syncStarted).
func (mgr *MatchManager) join(s *session) {
	mgr.mu.Lock()
	// A client that re-dials (cmd 110 makes pre-1.70 clients open a new socket) posts its
	// join again with the SAME signed account. Resume it only when the signed queue mode
	// still matches the existing match. If the player has returned to the lobby and queued
	// a different mode (e.g. died in Clash Squad, then selected Ranked BR), treating that
	// join as a reconnect reuses the old CS world and its waiting arena for BR.
	if m, old := mgr.findByAccount(s.player.AccountID); m != nil && old != s {
		if m.mode.sameAs(s.mode) {
			mgr.mu.Unlock()
			s.match = m
			s.syncStarted = true
			s.enqueue(func() { m.resume(old, s) })
			return
		}

		// This is a mode switch, not a reconnect. Remove only the stale account route that
		// still points to this old session, and retire that session on its owning match loop.
		// removePlayer's route cleanup checks match+session identity, so it cannot erase the
		// new route that will be registered for the new mode below.
		if route, ok := mgr.accounts[s.player.AccountID]; ok && route.match == m && route.session == old {
			delete(mgr.accounts, s.player.AccountID)
		}
		old.stopped.Store(true)
		if old.out != nil {
			old.out.disable()
		}
		if !old.enqueue(func() { m.removePlayer(old) }) {
			log.Printf("[mm-udp] mode switch: could not enqueue old-session cleanup acc=%d old_map=%d old_mode=%d new_map=%d new_mode=%d",
				s.player.AccountID, m.mode.mapID, m.mode.game, s.mode.mapID, s.mode.game)
		} else {
			log.Printf("[mm-udp] mode switch: retiring old match session acc=%d old_map=%d old_mode=%d new_map=%d new_mode=%d",
				s.player.AccountID, m.mode.mapID, m.mode.game, s.mode.mapID, s.mode.game)
		}
	}
	var h MatchHandle
	for _, cand := range mgr.matches {
		if cand.canAdmit(s) { // compatible map/mode and match-ID policy, open gate, free slot
			h = cand
			break
		}
	}
	fresh := h == nil
	if fresh {
		h = mgr.factory.create(s) // no room anywhere -> mint a new match (localFactory: in-process)
		mgr.matches = append(mgr.matches, h)
	}
	h.reserve()
	if m, ok := h.(*Match); ok {
		log.Printf("[mm-udp] match route: acc=%d token_mid=%d match_mid=%d map=%d mode=%d fresh=%v reserved=%d/%d",
			s.player.AccountID, s.player.MatchID, m.matchID, s.mode.mapID, s.mode.game, fresh, m.reserved, m.rosterCap())
		if !fresh && m.battleRoyale && m.matchID != s.player.MatchID {
			log.Printf("[mm-udp] BR public queue pooled different mids: acc=%d token_mid=%d lobby_mid=%d",
				s.player.AccountID, s.player.MatchID, m.matchID)
		}
	}
	mgr.mu.Unlock()

	h.admit(s, fresh) // wire the player in (fresh starts run(); a later player enqueues onto its loop)
}

// closeAdmission serializes a phase transition with join()'s canAdmit+reserve critical section.
// This prevents a late BR player from being reserved after the waiting countdown has already ended.
func (mgr *MatchManager) closeAdmission(m *Match) {
	mgr.mu.Lock()
	m.admissionOpen.Store(false)
	mgr.mu.Unlock()
}

// releaseReservation removes an active human from the routing capacity count. The entity slot itself
// stays monotonic via nextSlot; only the count used for matchmaking capacity is released.
func (mgr *MatchManager) releaseReservation(m *Match) {
	mgr.mu.Lock()
	if m.reserved > 0 {
		m.reserved--
	}
	mgr.mu.Unlock()
}

// register adds an already-built in-process match to the registry (the reconnect resume in
// handleHello mints its own solo *Match outside join()). It bypasses the factory because a mid-match
// resume is inherently in-process — the client is already connected to THIS process.
func (mgr *MatchManager) register(m *Match) {
	mgr.mu.Lock()
	mgr.matches = append(mgr.matches, m)
	m.reserved++
	mgr.mu.Unlock()
}

// reap removes a finished match from the registry — called from its run() goroutine on exit. It's a
// brief, once-per-match lock, so it doesn't contend with the hot single-owner path inside a match.
func (mgr *MatchManager) reap(m MatchHandle) {
	mgr.mu.Lock()
	defer mgr.mu.Unlock()
	kept := mgr.matches[:0]
	for _, cand := range mgr.matches {
		if cand != m {
			kept = append(kept, cand)
		}
	}
	mgr.matches = kept
	if concrete, ok := m.(*Match); ok {
		mgr.untrackMatchLocked(concrete)
	}
}

// trackSession publishes an account -> roster route without inspecting the match's mutable players
// slice. All route-table access is serialized by mu; the match loop remains the sole roster owner.
func (mgr *MatchManager) trackSession(m *Match, s *session) {
	if s == nil || s.player.AccountID == 0 {
		return
	}
	mgr.mu.Lock()
	if mgr.accounts == nil {
		mgr.accounts = make(map[uint64]accountRoute)
	}
	mgr.accounts[s.player.AccountID] = accountRoute{match: m, session: s}
	mgr.mu.Unlock()
}

func (mgr *MatchManager) untrackSession(m *Match, s *session) {
	if s == nil || s.player.AccountID == 0 {
		return
	}
	mgr.mu.Lock()
	if route, ok := mgr.accounts[s.player.AccountID]; ok && route.match == m && route.session == s {
		delete(mgr.accounts, s.player.AccountID)
	}
	mgr.mu.Unlock()
}

func (mgr *MatchManager) replaceSession(m *Match, old, next *session) {
	if next == nil || next.player.AccountID == 0 {
		return
	}
	mgr.mu.Lock()
	if mgr.accounts == nil {
		mgr.accounts = make(map[uint64]accountRoute)
	}
	if route, ok := mgr.accounts[next.player.AccountID]; ok && route.match == m && old != nil && route.session != old {
		// A newer reconnect already published a route; do not overwrite it with a stale resume.
		mgr.mu.Unlock()
		return
	}
	mgr.accounts[next.player.AccountID] = accountRoute{match: m, session: next}
	mgr.mu.Unlock()
}

// markEnded updates the manager-visible ending flag under the same lock used by findByAccount,
// then removes all account routes for this match. It is called from the match's own loop.
func (mgr *MatchManager) markEnded(m *Match) {
	mgr.mu.Lock()
	// Close admission under the same lock used by join() before marking/reaping the match.
	// This prevents a join from reserving a new slot in the interval before reap() runs.
	m.admissionOpen.Store(false)
	m.ended = true
	mgr.untrackMatchLocked(m)
	mgr.mu.Unlock()
}

func (mgr *MatchManager) untrackMatch(m *Match) {
	mgr.mu.Lock()
	mgr.untrackMatchLocked(m)
	mgr.mu.Unlock()
}

func (mgr *MatchManager) untrackMatchLocked(m *Match) {
	for accountID, route := range mgr.accounts {
		if route.match == m {
			delete(mgr.accounts, accountID)
		}
	}
}

// count returns the number of live matches (diagnostics / future reaping).
func (mgr *MatchManager) count() int {
	mgr.mu.Lock()
	defer mgr.mu.Unlock()
	return len(mgr.matches)
}
