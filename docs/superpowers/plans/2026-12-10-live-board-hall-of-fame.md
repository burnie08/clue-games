# Live Office Board + Hall of Fame Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace Geo Clue's home leaderboard with a Live-only "Office Standings" board (crown card, people grouped by rank, Hall of Fame), and record six Hall of Fame records from counted Live games.

**Architecture:** Pure record maths goes in a new `lib/hof.js` (like `lib/ranks.js`). `api/room.js` `awardGame` uses it inside its existing one-time lock to update per-player bests and counts in Redis, and puts the server's award list and any new records into `room.ranked`. `api/board.js` `?live=1` returns the new board shape plus a per-record list on tap. `geo-clue.html` renders it and drops the daily board.

**Tech Stack:** Vanilla JS single HTML page, Vercel Node functions, Upstash Redis REST pipeline, jsdom smoke tests (`tests/`).

**Spec:** `docs/superpowers/specs/2026-12-10-live-board-hall-of-fame-design.md`

## Global Constraints

- Counted games only: Geo Clue live room (`settings.game` `'geo'`), reached final, **4+ different pids guessed** (`MIN_PLAYERS`). Each pid once, using its best tab's guesses (same as `awardGame` today).
- Fastest guess only counts guesses with `pts >= 4000`.
- 🧭 Lost Tourist is shown but does **not** count toward 🏅 Most awards. 💯 Perfect counts once per game.
- A personal best changes only when **beaten**. Record holder = best value; equal value → earliest `at` stays on top; same game (same `at`) → shared.
- Biggest win margin = winner total − 2nd total; tie for first = no margin entry. Biggest comeback = places climbed from standings after round 1 to final, only when 2+.
- No backfill. No build step, no framework, existing dark theme variables.
- Home visit Upstash cost at or below today's (~16 daily + ~13 live). The full list for a record loads only on tap.
- Players without a pid are ignored for records. Names saved with each best as they were at the time.
- Never commit keys. Keep `CLAUDE.md` accurate (leaderboard section, Redis keys, cost notes, test list).

## Review Focus

- First counted game ever (all record zsets empty): every record gets its first holder, the final screen shows new records, the board shows no "not set yet" left for records that game could set. → Task 2 test "first game sets every record".
- A record tied by a later game: old holder stays on top, no "new record" banner. → Task 1 test `topChanges tie keeps old holder` and Task 2 test "tie later keeps holder".
- Game where nobody scores 4000+ in a round: no fastest entry at all, nothing crashes. → Task 1 test `fast ignores guesses under 4000`.
- Guesses with `km` null (no pin dropped) or `t` missing (old guesses): skipped for closest / fastest / Quick Draw, never `NaN` in Redis. → Task 1 test `skips null km and missing t`.
- Board with Redis down or a player not yet on the board: "unavailable" message, rank card unchanged, no page errors. → Task 4 test "board unavailable" and "visitor with no games".

---

## File Structure

| File | Change |
|---|---|
| `lib/hof.js` | **Create.** Pure maths: one game's awards + bests, and which bests beat the stored ones. |
| `tests/test-hof.js` | **Create.** Unit tests for `lib/hof.js`. |
| `api/room.js` | `awardGame` calls `lib/hof.js`, writes bests/counts, adds `awards` + `records` to `ranked`. |
| `tests/smoke-ranks-room.js` | Fake Redis gains `ZRANGE`/`ZREVRANGE`; new record checks. |
| `api/board.js` | `readLive` new shape; new `readHof(id, pid)` for `?live=1&hof=ID`. |
| `tests/smoke-board.js` | Replace Live-board checks with new shape; drop page daily section. |
| `geo-clue.html` | New board render, record list on tap, no daily board/posting, final screen uses server awards + new-record banner, help text. |
| `tests/smoke-ranks-page.js` | Board B + final screen checks. |
| `CLAUDE.md` | Update docs. |

## Record ids and Redis keys (used by every task)

Ids: `games`, `close`, `fast`, `margin`, `comeback`, `awards`. `LOWER_BETTER = ['close', 'fast']`.

