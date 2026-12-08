package main

import (
	"fmt"

	"libmadoka/match-server/message"
	"libmadoka/match-server/packet"
)

// maxRound is the CS match length (GRI MaxRound); roundsToWin ends the match. Only the
// local team scores against the passive bot, so the match ends after roundsToWin wins.
const (
	maxRound    = 7
	roundsToWin = (maxRound + 1) / 2 // 4
)

// priPayload builds the PRI (cmd 900) block stream for the WHOLE match: one block per human in
// the roster (HP + live coins/award + round score from that player's own team perspective +
// faction) plus the current-round bot (HP + opposite faction) while it is alive. A dead bot is
// dropped so its death (cmd 107) is not undone by a fresh HP update. Broadcast identically to
// every human — each client reads its OWN entity's block by RepID, so one encode serves all.
func (m *Match) priPayload() []byte {
	ents := make([]message.PRIEntity, 0, len(m.players)+1)
	for _, p := range m.players {
		coins := uint16(p.coins)
		if cfg.unlimitedMoneyTest {
			coins = 9999
		}
		// score from THIS player's team perspective (my wins, opp wins) so the client resolves
		// my/oppo consistently whoever's score changed.
		score := message.PackScore(m.teamScore[p.team-1], m.teamScore[2-p.team])
		fireState := byte(0)
		if p.firing {
			fireState = 2 // READY: remote clients render the muzzle flash / tracer
		}
		sighting := 0
		if p.sighting {
			sighting = 534 // ADS: remote clients strike the scoped/aiming pose (PRI field 12)
		}
		onHand := uint64(p.itemOnHand)<<32 | uint64(p.heldWeaponData()) // remote pawn's held gun (PRIHPBlock field 4)
		ents = append(ents, message.PRIEntity{RepID: p.repID, Block: message.PRIHPBlock(message.PRIState{
			CurHP: m.entityHP(p.entityID), MaxHP: m.settings.maxHP, Coins: coins, EarnedCoin: uint16(p.award), Score: score,
			VestDur: p.vestDur, HelmetDur: p.helmetDur, ItemOnHand: onHand, Faction: p.faction,
			Kills: capByte(m.kills[p.entityID]), Deaths: capByte(m.deaths[p.entityID]),
			FireState: fireState, Sighting: uint32(sighting), CurEP: byte(p.ep), Damage: m.damage[p.entityID],
			SpeedScale: m.settings.speedScale, JumpScale: m.settings.jumpScale, // custom-room move/jump multipliers (0 = omit)
			ObCount: m.obCount(p.entityID), // spectators watching this player -> OB_COUNT badge (field 14)
		})})
	}
	if m.botEntity != 0 && m.entityHP(m.botEntity) > 0 {
		botScore := message.PackScore(m.teamScore[1], m.teamScore[0]) // the bot is team 2
		ents = append(ents, message.PRIEntity{RepID: botRepID, Block: message.PRIHPBlock(message.PRIState{
			CurHP: m.entityHP(m.botEntity), MaxHP: m.settings.maxHP, Score: botScore, Faction: botFaction,
			Kills: capByte(m.kills[m.botEntity]), Deaths: capByte(m.deaths[m.botEntity]), Damage: m.damage[m.botEntity],
			SpeedScale: m.settings.speedScale, JumpScale: m.settings.jumpScale,
		})})
	}
	return message.SyncPRI(ents)
}

// capByte clamps a match stat count to the u8 PRI scoreboard fields (KILL_COUNT / DEAD_COUNT).
func capByte(v uint16) byte {
	if v > 255 {
		return 255
	}
	return byte(v)
}

func (s *session) resyncWallsPri() []byte {
	// Snapshot each live gloo wall's (RepID, state) so its per-wall PRI rides the same
	// cmd 900 stream as the player/bot.
	type wallSnap struct {
		rep   uint32
		state byte
	}
	walls := make([]wallSnap, 0, len(s.match.walls))
	for _, w := range s.match.walls {
		walls = append(walls, wallSnap{rep: w.id, state: w.state})
	}
	ents := []message.PRIEntity{}
	for _, w := range walls { // one per-wall state block, keyed by the wall's own RepID
		ents = append(ents, message.PRIEntity{RepID: w.rep, Block: iceWallPRIBlock(w.state)})
	}

	return message.SyncPRI(ents)
}

