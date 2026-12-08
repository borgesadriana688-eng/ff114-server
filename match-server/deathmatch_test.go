package main

import (
	"testing"

	"libmadoka/match-server/message"
)

func TestDeathObserveAndPendingReviveIsModeAware(t *testing.T) {
	player := &session{entityID: 0x01000001, team: 1}
	survivor := &session{entityID: 0x02000002, team: 2}
	br := &Match{battleRoyale: true, players: []*session{player, survivor}, life: map[uint32]lifeState{
		player.entityID: lifeDead, survivor.entityID: lifeAlive,
	}}
	observe, pending := br.deathObserveAndPendingRevive(player.entityID)
	if pending {
		t.Fatal("Battle Royale death must not await a round revive")
	}
	if observe != survivor.entityID {
		t.Fatalf("BR spectate target = %#x, want %#x", observe, survivor.entityID)
	}

	cs := &Match{battleRoyale: false, players: []*session{player, survivor}, life: map[uint32]lifeState{
		player.entityID: lifeDead, survivor.entityID: lifeAlive,
	}}
	observe, pending = cs.deathObserveAndPendingRevive(player.entityID)
	if !pending {
		t.Fatal("Clash Squad human death must retain pending-revive pawn for cmd 394")
	}
	if observe != survivor.entityID {
		t.Fatalf("CS spectate target = %#x, want %#x", observe, survivor.entityID)
	}

	if gotObserve, gotPending := cs.deathObserveAndPendingRevive(0x02000003); gotObserve != 0 || gotPending {
		t.Fatalf("unknown entity should not revive/spectate: observe=%#x pending=%v", gotObserve, gotPending)
	}
}

func TestReviveAllClearsStaleMovementSnapshot(t *testing.T) {
	player := &session{
		entityID:     0x01000001,
		player:       joinPlayer{SpawnPos: message.Vec3{X: 12, Y: 3, Z: -8}},
		playerPos:    message.Vec3{X: 900, Y: 20, Z: 900},
		moveBody:     make([]byte, 38),
		moveBase:     900000,
		moveBaseTick: 120,
		observing:    0x02000002,
	}
	m := &Match{
		players:  []*session{player},
		settings: matchSettings{maxHP: 200},
		life:     map[uint32]lifeState{player.entityID: lifeDead},
		hp:       map[uint32]uint16{player.entityID: 0},
		knock:    map[uint32]*knockState{player.entityID: {hp: 0}},
		rescues:  map[uint32]*rescueState{player.entityID: {target: player.entityID}},
	}
	m.reviveAll()
	if m.life[player.entityID] != lifeAlive || m.hp[player.entityID] != 200 {
		t.Fatalf("player life/HP after revive = %v/%d, want ALIVE/200", m.life[player.entityID], m.hp[player.entityID])
	}
	if player.playerPos != player.player.SpawnPos {
		t.Fatalf("player position after revive = %+v, want spawn %+v", player.playerPos, player.player.SpawnPos)
	}
	if len(player.moveBody) != 0 || player.moveBase != 0 || player.moveBaseTick != 0 {
		t.Fatalf("stale movement state survived respawn: body=%d base=%d tick=%d", len(player.moveBody), player.moveBase, player.moveBaseTick)
	}
	if player.observing != 0 || len(m.knock) != 0 || len(m.rescues) != 0 {
		t.Fatalf("revive did not clear observer/knock/rescue state")
	}
}
