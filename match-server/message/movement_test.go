package message

import (
	"bytes"
	"encoding/binary"
	"testing"
)

func TestMoveBatchWireLayout(t *testing.T) {
	body := make([]byte, 38)
	for i := range body {
		body[i] = byte(i + 10)
	}
	const matchTime int32 = 0x04030201
	const tickSeq uint32 = 0x08070605
	got := MoveBatch(matchTime, tickSeq, []MoveEntry{{Slot: 0x2A, Body: body}})

	if len(got) != 50 { // i32 time + u16 count + (u8 slot + 38B) + bool + u32 seq
		t.Fatalf("MoveBatch length = %d, want 50", len(got))
	}
	if v := int32(binary.LittleEndian.Uint32(got[0:4])); v != matchTime {
		t.Fatalf("matchTime = %#x, want %#x", v, matchTime)
	}
	if n := binary.LittleEndian.Uint16(got[4:6]); n != 1 {
		t.Fatalf("entry count = %d, want 1", n)
	}
	if got[6] != 0x2A {
		t.Fatalf("entry slot = %#x, want 0x2a", got[6])
	}
	if !bytes.Equal(got[7:45], body) {
		t.Fatal("entry body was altered or serialized at the wrong offset")
	}
	if got[45] != 1 {
		t.Fatalf("skipOwn = %d, want true (1) after the entry list", got[45])
	}
	if v := binary.LittleEndian.Uint32(got[46:50]); v != tickSeq {
		t.Fatalf("tickSeq = %#x, want %#x", v, tickSeq)
	}
}

func TestMoveBatchSkipsMalformedEntryBodies(t *testing.T) {
	goodBody := make([]byte, 38)
	got := MoveBatch(12, 34, []MoveEntry{
		{Slot: 1, Body: []byte{1, 2, 3}},
		{Slot: 2, Body: goodBody},
	})
	if n := binary.LittleEndian.Uint16(got[4:6]); n != 1 {
		t.Fatalf("entry count = %d, want 1 after filtering malformed body", n)
	}
	if len(got) != 50 {
		t.Fatalf("MoveBatch length = %d, want 50 after filtering malformed entry", len(got))
	}
	if got[6] != 2 {
		t.Fatalf("surviving slot = %d, want 2", got[6])
	}
}

func TestMoveBatchCarriesMultiplePlayersInOneAggregate(t *testing.T) {
	bodyA := make([]byte, 38)
	bodyB := make([]byte, 38)
	for i := range bodyA {
		bodyA[i] = byte(i + 1)
		bodyB[i] = byte(200 - i)
	}
	got := MoveBatch(1234, 0x70000001, []MoveEntry{
		{Slot: 1, Body: bodyA},
		{Slot: 3, Body: bodyB},
	})
	if len(got) != 89 { // 4 + 2 + 2*(1+38) + 1 + 4
		t.Fatalf("aggregate length = %d, want 89", len(got))
	}
	if count := binary.LittleEndian.Uint16(got[4:6]); count != 2 {
		t.Fatalf("entry count = %d, want 2", count)
	}
	if got[6] != 1 || !bytes.Equal(got[7:45], bodyA) {
		t.Fatal("first aggregate entry has wrong slot/body")
	}
	if got[45] != 3 || !bytes.Equal(got[46:84], bodyB) {
		t.Fatal("second aggregate entry has wrong slot/body")
	}
	if got[84] != 1 {
		t.Fatalf("skipOwn = %d, want true after the complete list", got[84])
	}
	if seq := binary.LittleEndian.Uint32(got[85:89]); seq != 0x70000001 {
		t.Fatalf("batch seq = %#x, want %#x", seq, uint32(0x70000001))
	}
}

func TestMoveBatchV2WireLayout(t *testing.T) {
	entry := MoveEntryV2{
		Slot: 4, Pos: make([]byte, 12), Velocity: make([]byte, 6),
		BodyYaw: 11, AimYaw: 22, AimPitch: 33, MoveState: 44, Flag: 55,
		Platform: 0x0607,
	}
	for i := range entry.Pos {
		entry.Pos[i] = byte(i + 1)
	}
	for i := range entry.Velocity {
		entry.Velocity[i] = byte(i + 21)
	}
	const matchTime int32 = 0x01020304
	const seq uint32 = 0x0A0B0C0D
	got := MoveBatchV2(matchTime, seq, []MoveEntryV2{entry})
	if len(got) != 36 { // 4 + 2 + (1 + 12 + 6 + 5 + 2) + 4
		t.Fatalf("MoveBatchV2 length = %d, want 36", len(got))
	}
	if int32(binary.LittleEndian.Uint32(got[0:4])) != matchTime {
		t.Fatal("wrong V2 matchTime")
	}
	if binary.LittleEndian.Uint16(got[4:6]) != 1 {
		t.Fatal("wrong V2 entry count")
	}
	if got[6] != entry.Slot || !bytes.Equal(got[7:19], entry.Pos) || !bytes.Equal(got[19:25], entry.Velocity) {
		t.Fatal("V2 slot/position/velocity not serialized at expected offsets")
	}
	if !bytes.Equal(got[25:30], []byte{11, 22, 33, 44, 55}) {
		t.Fatal("V2 metadata bytes not serialized in declared field order")
	}
	if binary.LittleEndian.Uint16(got[30:32]) != entry.Platform {
		t.Fatal("V2 platform id not serialized as u16")
	}
	if binary.LittleEndian.Uint32(got[32:36]) != seq {
		t.Fatal("wrong V2 sequence")
	}
}

func TestMoveEntryV2FromBody(t *testing.T) {
	body := make([]byte, 38)
	copy(body[:12], []byte{1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12})
	binary.LittleEndian.PutUint16(body[12:14], uint16(1)) // moveDir X
	binary.LittleEndian.PutUint16(body[16:18], uint16(0)) // moveDir Z
	copy(body[22:28], []byte{31, 32, 33, 34, 35, 36})
	body[28], body[29] = 7, 8
	binary.LittleEndian.PutUint16(body[36:38], 0x1234)

	entry, ok := MoveEntryV2FromBody(9, body)
	if !ok {
		t.Fatal("valid full movement body was rejected")
	}
	if entry.Slot != 9 || !bytes.Equal(entry.Pos, body[:12]) || !bytes.Equal(entry.Velocity, body[22:28]) {
		t.Fatal("V2 adapter changed the position/speed bytes")
	}
	if entry.BodyYaw != 64 {
		t.Fatalf("body yaw = %d, want 64 for move direction (1,0)", entry.BodyYaw)
	}
	if entry.MoveState != 7 || entry.Flag != 8 || entry.Platform != 0x1234 {
		t.Fatalf("V2 state/flag/platform mismatch: %d/%d/%#x", entry.MoveState, entry.Flag, entry.Platform)
	}
}