// sendStartingLoadout gives the player their initial inventory at match start (seeding
// the economy). See giveLoadout.
func (s *session) sendStartingLoadout() { s.giveLoadout(true) }

// starterWeaponForMode keeps Clash Squad's USP baseline and gives Ranked BR a UMP
// starter so the initial inventory is not weapon-empty while the world loot spawns.
func starterWeaponForMode(battleRoyale bool) (data, ammo uint32, slot byte) {
	if battleRoyale {
		return 7, 205, message.SlotPrimary1 // UMP + SMG reserve
	}
	return 3, 202, message.SlotSecondary // USP + pistol reserve
}

// giveLoadout resets the player to the mode's base loadout. It FIRST clears whatever the client
// currently holds — cmd 327 (RemoveInventoryList) over every tracked unique — then issues a
// fresh USP + pistol ammo in CS, or a UMP + SMG ammo in BR, via cmd 174. The clear is
// essential: a pending-revive death keeps the pawn, so the client never drops its loadout on
// its own, and cmd 174 can only ADD, so without the wipe the player would keep every stale
// weapon/gloo-wall/armour across a respawn. BR gets a UMP baseline; CS retains its USP baseline
// unless the custom room uses NoLoadout. At match start it seeds the economy; on a revive it keeps
// accumulated coins so the player re-buys with their kept money.
func (s *session) giveLoadout(resetCoins bool) {
	// BR's previous noLoadout=true setting accidentally left the player with fists only.
	// Keep CS custom-room NoLoadout behavior unchanged, but give Ranked BR a usable UMP
	// plus reserve ammo so the inventory is never weapon-empty while map loot sync is tested.
	starterData, starterAmmo, starterSlot := starterWeaponForMode(s.match.battleRoyale)

	before := s.equipSnapshot()
	if resetCoins {
		s.coins = csStartingCoins(s.match.settings.baseCoins)
	}
	stale := make([]uint32, 0, len(s.clientUIDs))
	for uid := range s.clientUIDs {
		stale = append(stale, uid)
	}
	// BR map loot is match-scoped and must survive loadout initialization. CS resets its
	// disposable ground drops on round reset, so only CS clears this table here.
	var staleBoxes []uint16
	if !s.match.battleRoyale {
		for id := range s.match.containers {
			staleBoxes = append(staleBoxes, id)
		}
		s.match.containers = map[uint16]*container{}
	}
	starterUID := s.nextUID()
	medkitID := s.nextUID()
	starterMag := loadedMagFor(starterData, SkinForWeapon(starterData, s.player.Slots))
	// CS still honors the custom-room NoLoadout option. BR explicitly gets a starter weapon.
	noLoadout := s.match.settings.noLoadout && !s.match.battleRoyale
	s.equipment = []message.Equipment{{Slot: message.SlotMelee, Data: 0, Unique: 0}}
	s.weapons = map[byte]csWeapon{}
	s.clientUIDs = map[uint32]lootItem{
		medkitID: {unique: medkitID, data: medkitData, count: 2, runtime: 2},
	}
	if !noLoadout {
		s.equipment = append(s.equipment, message.Equipment{Slot: starterSlot, Data: starterData, Unique: starterUID})
		s.weapons[starterSlot] = csWeapon{slot: starterSlot, data: starterData, unique: starterUID, ammo: starterAmmo}
		s.clientUIDs[starterUID] = lootItem{unique: starterUID, data: starterData, count: 1, runtime: starterMag}
	}
	if noLoadout {
		s.itemOnHand = 0
	} else {
		s.itemOnHand = starterUID
	}
	s.attachments = nil
	s.sendVar(packet.CmdPRISync, s.match.priPayload(), 1)
	s.clearArmor()

	inv := []message.InvItem{{Unique: medkitID, Data: medkitData, Count: 2, Runtime: 2}}
	var starterAttach []message.InvItem
	var starterEquips []attachEquip
	if !noLoadout {
		starterAttach, starterEquips = s.buildWeaponAttachments(starterUID, starterData)
		inv = append(inv, message.InvItem{Unique: starterUID, Data: starterData, Count: 1, Runtime: starterMag})
		inv = append(inv, s.giveAmmoStacks(starterAmmo)...)
	}
	if cfg.infiniteGloo {
		glooUID := s.nextUID()
		s.equipment = append(s.equipment, message.Equipment{Slot: message.SlotBuilding, Data: glooDataID, Unique: glooUID})
		s.clientUIDs[glooUID] = lootItem{unique: glooUID, data: glooDataID, count: 5}
		inv = append(inv, message.InvItem{Unique: glooUID, Data: glooDataID, Count: 5})
	}
	equip := append([]message.Equipment(nil), s.equipment...)
	onHand := s.itemOnHand
	if len(stale) > 0 {
		s.sendDataLog(packet.CmdRemoveInventoryList, message.RemoveInventoryList(s.player.EntityID, stale),
			fmt.Sprintf("cmd=327 RemoveInventoryList (clear %d stale items)", len(stale)))
	}
	for _, id := range staleBoxes {
		s.match.broadcastData(packet.CmdDelContainer, message.DelContainer(id, message.ContainerDynamic),
			fmt.Sprintf("cmd=231 DelContainer box=%d (loadout reset)", id))
	}
	body := message.SyncInventory(s.player.EntityID, inv, starterAttach, equip, onHand)
	label := fmt.Sprintf("cmd=174 starter inventory (weapon=%d ammo=%d medkits=2 items=%d) -> all", starterData, starterAmmo, len(inv))
	s.match.broadcastData(packet.CmdSyncInventory, body, label)
	s.sendAttachEquips(starterEquips)
	s.broadcastEquipDiff(before)
}

