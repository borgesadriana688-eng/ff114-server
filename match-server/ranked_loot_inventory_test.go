package main

import (
	"testing"

	"libmadoka/match-server/message"
)

func TestBRLootRestoresSurveyedMapCoordinates(t *testing.T) {
	if got, want := len(brSurveyedLootPoints), 44; got != want {
		t.Fatalf("surveyed BR loot coordinates = %d, want %d", got, want)
	}
	points := battleRoyaleLootPoints()
	want := len(brSpawnPoints)*3 + len(brSurveyedLootPoints)
	if len(points) != want {
		t.Fatalf("BR loot point count = %d, want %d", len(points), want)
	}
	known := message.Vec3{X: 130, Y: 0, Z: 72}
	found := false
	for _, p := range points {
		if p == known {
			found = true
			break
		}
	}
	if !found {
		t.Fatalf("known surveyed loot coordinate %+v was not preserved", known)
	}
}

func TestBRStaticLootContainerBandDoesNotOverlapRuntimeDrops(t *testing.T) {
	first := uint32(brMapContainerBase)
	last := first + uint32(len(brSpawnPoints)*3+len(brSurveyedLootPoints)) - 1
	if first == 0 || last >= uint32(runtimeContainerBase) {
		t.Fatalf("static BR loot container IDs [%d,%d] overlap runtime band starting at %d", first, last, runtimeContainerBase)
	}
}

func TestStarterWeaponForMatchMode(t *testing.T) {
	data, ammo, slot := starterWeaponForMode(true)
	if data != 7 || ammo != 205 || slot != message.SlotPrimary1 {
		t.Fatalf("BR starter loadout = data:%d ammo:%d slot:%d; want UMP data:7 SMG ammo:205 primary slot", data, ammo, slot)
	}
	data, ammo, slot = starterWeaponForMode(false)
	if data != 3 || ammo != 202 || slot != message.SlotSecondary {
		t.Fatalf("CS starter loadout = data:%d ammo:%d slot:%d; want USP data:3 pistol ammo:202 secondary slot", data, ammo, slot)
	}
}


func TestLoadedMagazineFallbackPreventsZeroRuntimeForStarterWeapons(t *testing.T) {
	// A zero table result represents a missing/unloaded WeaponTable.csv. The starter
	// inventory must still carry a valid loaded-magazine Runtime in that case.
	if got := loadedMagFor(7, 0); got != 30 {
		t.Fatalf("UMP fallback magazine = %d, want 30", got)
	}
	if got := loadedMagFor(3, 0); got != 12 {
		t.Fatalf("USP fallback magazine = %d, want 12", got)
	}
}
