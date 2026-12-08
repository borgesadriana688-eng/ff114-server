package main

import "testing"

func TestAccountRouteTracksReplacedSession(t *testing.T) {
	mgr := &MatchManager{accounts: make(map[uint64]accountRoute)}
	m := &Match{matchID: 100}
	old := &session{player: joinPlayer{AccountID: 77}}
	next := &session{player: joinPlayer{AccountID: 77}}

	mgr.trackSession(m, old)
	mgr.mu.Lock()
	gotMatch, gotSession := mgr.findByAccount(77)
	mgr.mu.Unlock()
	if gotMatch != m || gotSession != old {
		t.Fatal("account route did not return the published match/session")
	}

	mgr.replaceSession(m, old, next)
	mgr.mu.Lock()
	gotMatch, gotSession = mgr.findByAccount(77)
	mgr.mu.Unlock()
	if gotMatch != m || gotSession != next {
		t.Fatal("account route did not follow the resumed session")
	}

	mgr.untrackSession(m, old)
	mgr.mu.Lock()
	gotMatch, gotSession = mgr.findByAccount(77)
	mgr.mu.Unlock()
	if gotMatch != m || gotSession != next {
		t.Fatal("stale-session cleanup removed the newer session route")
	}
}

func TestMarkEndedRemovesAccountRoutes(t *testing.T) {
	mgr := &MatchManager{accounts: make(map[uint64]accountRoute)}
	m := &Match{}
	s := &session{player: joinPlayer{AccountID: 42}}
	mgr.trackSession(m, s)
	mgr.markEnded(m)

	mgr.mu.Lock()
	gotMatch, gotSession := mgr.findByAccount(42)
	mgr.mu.Unlock()
	if gotMatch != nil || gotSession != nil {
		t.Fatal("ended match remained in the account route table")
	}
	if !m.ended {
		t.Fatal("markEnded did not set the ending flag")
	}
	if m.admissionOpen.Load() {
		t.Fatal("markEnded did not close admission")
	}
}
