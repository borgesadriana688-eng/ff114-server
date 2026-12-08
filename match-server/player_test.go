package main

import (
	"reflect"
	"testing"

	"libmadoka/match-server/message"
)

func TestBotPlayerKeepsValidAppearanceButUsesBotIdentity(t *testing.T) {
	local := joinPlayer{
		AccountID:  12345,
		EntityID:   0x01000001,
		Name:       "human",
		Avatar:     9001,
		Color:      3,
		Head:       4001,
		Banner:     7001,
		Clothes:    []uint32{11, 12},
		Slots:      []uint32{21, 22},
		Emotes:     []uint32{31, 32},
		Shows:      []uint32{41, 42},
		BattleFlag: 1410000001,
		SpawnPos:   message.Vec3{X: 10, Y: 2, Z: 20},
		SpawnFace:  message.Vec3{X: 1, Y: 0, Z: 0},
	}
	bot := botPlayer(local, botEntityID)

	if bot.AccountID != botAccountID || bot.EntityID != botEntityID || bot.Name != botName {
		t.Fatalf("bot identity copied from human or not overridden: %+v", bot)
	}
	if bot.Avatar != local.Avatar || bot.Color != local.Color || bot.Head != local.Head || bot.Banner != local.Banner || bot.BattleFlag != local.BattleFlag {
		t.Fatal("bot did not inherit the known-good appearance IDs")
	}
	if !reflect.DeepEqual(bot.Clothes, local.Clothes) || !reflect.DeepEqual(bot.Slots, local.Slots) || !reflect.DeepEqual(bot.Emotes, local.Emotes) || !reflect.DeepEqual(bot.Shows, local.Shows) {
		t.Fatal("bot did not inherit appearance lists")
	}
	if bot.SpawnPos == local.SpawnPos {
		t.Fatal("bot should spawn offset from the local player")
	}

	// Appearance slices must not alias mutable caller-owned slices.
	bot.Clothes[0] = 999
	if local.Clothes[0] == 999 {
		t.Fatal("bot clothes slice aliases the human's slice")
	}
}
