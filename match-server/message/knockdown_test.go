package message

import (
	"encoding/binary"
	"testing"
)

func TestKnockDownIncludesSigmaTrailingField(t *testing.T) {
	got := KnockDown(0x01000002, 0x02000003, 24, 7, 1, true)
	if len(got) != 30 {
		t.Fatalf("KnockDown length = %d, want 30", len(got))
	}
	if binary.LittleEndian.Uint32(got[0:4]) != 0x01000002 {
		t.Fatal("wrong knocked player id")
	}
	if binary.LittleEndian.Uint32(got[4:8]) != 0x02000003 {
		t.Fatal("wrong knocker id")
	}
	if got[25] != 1 {
		t.Fatalf("headshot flag = %d, want 1", got[25])
	}
	if tail := int32(binary.LittleEndian.Uint32(got[26:30])); tail != 0 {
		t.Fatalf("trailing field = %d, want 0", tail)
	}
}