| Key | Type | Content |
|---|---|---|
| `gc:rk:hof:close` / `:fast` / `:margin` / `:comeback` | zset | pid → that pid's best value (km float / ms int / pts int / places int) |
| `gc:rk:hofd:<same id>` | hash | pid → JSON `{v, at, name, where?}` (`where` only for `close` and `fast`) |
| `gc:rk:games`, `gc:rk:awards` | zset | pid → count (`ZINCRBY`) |

No expiry on any of them (same as `gc:rk:pts`).

---

### Task 1: `lib/hof.js` pure record maths

**Files:**
- Create: `lib/hof.js`
- Create: `tests/test-hof.js`

**Interfaces:**
- Produces:
  - `IDS = ['games','close','fast','margin','comeback','awards']`, `BEST_IDS = ['close','fast','margin','comeback']`, `LOWER_BETTER = ['close','fast']`, `FAST_MIN_PTS = 4000`.
  - `gameStats(players, rounds) -> { awards, bests }`
    - `players`: `[{ pid, name, g: [guess|null ×5] }]`, guess = `{ pts, km, t, lat }` as stored by `api/room.js`.
    - `rounds`: room rounds `[{ desc?, region? } ×5]` (for `where`).
    - `awards`: `[{ icon, title, pids, detail, counts }]` in order Sharpshooter, Quick Draw, Lost Tourist, Comeback Kid, Perfect; `counts` false only for Lost Tourist. Perfect: `pids` all with ≥1 perfect round; `detail` `"N perfect round(s)"` when all equal, else `"perfect rounds"` with `perfect: {pid: n}`.
    - `bests`: `{ close: {pid: {v, where}}, fast: {pid: {v, where}}, margin: {pid: {v}}, comeback: {pid: {v}} }`, each pid's best **in this game** only.
  - `awardCounts(awards) -> {pid: n}`: one per counting award a pid is named in.
  - `isBetter(id, a, b) -> boolean`: `a` strictly better than `b` (lower for `LOWER_BETTER`); `b == null` → true.
  - `pickTop(id, entries) -> entries[]`: `entries` `[{pid, v, at, ...}]`; returns all entries with the best `v` and, among those, the earliest `at` (ties at same `at` all returned).
  - `topChanges(id, oldTop, gameBests) -> null | {v, pids}`: `oldTop` = `{v}` or null; returns the new top if this game's best value beats `oldTop.v` strictly.

- [ ] **Step 1: Write the failing tests** in `tests/test-hof.js` (same `check()` PASS/FAIL style as `tests/test-ranks.js`). Build a 4-player helper `mk(rows)` → players with `g` arrays. Checks:
  - `close picks each pid's min km`: A km [5, 0.04, 9, 3, 2] → `bests.close[A].v === 0.04`, `where` = that round's `desc || region`.
  - `fast ignores guesses under 4000`: B `t` 1000 with pts 3999, `t` 2500 with pts 4200 → `bests.fast[B].v === 2500`; a pid with no 4000+ guess has no `fast` entry.
  - `skips null km and missing t`: guesses with `km: null` or no `t` don't appear in close/fast and no value is `NaN`.
  - `margin only for clear winner`: totals 20000/14000/… → `bests.margin` = `{A: {v: 6000}}`; totals tied for first → `bests.margin` empty.
  - `comeback needs 2 places`: D 4th after round 1, 1st at final → `bests.comeback[D].v === 3`; a 1-place climb → no entry.
  - `awards match page rules`: Sharpshooter = min single km; Quick Draw = min average `t` over placed guesses with `t`; Lost Tourist = max km, `counts === false`; Comeback Kid only when most climbed ≥2; Perfect when `pts === 5000`.
  - `awardCounts skips Lost Tourist and counts ties`: two pids tied for Sharpshooter each get 1; Lost Tourist pid gets 0 from it.
  - `isBetter`: `isBetter('close', 1, 2) === true`, `isBetter('margin', 1, 2) === false`, `isBetter('fast', 5, 5) === false`, `isBetter('margin', 1, null) === true`.
  - `pickTop tie keeps earliest`: `[{pid:'a',v:5,at:100},{pid:'b',v:5,at:50}]` for `margin` → only `b`; same `at` → both.
  - `topChanges tie keeps old holder`: `topChanges('close', {v: 0.04}, {B: {v: 0.04}}) === null`; `{B:{v:0.03}}` → `{v: 0.03, pids: ['B']}`; `oldTop` null → new top.