// currentInventorySync builds a cmd 174 from a player's CURRENT tracked inventory + equipment, so a
// late joiner learns an existing player's items — the held-weapon model (PRI field 4) plus its skin,
// which rides in each item's Runtime (loadedMagFor(data, SkinForWeapon(data, Slots))).
func (s *session) currentInventorySync() []byte {
	inv := make([]message.InvItem, 0, len(s.clientUIDs))
	for _, it := range s.clientUIDs {
		inv = append(inv, message.InvItem{Unique: it.unique, Data: it.data, Count: it.count, Runtime: it.runtime})
	}
	equip := append([]message.Equipment(nil), s.equipment...)
	return message.SyncInventory(s.player.EntityID, inv, nil, equip, s.itemOnHand)
}

// kickObserverWheel forces a replay's weapon-wheel HUD to repaint the observed pawn's EQUIPPED slots.
// In a replay the wheel's slot buttons only re-activate when the observed pawn's ON-HAND changes
// (OBSERVER_INVENTORY_ITEM_ON_HAND_CHANGED sets m_weaponChanged -> RefreshUIByWeaponOnHand SetActives the
// buttons -> their per-frame Update repaints from the slot array cmd 174 filled). cmd 174 loads that data
// but never fires the on-hand event, so a replay shows only the held weapon + fallback fists until the
// recorder's first real weapon switch. We simulate that switch: a cmd-108 on-hand TOGGLE to another
// equipped item and straight back. Each change fires the event; the two packets go back-to-back in one
// tick so the LIVE client's NET held item is unchanged (both apply the same frame). See match-replays.
func (s *session) kickObserverWheel() {
	held := s.itemOnHand
	other := uint32(0) // the melee fist (unique 0) — a valid on-hand distinct from any held weapon
	if held == 0 {     // already on fists: toggle through an equipped WEAPON instead
		for _, e := range s.equipment {
			if e.Unique != 0 {
				other = e.Unique
				break
			}
		}
	}
	if other == held {
		return // nothing distinct to toggle through (e.g. a truly empty loadout)
	}
	ent := s.player.EntityID
	s.sendDataLog(packet.CmdChangeHeldItem, message.ChangeInventoryOnHand(ent, other),
		fmt.Sprintf("cmd=108 replay wheel-kick ent=%#x -> other=%d", ent, other))
	s.sendDataLog(packet.CmdChangeHeldItem, message.ChangeInventoryOnHand(ent, held),
		fmt.Sprintf("cmd=108 replay wheel-kick ent=%#x -> back=%d", ent, held))
}

