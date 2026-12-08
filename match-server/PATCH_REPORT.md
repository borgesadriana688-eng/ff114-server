# `mr5` match-server repair report

> **Current correction: revision v3.** This section is authoritative for the Sigma 1.0.113 UDP command map; see `../FIX_REPORT_V3_AR.md` for the full Arabic report and tested installation steps. In the supplied dump, `RUDP_ADD_CONTAINER=230` and `RUDP_OBSERVER_JOIN=233`. Earlier code incorrectly sent the 24-byte ObserverJoin payload on cmd 230, causing `GONMBPDMEBE.UnSerialize` to interpret account-ID bytes as a list capacity. Replay roster reseeding is now opt-in (`MATCH_ENABLE_REPLAY_RESEED=1`) because repeating cmd 101 causes duplicate-player logs on live clients. Other command corrections in v3: DoAction 204, Emote 372, BattleFlag 278/279, Icewall 221–224, pickup/container 228–231, and CS zone info 412. Full client integration is still unverified; the test limits below apply.

This is a source repair based on the supplied `mr5` Go project and Sigma 1.0.113 C# dump. It is **not yet a client-verified release**. The C# dump establishes message field declarations and GRI field names; it does not give a complete network capture or guarantee that every message sequence is accepted by a live game client.

## Changes applied

### 1. Friends / players joining the same public BR lobby

- Split the match's client-facing `started` flag from `admissionOpen`; Battle Royale may display its waiting phase while still accepting players.
- Public BR entrants on the same map and mode can be pooled locally even when their per-player signed token `MatchID` differs. Public queues reject explicit custom-room team claims (`PreferTeam` 1/2) even if a token accidentally reuses the public lobby MID; `MATCH_BR_ALLOW_MID_MISMATCH=0` disables pooling of differing mids.
- Pooled entrants are normalized to the lobby's match ID for reconnect/settlement consistency.
- Waiting admission closes atomically before the drop. The BR lifecycle waits for queued admissions before freezing the roster, and the roster cap is 48 rather than the CS cap of 8.
- Added a manager-owned, mutex-protected account-to-session index. Reconnect lookup no longer traverses `m.players` concurrently with the match loop. The index is maintained on join, leave, resume, match end, and reap.
- Fixed an empty-roster race: close admission before releasing the last reservation. Ending a match now closes its admission gate under the manager lock before removing account routes, and `canAdmit` rejects ended matches before `reap()` completes.
- Added route logs and a startup log showing whether different BR token mids may be pooled.

**Important limit:** this archive contains only the Go UDP match server and the C# dump. It does not contain the Node TCP/lobby matchmaker (`src/servers/matchmaker.js`) that chooses which UDP server endpoint each friend receives. The Go changes can share a public BR lobby only when both clients connect to the same running match-server process. If friends receive different IP:port endpoints / different server nodes, that routing must also be fixed in the missing matchmaker source.

### 2. Number of alive players in BR HUD

- The dump identifies `DGNEMKIFINM.EGRI_ALIVE_PLAYERCOUNT` as GRI field `0`; the callback takes bytes.
- BR streams a `RepU8` value for field `0` in cmd 901 at the normal replication interval. It counts living roster players and drops as players are eliminated. It does not use Clash Squad round fields for this count.
- Added a wire-format regression test for the one-field GRI block.

### 3. BR waiting coordinates

- The first BR player now uses the configured center exactly: `(-1.2, 6.3, 7.5)`.
- Later players are spaced around that center. The chosen arena is still retained for the zone/region index, and actual BR drops continue to use `brSpawnPoints`.
- Added a test for the center and the secondary-player offset.

The configured point must be on walkable geometry in the target map. It was supplied by the project owner but cannot be proven walkable from this C# message dump alone; if the client loads a hill/under-map there, use a surveyed map coordinate instead.

### 4. Death and shop message declarations

- `cmd 107` / `OGCHKCGKGKN`: append the trailing `HPIEGIAICML` `int32` declared after `LCGMJMHJLNA`. This adds four bytes to the death/retire-bot payload and addresses a plausible malformed-payload cause when a bot dies or is removed as a human joins.
- `cmd 413` / `BENHAIGLOGI`: encode the additional declared string `JEIKIILDMDF` and bool `NDCBBBDFPIG` with empty/false defaults. Advanced custom-room data can optionally provide `extra_text` and `extra_flag`. The dump has declarations but not method bodies, so item ordering remains pending live-wire validation.
- Corrected comments/tests for cmd 547 limited-purchase count.

