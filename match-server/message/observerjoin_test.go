package message

import "testing"

func TestObserverJoinWireLength(t *testing.T) {
	body := ObserverJoin(10000023, 16777217)
	if len(body) != 24 {
		t.Fatalf("ObserverJoin payload = %d bytes, want 24", len(body))
	}
}