// reissueLoadout refills every weapon currently in the loadout to a full magazine (and
// tops up reserve ammo) at the start of a new round for a SURVIVING player, WITHOUT
// allocating new item instances: the cmd 174 handler upserts inventory by Unique
// (SyncInventoryInfo -> OJKKGKBGKMJ sets an existing weapon's clip = InvItem.Runtime via
// KANLCBHFONB::NKJJELOAGGL), so re-sending the SAME uniques resets ammo, not duplicates.
func (s *session) reissueLoadout() {
	inv := make([]message.InvItem, 0, len(s.weapons)+len(s.clientUIDs))
	for _, w := range s.weapons {
		inv = append(inv, message.InvItem{
			Unique:  w.unique,
			Data:    w.data,
			Count:   1,
			Runtime: loadedMagFor(w.data, SkinForWeapon(w.data, s.player.Slots)), // full magazine (incl. auto-magazine boost)
		})
	}
	// Refill every ammo reserve the player still holds back to its full total (one combined
	// stack per type now); re-sending the same unique upserts the count.
	for uid, it := range s.clientUIDs {
		if isAmmoData(it.data) {
			inv = append(inv, message.InvItem{Unique: uid, Data: it.data, Count: ammoReserveTotal(it.data)})
		}
	}
	// Refresh medkits to 2 EVERY round (a survivor keeps its loadout, so it never re-gets them
	// via giveLoadout — used kits would stay gone). The cmd 174 handler upserts by unique, so
	// re-sending the tracked medkit unique resets its stack to 2; allocate one if none is tracked.
	medUID := uint32(0)
	for uid, it := range s.clientUIDs {
		if it.data == medkitData {
			medUID = uid
			break
		}
	}
	if medUID == 0 {
		medUID = s.nextUID()
	}
	s.clientUIDs[medUID] = lootItem{unique: medUID, data: medkitData, count: 2, runtime: 2}
	inv = append(inv, message.InvItem{Unique: medUID, Data: medkitData, Count: 2, Runtime: 2})

	equip := append([]message.Equipment(nil), s.equipment...)
	onHand := s.itemOnHand
	if len(inv) == 0 {
		return
	}
	body := message.SyncInventory(s.player.EntityID, inv, nil, equip, onHand)
	s.sendDataLog(packet.CmdSyncInventory, body, "cmd=174 SyncInventory (round restart — refill mags/ammo)")
}

// sendCSShop sends the Contra Squad shop item list (cmd 413). The client's LOJA UI
// reads this list when it opens during the buy phase.
func (s *session) sendCSShop() {
	cat := s.match.settings.shopCatalogue() // room's custom allow-list, or the default package catalogue
	s.sendDataLog(packet.CmdCSShop, message.CSShop(cat, csShopTitle, false),
		fmt.Sprintf("cmd=407 CSShop (%d items, %q)", len(cat), csShopTitle))
	s.sendMushroomCount() // cmd 547: re-sync the mushroom "N/2" label to this round's count (0 after a round reset)
}

// bindPRIs sends the cmd 118 BindPRI to THIS player, mapping RepIDs to entities so subsequent cmd
// 900 PRI syncs land on the right pawns: its OWN entity FIRST (the client adopts the first
// EntityType=1 binding as its local player), then every other human in the roster, then the enemy
// bot. Re-sent to all humans (bindAll) whenever the roster changes.
func (s *session) bindPRIs() {
	m := s.match
	entries := make([]message.BindEntry, 0, len(m.players)+1)
	entries = append(entries, message.BindEntry{RepID: s.repID, EntityType: message.BindEntityPlayer, EntityGameID: s.entityID})
	for _, p := range m.players {
		if p != s {
			entries = append(entries, message.BindEntry{RepID: p.repID, EntityType: message.BindEntityPlayer, EntityGameID: p.entityID})
		}
	}
	if m.botEntity != 0 { // no bot to bind once it's retired (a 2nd human joined)
		entries = append(entries, message.BindEntry{RepID: botRepID, EntityType: message.BindEntityPlayer, EntityGameID: m.botEntity})
	}
	s.sendDataLog(packet.CmdBindPRI, message.BindPRI(entries),
		fmt.Sprintf("cmd=118 BindPRI self ent=%#x (+%d humans, bot=%#x)", s.entityID, len(m.players)-1, m.botEntity))
}

// bindAll re-sends every human's BindPRI (each self-first) — used when the roster changes on a join
// and on the round-transition rebind, so each client's cmd 900 PRI stream routes the current set.
func (m *Match) bindAll() {
	for _, p := range m.players {
		p.bindPRIs()
	}
}
