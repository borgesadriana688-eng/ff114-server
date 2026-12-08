package main

import (
	"math"
	"os"
	"strconv"
	"strings"
	"time"

	"libmadoka/match-server/message"
)

// brAirplaneRoute describes the BR transport corridor used by the match lifecycle.
// It is kept separate from brSpawnPoints (ground drop/loot locations). The route
// geometry is server-side planning data; it is NOT sent as cmd=154 because the
// target client's enum names cmd=154 RUDP_AIRDROP_START (supply-drop plane), not
// the passenger AirTransporter protocol.
var brAirplaneRoute = airplaneRoute{
	Start:    message.Vec3{X: 1352, Y: 347, Z: 513},
	End:      message.Vec3{X: 193, Y: 347, Z: -129},
	Duration: 90 * time.Second,
}

const (
	brPlaneDefaultDuration = 90 * time.Second
	brPlaneAltitude        = 347.0
	brPlaneJumpDropMeters  = 10.0
	brBoardingPhysState    = byte(3) // EPHYSXSTATE_ONBOARD from the client enum
	brParachutingPhysState = byte(2) // EPHYSXSTATE_PARACHUTING from the client enum
)

type airplaneRoute struct {
	Start    message.Vec3
	End      message.Vec3
	Duration time.Duration
}

// positionAt returns the linear route position at elapsed time, clamped to route endpoints.
func (r airplaneRoute) positionAt(elapsed time.Duration) message.Vec3 {
	if r.Duration <= 0 || elapsed >= r.Duration {
		return r.End
	}
	if elapsed <= 0 {
		return r.Start
	}
	t := float64(elapsed) / float64(r.Duration)
	return message.Vec3{
		X: r.Start.X + (r.End.X-r.Start.X)*t,
		Y: r.Start.Y + (r.End.Y-r.Start.Y)*t,
		Z: r.Start.Z + (r.End.Z-r.Start.Z)*t,
	}
}

// headingRadians returns the horizontal yaw from Start toward End.
func (r airplaneRoute) headingRadians() float64 {
	return math.Atan2(r.End.X-r.Start.X, r.End.Z-r.Start.Z)
}

// facing returns a horizontal unit vector in the direction of the route.
func (r airplaneRoute) facing() message.Vec3 {
	a := r.headingRadians()
	return message.Vec3{X: math.Sin(a), Y: 0, Z: math.Cos(a)}
}

// boardingPosition spaces up to 48 player pawns around the aircraft's entry point.
// The seat Y is just below the aircraft pivot so the local OnBoard state does not
// start at the aircraft centre itself.
func (r airplaneRoute) boardingPosition(slot byte) message.Vec3 {
	if slot == 0 {
		slot = 1
	}
	i := int(slot - 1)
	lane := (float64(i%6) - 2.5) * 1.2
	row := (float64(i/6) - 3.5) * 1.0
	return message.Vec3{
		X: r.Start.X + lane,
		Y: r.Start.Y - 2.0,
		Z: r.Start.Z + row,
	}
}

// brPlaneDurationForMatch returns the configured flight window. The route's original
// 90-second duration is the default; MATCH_BR_PLANE_SECONDS can shorten/lengthen it
// for controlled tests without editing source (accepted range: 5..180 seconds).
func brPlaneDurationForMatch() time.Duration {
	duration := brAirplaneRoute.Duration
	if duration <= 0 {
		duration = brPlaneDefaultDuration
	}
	if raw := strings.TrimSpace(os.Getenv("MATCH_BR_PLANE_SECONDS")); raw != "" {
		if seconds, err := strconv.Atoi(raw); err == nil && seconds >= 5 && seconds <= 180 {
			duration = time.Duration(seconds) * time.Second
		}
	}
	return duration
}

// airplaneJumpDetected returns true only after a player has been observed at flight
// altitude and descends by the threshold relative to their own boarding height. This
// avoids mistaking stale waiting-island packets for a deliberate jump during reconnect.
func airplaneJumpDetected(sawAltitude, alreadyJumped bool, boardingY, reportedY float64) bool {
	return sawAltitude && !alreadyJumped && reportedY < boardingY-brPlaneJumpDropMeters
}
