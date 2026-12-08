package message

import (
	"encoding/binary"
	"testing"
)

func TestNotifyReviveWireLayout(t *testing.T) {
	const id = uint32(0x01000001)
	b := NotifyRevive(id, Vec3{X: 1, Y: 2, Z: 3}, 64)
	if len(b) != 25 {
		t.Fatalf("NotifyRevive payload length = %d, want 25", len(b))
	}
	if got := binary.LittleEndian.Uint32(b[0:4]); got != id {
		t.Fatalf("reviver id = %#x, want %#x", got, id)
	}
	if got := binary.LittleEndian.Uint32(b[4:8]); got != id {
		t.Fatalf("revived id = %#x, want %#x", got, id)
	}
	for i, want := range []int32{1000, 2000, 3000} {
		start := 8 + i*4
		if got := int32(binary.LittleEndian.Uint32(b[start : start+4])); got != want {
			t.Fatalf("coordinate %d = %d, want %d", i, got, want)
		}
	}
	if b[20] != 64 {
		t.Fatalf("yaw = %d, want 64", b[20])
	}
	if got := binary.LittleEndian.Uint32(b[21:25]); got != 0 {
		t.Fatalf("motion parameter = %d, want 0", got)
	}
}