### 5. Rounds, revival, respawn and bots

- The existing CS state machine already contains round transitions, tracks dead players before `reviveAll`, sends cmd 394 `NotifyRevive` for players who died in a round, and reissues loadouts after the respawn transition. The teammate DBNO rescue path uses cmd 142/143/140. These paths were retained rather than replaced with an unverified new state machine.
- BR remains single-life elimination in this implementation; the CS between-round respawn behavior is not copied into BR.
- Bot retirement and human-death flows use the corrected cmd 107 serializer.

## Tests and build status

- Main package unit tests: **PASS** using a temporary local test double for the Redis/protobuf bus adapter; the production files in `bus/` were not replaced in the delivered source. This validates Go logic outside the real Redis adapter, not the Redis integration itself.
- Main package race tests: **PASS** using the same temporary bus test double.
- `message`, `crypto`, and `packet` package tests: **PASS** under the local GOPATH test copy.
- `go vet .`: **PASS** on that same isolated test copy.
- Regression tests cover differing public-BR token mids, rejection of private/custom-room claims (including a matching MID), admission closure and account-route cleanup, configured BR waiting center, alive-count wire encoding, and cmd 107 / cmd 413 declared fields.
- Go formatting check on the source tree: **PASS**.
- A full production `go test ./...`, `go vet ./...`, and binary rebuild could not be verified here. The project declares Go 1.24 and requires Redis/protobuf modules, while this environment only has Go 1.23.2 and network/DNS requests to `proxy.golang.org` fail.

## Build on Termux

From the extracted `~/mr5` directory, with Go 1.24+ and dependency access:

```sh
./verify-termux.sh
./build-termux.sh
```

Then stop the old server and restart the new `./match-server`. Keep the real `MATCH_UDP_SECRET_HEX` that matches the TCP/matchmaker service; do not enable the development key for game clients.

## Live integration checks still required

1. Start two separate public BR clients and confirm both logs show the same `match_mid` and sequential `roster+` slots.
2. Confirm the native BR alive-count HUD updates after a player dies.
3. Check the specified waiting coordinates on the actual map.
4. Test bot retirement, lethal damage, CS between-round revival, all later rounds, and opening/purchasing from cmd 413.
5. If friends get different UDP endpoints, patch the Node matchmaker/TCP project as well; its source was not included in this ZIP.

### 6. Follow-up fix: switching from Clash Squad to Ranked BR reused the old CS match

The account reconnect shortcut in `manager.go` previously resumed any existing account route without checking the requested signed map/game mode. When a player left or died in Clash Squad and then queued Ranked BR, the UDP join could be treated as a reconnect and `resume()` copied the old CS entity, spawn position, and match world onto the new socket. This explains the report that Ranked BR opened the same CS match/arena but showed a BR waiting state.

`manager.go` now resumes an existing account route only when `m.mode.sameAs(s.mode)` is true. If the signed map/game mode changed, it removes the stale account route and enqueues cleanup of the old session on that match's owning loop, then continues normal matchmaking so BR can select/create a BR-mode match. Account-route cleanup is identity-checked so removing the old session cannot delete the new mode's route.

Validation: `gofmt -w manager.go` completed. Full `go test ./...` could not run because Go attempted to download toolchain 1.24.0 and DNS/network access to `proxy.golang.org` was unavailable. Live-client validation is still required. On startup, check the `[mm-udp] match route` log for the new join's `map` and `mode`; on a mode change expect `[mm-udp] mode switch: retiring old match session`, followed by a BR route whose `mode` matches the BR token.


### 7. Follow-up: stale session traffic can send an old CS revive into a rejoined BR client

The supplied crash stack names `message.MJCMIMNHILD`'s handler and `Player.StopPendingRevive`; this is the client's `cmd 394` path. The C# dump shows `MJCMIMNHILD` carries reviver ID, target ID and the nested position/yaw/init-state structure. The Go source had two related lifecycle hazards:

