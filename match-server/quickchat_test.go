package main

import "testing"

func TestQuickChatPayloadBounds(t *testing.T) {
	for _, tc := range []struct {
		n    int
		want bool
	}{{0, false}, {1, true}, {128, true}, {129, false}} {
		got := tc.n > 0 && tc.n <= maxQuickChatPayload
		if got != tc.want {
			t.Errorf("length %d: got %v want %v", tc.n, got, tc.want)
		}
	}
}
