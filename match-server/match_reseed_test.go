package main

import "testing"

func TestReplayReseedDisabledByDefault(t *testing.T) {
	t.Setenv("MATCH_ENABLE_REPLAY_RESEED", "")
	m := &Match{}
	m.reseedJoinBurst()
	if m.reseedCount != 0 {
		t.Fatalf("reseedCount=%d; ordinary live-match reseed must be disabled by default", m.reseedCount)
	}
}
