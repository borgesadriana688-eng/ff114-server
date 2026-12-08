package main

import (
	"testing"

	"libmadoka/match-server/message"
)

func TestDropToGroundSkipsUnverifiedFragGrenadePrefabByDefault(t *testing.T) {
	t.Setenv("MATCH_ENABLE_GROUND_GRENADE_PICKUP", "")
	m := &Match{containers: map[uint16]*container{}}
	s := &session{match: m}
	out := s.dropToGround(lootItem{unique: 123, data: 601, count: 1}, message.Vec3{X: 4, Y: 1, Z: 8}, nil)
	if len(out) != 0 {
		t.Fatalf("unsupported ground grenade generated %d packets, want none", len(out))
	}
	if len(m.containers) != 0 {
		t.Fatalf("unsupported ground grenade created %d containers, want none", len(m.containers))
	}
}

func TestDropToGroundAllowsFragGrenadeWhenExplicitlyEnabled(t *testing.T) {
	t.Setenv("MATCH_ENABLE_GROUND_GRENADE_PICKUP", "1")
	m := &Match{containers: map[uint16]*container{}, nextContainerID: runtimeContainerBase}
	s := &session{match: m}
	out := s.dropToGround(lootItem{unique: 123, data: 601, count: 1}, message.Vec3{X: 4, Y: 1, Z: 8}, nil)
	if len(out) != 1 || out[0].cmd != 114 {
		t.Fatalf("explicitly enabled grenade drop generated packets=%v, want one AddPickup", out)
	}
	if len(m.containers) != 1 {
		t.Fatalf("enabled grenade drop created %d containers, want one", len(m.containers))
	}
}
