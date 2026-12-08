package main

import (
	"fmt"
	"log"
	"math"

	"libmadoka/match-server/message"
	"libmadoka/match-server/packet"
)

// BR map-loot definitions and packet synchronisation live separately from the BR
// lifecycle so loot locations/IDs can be edited without touching plane/zone logic.

// Static BR loot boxes use a different container-ID band from runtime player drops.
// Dynamic drops allocate 40000..65535; static map loot must never occupy that range,
// or the first item dropped away from a nearby box can overwrite an existing map box.
const brMapContainerBase uint16 = 1000

// brSurveyedLootPoints are real player POS coordinates read from the supplied
// Screenshots.zip (debug overlay, 2026-10-24). These are separate from the BR
// landing spawn list: they describe walkable spots the player actually reached
// around buildings, floors and streets. Coordinates are recorded at the precision
// displayed by the client; keep Y because some points are on raised floors.
// A single pickup is seeded at each point; the item assigned to each point is
// randomized per match together with the existing general-map loot.
var brSurveyedLootPoints = []message.Vec3{
	{X: 130, Y: 0, Z: 72},
	{X: 133, Y: 0, Z: 72},
	{X: 134, Y: 0, Z: 76},
	{X: 127, Y: 0, Z: 68},
	{X: 131, Y: 0, Z: 47},
	{X: 128, Y: 0, Z: 47},
	{X: 128, Y: 0, Z: 44},
	{X: 125, Y: 0, Z: 41},
	{X: 81, Y: 0, Z: 46},
	{X: 76, Y: 0, Z: 52},
	{X: 69, Y: 0, Z: 53},
	{X: 55, Y: 1, Z: 61},
	{X: 50, Y: 1, Z: 62},
	{X: 47, Y: 1, Z: 62},
	{X: 44, Y: 1, Z: 65},
	{X: 41, Y: 1, Z: 61},
	{X: 38, Y: 1, Z: 57},
	{X: 38, Y: 1, Z: 54},
	{X: 35, Y: 1, Z: 50},
	{X: 37, Y: 1, Z: 48},
	{X: 41, Y: 1, Z: 48},
	{X: 45, Y: 1, Z: 48},
	{X: 48, Y: 1, Z: 47},
	{X: 50, Y: 1, Z: 48},
	{X: 51, Y: 1, Z: 51},
	{X: 56, Y: 1, Z: 57},
	{X: 58, Y: 1, Z: 59},
	{X: 54, Y: 1, Z: 75},
	{X: 56, Y: 1, Z: 77},
	{X: 58, Y: 3, Z: 71},
	{X: 57, Y: 3, Z: 73},
	{X: 55, Y: 3, Z: 76},
	{X: 58, Y: 5, Z: 73},
	{X: 58, Y: 5, Z: 76},
	{X: 56, Y: 5, Z: 78},
	{X: 37, Y: 1, Z: 101},
	{X: 33, Y: 6, Z: 102},
	{X: 29, Y: 6, Z: 104},
	{X: 22, Y: 6, Z: 109},
	{X: 16, Y: 6, Z: 113},
	{X: 13, Y: 6, Z: 109},
	{X: 16, Y: 6, Z: 106},
	{X: 19, Y: 6, Z: 99},
	{X: 21, Y: 6, Z: 92},
}

// battleRoyaleLootPoints builds the map-wide randomized loot ring plus the 44
// surveyed coordinates above. We keep the sampled locations exact and randomize
// item selection only, so a loot box stays on the floor the player was seen on.
func battleRoyaleLootPoints() []message.Vec3 {
	points := make([]message.Vec3, 0, len(brSpawnPoints)*3+len(brSurveyedLootPoints))
	for _, base := range brSpawnPoints {
		for n := 0; n < 3; n++ {
			p := base
			if n != 0 {
				ang := brRand.Float64() * 2 * math.Pi
				r := 8.0 + brRand.Float64()*22.0
				p.X += math.Cos(ang) * r
				p.Z += math.Sin(ang) * r
			}
			points = append(points, p)
		}
	}
	points = append(points, brSurveyedLootPoints...)
	return points
}

func (m *Match) broadcastBattleRoyaleLoot() {
	// Restore known-good ground coordinates collected from the user's map screenshots,
	// in addition to the randomized general map points. The surveyed positions include
	// building floors and streets, avoiding the previous build's spawn-only placement.
	points := battleRoyaleLootPoints()
	brRand.Shuffle(len(points), func(i, j int) { points[i], points[j] = points[j], points[i] })

	// Guaranteed categories: many weapons + ammo, medkits, armor/helmets and gloo walls.
	// The IDs are verified against protocol/ItemTable.csv in this project.
	guns := []uint32{2, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 18, 19, 20, 21, 23, 24, 25, 32, 33, 41, 43}
	ammo := []uint32{201, 202, 203, 204, 205}
	gear := []uint32{102, 102, 102, 102, 301, 302, 303, 304, 305, 306, 1201, 1201, 1201, 1201}

	items := make([]uint32, 0, len(points))
	items = append(items, guns...)
	items = append(items, ammo...)
	items = append(items, gear...)
	for len(items) < len(points) {
		switch brRand.Intn(10) {
		case 0, 1:
			items = append(items, guns[brRand.Intn(len(guns))])
		case 2:
			items = append(items, 102)
		case 3:
			items = append(items, 1201)
		case 4, 5:
			items = append(items, ammo[brRand.Intn(len(ammo))])
		case 6:
			items = append(items, 301+uint32(brRand.Intn(6)))
		default:
			items = append(items, 201+uint32(brRand.Intn(5)))
		}
	}
	brRand.Shuffle(len(items), func(i, j int) { items[i], items[j] = items[j], items[i] })

	if m.containers == nil {
		m.containers = map[uint16]*container{}
	}
	for i, pos := range points {
		data := items[i]
		count := uint32(1)
		runtime := uint32(0)
		switch {
		case data == 102:
			count, runtime = 2, 2
		case isAmmoData(data):
			count, runtime = 30, 30
		case data == 1201:
			count, runtime = 2, 0
		case data >= 301 && data <= 306:
			count, runtime = 1, 0
		}
		uid := uint32(50000 + i + 1)
		containerID := uint32(brMapContainerBase) + uint32(i)
		// Static map-loot IDs are deliberately below the 40000+ runtime-drop band.
		// Sharing the band caused player death drops to overwrite nearby map loot.
		if containerID >= uint32(runtimeContainerBase) || containerID > uint32(runtimeContainerMax) {
			log.Printf("[mm-udp] BR map loot stopped: static container ID range exhausted at index=%d", i)
			break
		}
		id := uint16(containerID)
		item := lootItem{unique: uid, data: data, count: count, runtime: runtime}
		box := &container{id: id, pos: pos, ctype: message.ContainerDynamic, items: []lootItem{item}}
		m.containers[id] = box
		m.broadcastData(packet.CmdAddPickup, message.AddPickup(item.pickupItem(box.id), pos, box.ctype),
			fmt.Sprintf("BR map loot data=%d uid=%d count=%d pos=(%.1f,%.1f,%.1f)", data, uid, count, pos.X, pos.Y, pos.Z))
	}
	log.Printf("[mm-udp] BR map loot seeded: %d pickup locations", len(m.containers))
}

func (m *Match) sendBattleRoyaleLootTo(s *session) {
	if s == nil || s.out == nil {
		return
	}
	for _, box := range m.containers {
		for _, item := range box.items {
			s.sendData(packet.CmdAddPickup, message.AddPickup(item.pickupItem(box.id), box.pos, box.ctype))
		}
	}
}