- [ ] **Step 2: Run** `cd tests && node test-hof.js`. Expected: crash `Cannot find module '../lib/hof.js'`.

- [ ] **Step 3: Implement `lib/hof.js`** with the exports above. Place rule copied from the page: place = 1 + players with strictly higher total; standings after round 1 use round 0 points only. Quick Draw average uses only guesses with `lat != null`, finite `km` and numeric `t` (same as `liveAwards` in `geo-clue.html`). Header comment like `lib/ranks.js`.

- [ ] **Step 4: Run** `cd tests && node test-hof.js`. Expected: every line PASS, exit 0.

- [ ] **Step 5: Commit** `git add lib/hof.js tests/test-hof.js && git commit -m "Hall of Fame: pure record maths"`

---

### Task 2: Server records in `awardGame`

**Files:**
- Modify: `api/room.js:51-102` (`awardGame`), header comment lines 1-25
- Test: `tests/smoke-ranks-room.js`

**Interfaces:**
- Consumes: Task 1 `gameStats`, `awardCounts`, `topChanges`, `pickTop`, `isBetter`, `BEST_IDS`, `LOWER_BETTER`.
- Produces: `room.ranked` gains
  - `awards: [{icon, title, names, detail, counts}]` (names from the room players, by pid; Perfect with mixed counts uses `"Name ×n"` names like the page does),
  - `records: [{id, names, v, where?}]` new tops this game (empty array when none).
  Old `ranked` without these fields stays valid.

- [ ] **Step 1: Extend the fake Redis** in `tests/smoke-ranks-room.js`: add `ZRANGE` and `ZREVRANGE` with `WITHSCORES` (copy the `zsorted` helper style from `tests/smoke-board.js`; `ZRANGE` ascending).

- [ ] **Step 2: Write failing checks** (new section `--- hall of fame ---`). Let `playGame` accept per-player `km` and `t` arrays and stub `Date.now` per guess so stored `t` is controlled. Checks:
  - "first game sets every record": after one counted game, `gc:rk:games` has 4 pids at 1; `gc:rk:hof:close` has every pid that placed a pin; `roomOf(code).ranked.records` lists `close`, `fast` (if any 4000+), `margin`, and `comeback` when someone climbed 2+.
  - "detail saved": `JSON.parse(gc:rk:hofd:close[A])` has `v`, `at`, `name: 'Alice'`, `where`.
  - "personal best only improves": a second game where Alice is farther keeps her `close` value; a closer one lowers it.
  - "tie later keeps holder": a second game where Bob equals Alice's closest → `ranked.records` has no `close`; `pickTop` over stored details still gives Alice.
  - "awards counted, Lost Tourist not": `gc:rk:awards` per pid equals `awardCounts` of `ranked.awards`; farthest-guess pid gets nothing from Lost Tourist.
  - "uncounted game writes nothing": 3-player game leaves `gc:rk:hof:*`, `gc:rk:games`, `gc:rk:awards` untouched.
  - "double next counts once": existing double-`next` test also leaves `gc:rk:games` at +1.
  - "two tabs use best tab": existing two-tabs test; the weaker tab's closer guess is **not** used.
  - Print command count for one counted game and check it rose by ≤ 15 over the current count.

- [ ] **Step 3: Run** `cd tests && node smoke-ranks-room.js`. Expected: new checks FAIL, old ones PASS.

- [ ] **Step 4: Implement in `awardGame`:** keep `best[pid]` but also remember the winning `sid`; build `players` for `gameStats` from that sid's guesses (`data.guesses['r:sid']`). Before the write batch, read in the same pipeline as the existing `ZMSCORE`/`HMGET`: for each `BEST_IDS` id `ZMSCORE gc:rk:hof:<id> ...pids` and the current top (`ZRANGE ... 0 9 WITHSCORES` for lower-better, `ZREVRANGE` otherwise) + `HMGET gc:rk:hofd:<id>` for those top pids (second read), then `pickTop` to get `oldTop`. Write `ZADD` + `HSET` detail only where `isBetter(id, new, stored)`; `ZINCRBY gc:rk:games 1 pid` per pid; `ZINCRBY gc:rk:awards n pid` for `awardCounts`. `at = Date.now()` once per game. Fill `ranked.awards` and `ranked.records`.

