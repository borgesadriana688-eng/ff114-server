package main

import (
	"math"
	"testing"
	"time"

	"libmadoka/match-server/message"
)

func TestBRAirplaneRouteEndpoints(t *testing.T) {
	r := brAirplaneRoute
	if got := r.positionAt(0); got != r.Start {
		t.Fatalf("route start = %#v, want %#v", got, r.Start)
	}
	if got := r.positionAt(r.Duration); got != r.End {
		t.Fatalf("route end = %#v, want %#v", got, r.End)
	}
	if got := r.positionAt(r.Duration + time.Second); got != r.End {
		t.Fatalf("route after duration = %#v, want endpoint %#v", got, r.End)
	}
}

func TestBRAirplaneRouteMidpoint(t *testing.T) {
	r := brAirplaneRoute
	got := r.positionAt(r.Duration / 2)
	want := (r.Start.X + r.End.X) / 2
	if math.Abs(got.X-want) > 0.001 {
		t.Fatalf("midpoint X = %f, want %f", got.X, want)
	}
	if got.Y != r.Start.Y || got.Y != r.End.Y {
		t.Fatalf("midpoint Y = %f, route altitude should remain constant", got.Y)
	}
	if r.headingRadians() == 0 {
		t.Fatal("expected non-zero heading for supplied route")
	}
}

func TestBRAirplaneBoardingPositions(t *testing.T) {
	first := brAirplaneRoute.boardingPosition(1)
	second := brAirplaneRoute.boardingPosition(2)
	if first.Y != brAirplaneRoute.Start.Y-2 || second.Y != brAirplaneRoute.Start.Y-2 {
		t.Fatalf("boarding Y should be two metres below route pivot: first=%+v second=%+v", first, second)
	}
	if first == second {
		t.Fatal("boarding positions overlap")
	}
	if brAirplaneRoute.facing() == (message.Vec3{}) {
		t.Fatal("route facing vector is zero")
	}
}

func TestBRAirplaneJumpDetection(t *testing.T) {
	boardingY := brAirplaneRoute.Start.Y - 2
	if airplaneJumpDetected(true, false, boardingY, boardingY-brPlaneJumpDropMeters+0.1) {
		t.Fatal("small vertical movement must not count as a jump")
	}
	if airplaneJumpDetected(false, false, brAirplaneRoute.Start.Y-2, 6) {
		t.Fatal("waiting-island position must not count as a jump before seeing plane altitude")
	}
	if !airplaneJumpDetected(true, false, brAirplaneRoute.Start.Y-2, brAirplaneRoute.Start.Y-2-brPlaneJumpDropMeters-0.1) {
		t.Fatal("descending below the jump threshold should register a jump")
	}
	if airplaneJumpDetected(true, true, brAirplaneRoute.Start.Y-2, 100) {
		t.Fatal("already-jumped player must not be marked a second time")
	}
}

func TestBRPlaneDurationConfig(t *testing.T) {
	t.Setenv("MATCH_BR_PLANE_SECONDS", "")
	if got := brPlaneDurationForMatch(); got != brAirplaneRoute.Duration {
		t.Fatalf("default plane duration = %v, want route duration %v", got, brAirplaneRoute.Duration)
	}
	t.Setenv("MATCH_BR_PLANE_SECONDS", "7")
	if got := brPlaneDurationForMatch(); got != 7*time.Second {
		t.Fatalf("configured plane duration = %v, want 7s", got)
	}
	t.Setenv("MATCH_BR_PLANE_SECONDS", "2")
	if got := brPlaneDurationForMatch(); got != brAirplaneRoute.Duration {
		t.Fatalf("invalid duration should use default; got %v", got)
	}
}
