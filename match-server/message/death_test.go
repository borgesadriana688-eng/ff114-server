package message

import (
	"encoding/binary"
	"testing"
)

// The Sigma 1.0.113 OGCHKCGKGKN dump includes HPIEGIAICML (int32) after
// LCGMJMHJLNA. Keep the cmd 107 payload complete so the client does not read
// beyond the serialized message when a player or bot dies.
func TestPlayerDeadIncludesTrailingInt32(t *testing.T) {
	b := PlayerDead(0x01000001, 0x02000002, 1, 0, 0, 2, Vec3{X: 1, Y: 2, Z: 3}, false, true)
	if got, want := len(b), 61; got != want {
		t.Fatalf("PlayerDead payload length = %d, want %d", got, want)
	}
	if got := binary.LittleEndian.Uint32(b[len(b)-4:]); got != 0 {
		t.Fatalf("trailing HPIEGIAICML = %d, want default 0", got)
	}
}