- When a client reused the same UDP source address after leaving a match, `serve()` reused the old session from the global address map even if `stopped` was already true.
- During same-account reconnect/mode-switch cleanup, the old `Writer` could still flush queued/retransmitted reliable packets (including cmd 394) to the UDP endpoint that the client was reusing for a different scene.
- BR's immediate-death path incorrectly set `pendingRevive=true` for any human because it treated every roster human as round-revivable, although BR has no CS round-respawn path.

Changes in this revision:

- Stopped address-map entries are replaced with a fresh session; stale packets and queued match-loop closures are ignored.
- The old UDP writer is disabled synchronously on mode change/reconnect; queued packets are discarded, retransmission stops, and the writer goroutine is joined before routing continues. Reliable broadcasts/VAR streams skip stopped roster sessions.
- BR death now uses `pendingRevive=false`, while retaining a valid spectate target if a survivor exists. `postBannerEdge` and `respawnPlayer` defensively refuse to send CS respawns from a BR match.
- Corrected the misleading revive log label to `cmd=394` and added regression tests for cmd 394 wire layout, mode-aware death flags, and disabled-writer output.

Validation for this revision: `gofmt` passes. Using a temporary isolated test copy with only the Redis/protobuf adapter replaced by a local stub, `go test ./...`, `go test -race ./...`, `go vet ./...`, and a test-only server build all pass on Go 1.23.2 (the copy’s `go` directive was lowered to 1.23 solely for this test). The delivered production source retains its real Redis/protobuf adapter and Go 1.24 directive. A production `go test ./...`, `go vet ./...`, and binary rebuild could not be run here because Go 1.24 and the external dependencies could not be fetched in this network-restricted environment. Run `bash verify-termux.sh` on Termux with Go 1.24+ and dependency access, then test against the actual client. The stack trace is consistent with stale `cmd 394` delivery, but without the timestamp-matched server log it cannot prove that this was the only cause of the client-side null reference.

### 8. Follow-up: movement-batch framing, bot appearance, and missing grenade pickup prefab

The latest client log reports `pickup_grenadekiller` / `ResID: 4662`, followed by `AvatarManager.SetVisible` while `PlayerNetwork.UpdateKinematics` is running. The stack does not prove a single root cause, so this revision addresses three code-level risks that can be tied to the supplied source and log:

- **Movement frame order:** `MULTIPLAYER_PLAN.md` records the recovered `CEJMAIHOFMM` order as `skipOwn` first, then `matchTime`, the entry list, and `tickSeq`. `message.MoveBatch` previously placed `matchTime` at byte 0 and `skipOwn` after the entries. It now writes the `skipOwn=1` byte first and serializes only entries whose body is exactly 37 bytes, so a malformed body cannot shift subsequent fields. The list count remains 16-bit as this implementation assumes; that count width still needs a capture against the live 1.70.1 client.
- **Bot appearance:** `botPlayer` previously started from a zero-valued player, meaning the bot's Avatar/Head/Color/Banner and appearance lists were zero/empty despite the code's intent to use a known-good player appearance. It now copies the player's appearance IDs and independent copies of the cosmetic lists while keeping a distinct bot account/entity/name and separate spawn transform. This is a defensive fix for a bot pawn being initialized with empty appearance metadata; it does not prove that every client-side AvatarManager null reference is caused by this bug.
- **Missing grenade pickup prefab mitigation:** the log path is consistent with a ground frag-grenade pickup (shop data ID 601 in this source). `dropToGround` no longer emits such a world pickup by default, because the server cannot manufacture a missing client-side prefab. Inventory and projectile handling remain unchanged. Ground grenade drops can be explicitly re-enabled with `MATCH_ENABLE_GROUND_GRENADE_PICKUP=1` only after confirming that the target client build contains the prefab. This is a compatibility workaround, not a repair of the client asset itself.

New regression tests cover movement-batch offsets/body length, bot appearance copying, and the opt-in grenade-pickup behavior.

**Validation boundary:** all Go tests, race tests, vet, and test-only build were run on an isolated copy using a local Redis/protobuf test double and Go 1.23.2. The delivered package retains the real production bus adapter and Go 1.24 module directive, so these checks are not a production Redis integration test and are not proof of a live Sigma session. The movement count width, prefab mapping from DataID 601 to `ResID 4662`, and the final client-side stack must still be confirmed in the actual client/server logs.