- [ ] **Step 5: Run** `cd tests && node smoke-ranks-room.js && node smoke-room-games.js && node smoke-multiplayer.js`. Expected: all PASS.

- [ ] **Step 6: Commit** `git commit -am "Hall of Fame: record bests, counts and awards when a Live game is ranked"` (plus the test file).

---

### Task 3: Board API

**Files:**
- Modify: `api/board.js:123-148` (`readLive`), router at 160-164, header comment
- Test: `tests/smoke-board.js`

**Interfaces:**
- Consumes: keys from the table above; Task 1 `pickTop`, `IDS`, `LOWER_BETTER`.
- Produces:
  - `GET /api/board?live=1&pid=PID` → `{ crown: {names, at}|null, people: [{name, rp, stars, crown, me}], hof: { <id>: [{name, v, at?, where?}] }, mine: {pts, stars, crown} }`. `people` sorted by `rp` desc, then `stars` desc; max 100. `hof[id]` = holders (empty array when not set). For `games`/`awards` holders are everyone tied on the top count, `name` from `gc:rk:names`.
  - `GET /api/board?live=1&hof=ID&pid=PID` → `{ id, list: [{rank, name, v, at?, where?, me}] }`, every pid once, best first (ties by `at`), max 100. Unknown `ID` → 400 `{error:'Unknown record'}`.
  - No pids in any response.

- [ ] **Step 1: Write failing checks** in `tests/smoke-board.js` Live section (seed the fake db directly): shape above; `people` order; `me: true` only on the caller; holder for `close` is the lower value; tie → earlier `at`; empty db → every `hof[id]` `[]`, `people` `[]`; `?hof=close` lists all in ascending km with ranks 1..n; `?hof=nope` → 400; home live GET command count ≤ 16, `?hof=` ≤ 4. Delete the old week/month/all live checks.

- [ ] **Step 2: Run** `cd tests && node smoke-board.js`. Expected: new live checks FAIL.

- [ ] **Step 3: Implement `readLive(pid)` and `readHof(id, pid)`** in `api/board.js`. Two pipeline round trips for `readLive` (ranges + crown, then names/stars/details). Leave the daily `read`/`submit` code in place, unused by the page.

- [ ] **Step 4: Run** `cd tests && node smoke-board.js`. Expected: API section all PASS (page section fixed in Task 4).

- [ ] **Step 5: Commit** `git commit -am "Board API: Live office standings + Hall of Fame lists"`

---

### Task 4: Home board on the page

**Files:**
- Modify: `geo-clue.html` board code (~1095-1204: `submitBoard`, `finalBoardLine`, `loadLive`, `loadBoard`, `renderBoard`, `#hBoard` click), daily final screen line 952 (`#lbLine`), board CSS, help text (~1061)
- Test: `tests/smoke-ranks-page.js`, `tests/smoke-board.js` (page section)

**Interfaces:**
- Consumes: Task 3 responses. Existing `rankOf`, `badgeSvg`, `starsText`, `stepDots`, `renderRankCard`, `esc`, `fmtDist`.
- Produces: `renderBoard()` (layout B), `openHofList(id)` (fetch + render the tap list), `HOF_INFO = {id: {icon, title, fmt(v)}}`:
  - games 🎮 "Most games" `n games`; close 🎯 "Closest guess" `fmtDist(v)` + where; fast ⚡ "Fastest guess" `(v/1000).toFixed(1) s`; margin 💥 "Biggest win margin" `v.toLocaleString() pts`; comeback 📈 "Biggest comeback" `up v places`; awards 🏅 "Most awards" `n awards`.

