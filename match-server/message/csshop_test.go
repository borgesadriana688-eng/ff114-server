package message

import (
	"encoding/binary"
	"testing"
)

// Sigma 1.0.113 declares seven fields in BENHAIGLOGI. In particular, the
// trailing string and bool must be present before the next item / outer title.
func TestCSShopSerializesAllBENHAIGLOGIFields(t *testing.T) {
	b := CSShop([]ShopItem{{ItemID: 0x11223344, Price: 0x55667788, Filter: 1, Limitation: 2, Bonus: true}}, "title", false)
	if len(b) != 2+16+4+5+1 {
		t.Fatalf("CSShop payload length = %d, want %d", len(b), 2+16+4+5+1)
	}
	if got := binary.LittleEndian.Uint16(b[:2]); got != 1 {
		t.Fatalf("item count = %d, want 1", got)
	}
	if got := binary.LittleEndian.Uint32(b[2:6]); got != 0x11223344 {
		t.Fatalf("item id = %#x, want %#x", got, uint32(0x11223344))
	}
	// Empty ExtraText length follows the five original fields at offset 13.
	if got := binary.LittleEndian.Uint32(b[13:17]); got != 0 {
		t.Fatalf("ExtraText length = %d, want 0", got)
	}
	if b[17] != 0 {
		t.Fatalf("ExtraFlag = %d, want false", b[17])
	}
	if got := binary.LittleEndian.Uint32(b[18:22]); got != 5 || string(b[22:27]) != "title" {
		t.Fatalf("outer title field malformed: len=%d text=%q", got, b[22:27])
	}
	if b[27] != 0 {
		t.Fatalf("outer flag = %d, want false", b[27])
	}
}
