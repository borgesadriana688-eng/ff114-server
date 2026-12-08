package message

import (
	"encoding/binary"
	"testing"
)

func TestBRGRIAlivePlayerCountWire(t *testing.T) {
	b := BRGRIAlivePlayerCount(23)
	if len(b) != 5 {
		t.Fatalf("BR alive-count GRI length = %d, want 5", len(b))
	}
	if got := binary.LittleEndian.Uint16(b[:2]); got != 3 {
		t.Fatalf("GRI block length = %d, want 3", got)
	}
	if b[2] != RepU8 || b[3] != BRFieldAlivePlayerCount || b[4] != 23 {
		t.Fatalf("BR alive-count GRI = %v, want [3 0 1 0 23]", b)
	}
}