- [ ] **Step 1: Write failing page checks** (fake `fetch` returning the Task 3 shapes):
  - title text "🏆 Office Standings"; no `button[data-k]` (Daily/Live) and no Week/Month tabs.
  - crown card shows the crown name(s) and the holder's rank name; shared win lists both names.
  - people grouped: tier headings in ladder order high→low, only tiers with people; own row has class `me` and "N pts to next step" (text matches `renderRankCard`).
  - Hall of Fame shows six cells in `IDS` order; empty one says "Not set yet".
  - clicking a record cell fetches `?live=1&hof=<id>` and shows every row, own row marked; a second click closes it.
  - "board unavailable": fetch fails → "Leaderboard unavailable", no page errors.
  - "visitor with no games": `people` without `me` → board renders, no own row, no errors.
  - finishing a daily makes **no** POST to `api/board`, and the final daily screen has no `#lbLine` name prompt.
  - home visit makes exactly one `api/board` GET (`live=1`).

- [ ] **Step 2: Run** `cd tests && node smoke-ranks-page.js && node smoke-board.js`. Expected: new checks FAIL.

- [ ] **Step 3: Implement.** Remove `submitBoard`, `finalBoardLine`, `boardKind`/`gc:lbkind`, daily `loadBoard` fetch (keep the function name as the home entry point calling `loadLive`), the `#hbName` prompt and the `#lbLine` slot. Validate the new response with `j && Array.isArray(j.people) && j.hof`. Keep the 60 s reuse (`liveAt`). Help: replace daily-leaderboard text with a short Hall of Fame paragraph (six records, 4+ player Live games, tap to see everyone's best).

- [ ] **Step 4: Run** `cd tests && node smoke-ranks-page.js && node smoke-board.js && node smoke-single.js`. Expected: all PASS (the known pre-existing `playDaily` crash in `smoke-board.js` page section may stay; note it if so).

- [ ] **Step 5: Commit** `git commit -am "Geo Clue home: Live-only Office Standings with Hall of Fame"`

---

### Task 5: Final screen uses server awards + new-record banner

**Files:**
- Modify: `geo-clue.html` `showLiveFinal` (~1716-1757)
- Test: `tests/smoke-ranks-page.js`

**Interfaces:**
- Consumes: Task 2 `room.ranked.awards`, `room.ranked.records`; `HOF_INFO` from Task 4; existing `liveAwards(d)`.

- [ ] **Step 1: Write failing checks:**
  - counted game: awards section lists exactly `ranked.awards` (Lost Tourist included, shown as today), not `liveAwards`.
  - uncounted game (`ranked.skip === 'players'`) or old `ranked` without `awards`: falls back to `liveAwards(d)`.
  - `ranked.records` `[{id:'close', names:['Priya'], v:0.042, where:'Kyoto'}]` → a line "🏆 New record: Closest guess · Priya · 42 m · Kyoto" above the awards; none when empty.
  - "Copy results" text includes the shown awards and new-record lines.

- [ ] **Step 2: Run** `cd tests && node smoke-ranks-page.js`. Expected: new checks FAIL.

- [ ] **Step 3: Implement** in `showLiveFinal`: `const awards = rk && Array.isArray(rk.awards) ? rk.awards : liveAwards(d)`; records block built with `HOF_INFO[id]`, all text escaped.

- [ ] **Step 4: Run** `cd tests && node smoke-ranks-page.js && node smoke-chat.js && node smoke-multiplayer.js`. Expected: all PASS.

- [ ] **Step 5: Commit** `git commit -am "Live final screen: counted awards + new record banner"`

---

### Task 6: Docs and full test pass

**Files:**
- Modify: `CLAUDE.md` (file table: add `lib/hof.js`; replace "Geo Clue leaderboard" section with the Office Standings + Hall of Fame; Live ranks Redis keys add `gc:rk:hof:*`, `gc:rk:hofd:*`, `gc:rk:games`, `gc:rk:awards`; cost notes: home visit = one Live GET ~16, record tap ~3, counted game award ~+15; Testing list add `node test-hof.js`)

- [ ] **Step 1: Update `CLAUDE.md`** as listed.
- [ ] **Step 2: Syntax check** `node -e "new Function(require('fs').readFileSync('geo-clue.html','utf8').match(/<script>([\s\S]*)<\/script>/)[1])"`. Expected: no output.
- [ ] **Step 3: Run every test** in `tests/` listed in `CLAUDE.md`. Expected: all PASS except the documented pre-existing `smoke-board.js` `playDaily` crash, if still present.
- [ ] **Step 4: Commit** `git commit -am "Docs: Office Standings + Hall of Fame"`
