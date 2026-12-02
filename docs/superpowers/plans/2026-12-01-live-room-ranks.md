# Geo Clue Live Room Ranks Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give Geo Clue live rooms lasting ranks (10-rank travel ladder), title stars, an office-wide crown, end-of-game awards, a Live leaderboard, and host hand-off.

**Architecture:** Pure ladder/scoring math lives in a new `lib/ranks.js` (required by the Vercel functions). `api/room.js` awards points/stars/crown once when a Geo Clue room reaches `final`, and hands the host role to a live player if the host goes quiet. `api/board.js` gains Live lists and badge data. `geo-clue.html` keeps a copy of the ladder table (a test checks it matches), draws badges as inline SVG, and shows ranks, awards and the Live board.

**Tech Stack:** Vanilla JS in one HTML file, Vercel Node functions, Upstash Redis REST pipeline, jsdom smoke tests (`tests/`, PASS/FAIL style like `tests/smoke-board.js`).

**Spec:** `docs/superpowers/specs/2026-12-01-live-room-ranks-design.md`

## Global Constraints

- No build step, no framework. `geo-clue.html` stays one self-contained file; badge art is inline SVG strings, no image files.
- Only Geo Clue rooms (`room.settings.game === 'geo'`) affect ranks, stars, crown or the Live board. Name That Team / Hometown Heroes untouched.
- A game counts only with **4 or more different devices** (`pid`) that made at least one guess. `MIN_PLAYERS = 4`.
- Points: winner +3, rest of top half (places 2…floor(n/2)) +1, bottom quarter (places > n − floor(n/4)) −1, others 0. Ties share the better place.
- Floor: points never go below the start of the current rank (129 on Globetrotter's final climb).
- Ladder (name, points per step, points to reach): Tourist 3/0 · Backpacker 3/9 · Hiker 4/18 · Wayfinder 4/30 · Navigator 5/42 · Cartographer 5/57 · Explorer 6/72 · Pathfinder 6/90 · Globetrotter 7/108 (final climb 129→159) · Satellite —/159.
- Stars: one per counted win (tied winners each get one). Display: one 🏆 per 5 stars then ⭐ for the rest.
- Colours: navy `#001628`, ice blue `#99D9D9`, red `#E9072B`, muted rim `#5f93a3`, tier-1 fill `#0d2a40`.
- Identity = device id `gc:pid` (existing `pid()` in `geo-clue.html`). Per-tab `sessId()` stays the room player id.
- Redis keys: `gc:rk:pts` zset pid→points, `gc:rk:stars` hash pid→stars, `gc:rk:names` hash pid→name, `gc:rk:crown` string JSON `{pids,names,at}`, `gc:rk:w:MONDAY` / `gc:rk:m:YYYY-MM` zsets pid→`wins*10000 + periodPoints` (expire 70 / 400 days like the daily board), `gc:room:CODE:r` one-time award lock.
- Keep Upstash cost low: room `get` adds one pipeline of ≤3 commands; host check-in writes at most every 10 s.
- Never commit keys. Commit after each task on this branch; do not push.

## Review Focus

1. **Two tabs from one device in the same room** → that device counts once toward the 4 and is scored once (its best total). Test in Task 2.
2. **`next` sent twice / two pages racing at the last round** → points, stars and crown awarded exactly once. Test in Task 2.
3. **An old cached page joins without `pid`** → that player doesn't count and gets nothing; no crash; others still scored. Test in Task 2.
4. **Guesses with no `t` (made before this ships) or no-guess rounds** → Quick Draw / Lost Tourist skip them instead of showing NaN. Test in Task 6.
5. **Very first visit when no `gc:rk:*` keys exist** → Live board shows empty lists and the "Your rank" card shows Tourist with 0 points, no NaN/undefined. Test in Task 4 and Task 5.

---

### Task 1: Ladder and scoring math (`lib/ranks.js`)

**Files:**
- Create: `lib/ranks.js`
- Test: `tests/test-ranks.js`

**Interfaces:**
- Produces (CommonJS exports):
  - `LADDER`: array of 10 `{ name: string, step: number|null, start: number }` (values from Global Constraints; Satellite `step: null`).
  - `FINAL_CLIMB = 129`, `TOP = 159`, `MIN_PLAYERS = 4`.
  - `rankOf(pts: number) → { i: 0..9, name, step: 0|1|2|3, into: number, cost: number|null, toNext: number|null, floor: number }` — `step` 3 = Globetrotter final climb; `into` = points into the current step; `cost` = this step's size (30 on the final climb, null for Satellite); `toNext` = points to the next step (null for Satellite).
  - `floorOf(pts) → number` = `rankOf(pts).floor`.
  - `placePoints(list: Array<{ pid, tot }>) → Array<{ pid, tot, place, delta, win }>` sorted best first; `place = 1 + count of strictly higher tot`.
  - `applyDelta(before: number, delta: number) → number` = `Math.max(before + delta, floorOf(before))`.
  - `weekScore(wins, pts) → wins*10000 + pts`; `splitWeek(score) → { wins: Math.round(score/10000), pts: score - wins*10000 }`.
  - `starsText(n) → '🏆'.repeat(Math.floor(n/5)) + '⭐'.repeat(n%5)`.
  - `weekKey(date 'YYYY-MM-DD') → Monday 'YYYY-MM-DD'` and `iso(d)` (moved here from `api/board.js`, which then imports them).

- [ ] **Step 1: Write the failing test** `tests/test-ranks.js` (same `check()` PASS/FAIL helper and exit code as `tests/smoke-board.js`):

```js
const R = require('../lib/ranks.js');
check('10 ranks', R.LADDER.length === 10);
check('starts', JSON.stringify(R.LADDER.map(r => r.start)) === '[0,9,18,30,42,57,72,90,108,159]');
check('rankOf(0) Tourist step 0', R.rankOf(0).name === 'Tourist' && R.rankOf(0).step === 0 && R.rankOf(0).toNext === 3);
check('rankOf(8) Tourist step 2, 1 to go', R.rankOf(8).step === 2 && R.rankOf(8).toNext === 1);
check('rankOf(9) Backpacker', R.rankOf(9).name === 'Backpacker' && R.rankOf(9).floor === 9);
check('rankOf(130) final climb', R.rankOf(130).name === 'Globetrotter' && R.rankOf(130).step === 3 && R.rankOf(130).floor === 129 && R.rankOf(130).toNext === 29);
check('rankOf(159) Satellite', R.rankOf(159).name === 'Satellite' && R.rankOf(159).toNext === null);
check('rankOf(500) Satellite', R.rankOf(500).i === 9);
const p4 = R.placePoints([{ pid: 'a', tot: 9 }, { pid: 'b', tot: 20 }, { pid: 'c', tot: 5 }, { pid: 'd', tot: 15 }]);
check('4 players +3 +1 0 -1', p4.map(x => x.pid + x.delta).join() === 'b3,d1,a0,c-1');
const p6 = R.placePoints([1, 2, 3, 4, 5, 6].map(t => ({ pid: 'p' + t, tot: t })));
check('6 players', p6.map(x => x.delta).join() === '3,1,1,0,0,-1');
const p8 = R.placePoints([1, 2, 3, 4, 5, 6, 7, 8].map(t => ({ pid: 'p' + t, tot: t })));
check('8 players', p8.map(x => x.delta).join() === '3,1,1,1,0,0,-1,-1');
const tie = R.placePoints([{ pid: 'a', tot: 10 }, { pid: 'b', tot: 10 }, { pid: 'c', tot: 5 }, { pid: 'd', tot: 1 }]);
check('tied winners both +3 and win', tie.filter(x => x.win && x.delta === 3).length === 2);
check('floor holds at rank start', R.applyDelta(9, -1) === 9 && R.applyDelta(10, -1) === 9 && R.applyDelta(0, -1) === 0);
check('final climb floor', R.applyDelta(129, -1) === 129);
check('week score round trip', JSON.stringify(R.splitWeek(R.weekScore(2, -3))) === '{"wins":2,"pts":-3}');
check('starsText(7)', R.starsText(7) === '🏆⭐⭐');
check('weekKey', R.weekKey('2026-12-03') === '2026-11-30');
```

- [ ] **Step 2: Run it** — `cd tests && node test-ranks.js` → crashes with "Cannot find module '../lib/ranks.js'".
- [ ] **Step 3: Implement `lib/ranks.js`** with the exports above. Move `iso`, `parseDate`, `weekKey` out of `api/board.js` into it; `api/board.js` does `const { weekKey, iso } = require('../lib/ranks.js')` and keeps `board.weekKey` exported for `smoke-board.js`.
- [ ] **Step 4: Run** `node test-ranks.js` → `ALL CHECKS PASSED`; `node smoke-board.js` → `ALL CHECKS PASSED`.
- [ ] **Step 5: Commit** `git add lib/ranks.js api/board.js tests/test-ranks.js && git commit -m "Ranks: ladder and scoring math in lib/ranks.js"`

---

### Task 2: Award ranks when a Geo Clue room finishes (`api/room.js`)

**Files:**
- Modify: `api/room.js` (`create` ~line 51, `join` ~79, `guess` ~93, `get` ~77, `next` ~121)
- Modify: `geo-clue.html` — `api()` body adds `pid: pid()` (so create/join send it)
- Test: `tests/smoke-ranks-room.js` (fake Upstash copied from `smoke-board.js`, plus `GET`, `SET` with `NX`, `HGETALL`, `ZMSCORE`)

**Interfaces:**
- Consumes: `placePoints`, `applyDelta`, `weekScore`, `weekKey`, `iso`, `MIN_PLAYERS` from Task 1.
- Produces:
  - Player JSON in `gc:room:CODE:p` gains `pid` (string, `/^[a-z0-9]{16}$/`, else omitted).
  - Guess JSON gains `t` = ms from `room.startedAt` to the guess (server clock).
  - `room.ranked` (set in the same save that sets `state = 'final'`, Geo rooms only):
    `{ skip: 'players', n }` or `{ n, res: { [pid]: { name, place, delta, before, after, win, stars } }, sids: { [sessId]: pid } }`.
  - `get` response gains `ranks: { [pid]: { pts, stars } }` for the room's pids and `crown: { pids, names, at } | null`.

- [ ] **Step 1: Write failing tests** in `tests/smoke-ranks-room.js`, calling the handler directly like `smoke-multiplayer.js`'s `callApi`:
  - `counted 4-player game`: create + 3 joins with distinct pids, start, each guesses 5 rounds with pts 4000/3000/2000/1000 per round, host `next` ×5 → `room.ranked.n === 4`; `gc:rk:pts` = `{A:3, B:1, C:0, D:0}` (D floored at 0); `gc:rk:stars.A === 1`; crown pids `['A']`; week zset A = `weekScore(1,3)`.
  - `3 players don't count`: same with 3 → `room.ranked.skip === 'players'`, no `gc:rk:pts` writes.
  - `double next`: send `next` twice more after final → A's points still 3, stars still 1.
  - `two tabs one device`: 4 sessIds where two share pid X plus 2 others → `ranked.skip === 'players'` (only 3 devices).
  - `no pid`: 4 players, one without pid → skip (3 devices); no crash.
  - `non-guesser ignored`: 5 joined, 4 guessed → `ranked.n === 4`, the 5th pid absent from `res`.
  - `ntt room`: `settings.game:'ntt'` with 4 players → no `ranked`, no `gc:rk:*` keys.
  - `get returns ranks + crown`: after the counted game, `get` → `ranks.A.pts === 3`, `ranks.A.stars === 1`, `crown.names[0]` = A's name.
  - `guess has t`: stored guess JSON has numeric `t >= 0`.
- [ ] **Step 2: Run** `node smoke-ranks-room.js` → FAIL lines.
- [ ] **Step 3: Implement** in `api/room.js`:
  - `create`/`join`: store `pid` when it matches `/^[a-z0-9]{16}$/`.
  - `guess`: add `t: Date.now() - room.startedAt`.
  - `async function awardGame(room, data)`: only if `room.settings.game === 'geo'`. Build one entry per pid among players with `pid` and ≥1 guess (tot = sum of pts; same pid twice → keep higher tot and that tab's name). If fewer than `MIN_PLAYERS`, set `room.ranked = { skip: 'players', n }`. Else take the lock `SET gc:room:CODE:r 1 NX EX TTL`; if not new, return. Read `ZMSCORE gc:rk:pts …pids` and `HMGET gc:rk:stars …pids`, run `placePoints`, `applyDelta`, then one pipeline: `ZADD gc:rk:pts after pid` each, `HINCRBY gc:rk:stars pid 1` per winner, `HSET gc:rk:names pid name`, `SET gc:rk:crown JSON`, `ZINCRBY` week/month keys by `weekScore(win?1:0, delta)` with `EXPIRE` 70/400 days (week/month from the server's UTC date). Set `room.ranked` as in Interfaces.
  - `next`: if `room.state` is already `final`, return ok without saving. When moving to `final`, `await awardGame(room, data)` before `saveRoom`.
  - `get`: if the room has pids, add one pipeline `ZMSCORE gc:rk:pts …`, `HMGET gc:rk:stars …`, `GET gc:rk:crown`; return `ranks` and `crown`.
  - `geo-clue.html` `api()`: add `pid: pid()` to the body.
- [ ] **Step 4: Run** `node smoke-ranks-room.js` → `ALL CHECKS PASSED`; also `node smoke-multiplayer.js`, `node smoke-room-games.js`, `node smoke-live-timer.js`, `node smoke-chat.js` still behave as before.
- [ ] **Step 5: Commit** `git commit -am "Live rooms: award rank points, stars and crown when a Geo Clue game ends"` (add the new test file).

---

### Task 3: Host hand-off (`api/room.js` + `geo-clue.html`)

**Files:**
- Modify: `api/room.js` (`create`, `get`)
- Modify: `geo-clue.html` (`pollRoom`)
- Test: `tests/smoke-ranks-room.js` (new section `--- host hand-off ---`)

**Interfaces:**
- Produces: `room.hostSeen` (ms). `HOST_SEEN_EVERY = 10000`, `HOST_GONE = 30000`.

- [ ] **Step 1: Write failing tests** (fake the clock with a `Date.now` override):
  - `host check-in`: host `get` at t0 and t0+5s → one room save; at t0+11s → `hostSeen` updated.
  - `takeover in play`: host silent 31 s; player B guessed this round → B's `get` makes `hostId === B`; B can then send `next`.
  - `no takeover by idle player`: player C never guessed in the current or previous round → C's `get` does not change host.
  - `takeover in lobby`: host silent 31 s in lobby → any joined player's `get` takes host and can `start`.
  - `counted after takeover`: 4-player game where host vanishes after round 5 guesses; B takes over and sends `next` → `room.ranked.n === 4`.
- [ ] **Step 2: Run** → FAIL lines.
- [ ] **Step 3: Implement**: `create` sets `hostSeen: Date.now()`. In `get` (when `id` given and state is `lobby` or `play`): if `id === hostId` and `now - (room.hostSeen||0) > HOST_SEEN_EVERY` → set and save. Else if `now - (room.hostSeen||0) > HOST_GONE` and the caller is a player who (lobby) is joined, or (play) has a guess for `room.round` or `room.round - 1` → `room.hostId = id; room.hostSeen = now;` save, return the updated room. Page: in `pollRoom`, remember `live.wasHost`; when `isHost()` turns true after being false and the game isn't in lobby-just-created, `toast("You're the host now")`, and reset `live.resultSig`/`live.lobbySig` so host buttons render.
- [ ] **Step 4: Run** `node smoke-ranks-room.js` and `node smoke-multiplayer.js` → pass.
- [ ] **Step 5: Commit** `git commit -am "Live rooms: hand the host role to an active player if the host goes quiet"`

---

### Task 4: Live board and badge data (`api/board.js`)

**Files:**
- Modify: `api/board.js` (`read`, handler)
- Test: `tests/smoke-board.js` (new `--- live board ---` section; add `ZMSCORE` and `GET` to its fake)

**Interfaces:**
- Consumes: `splitWeek`, `weekKey` from Task 1.
- Produces:
  - `GET ?live=1&pid=&d=` → `{ week: {key, top, me}, month: {key, top, me}, all: {top, me}, mine: { pts, stars, crown: bool } }`. Week/month `top` entries `{ name, rank, wins, pts, rp, stars, crown }`; all-time entries `{ name, rank, score: rp, rp, stars, crown }`. `me` same shape or null. Top 10 like the daily board.
  - Daily GET entries (and `me`) also gain `rp`, `stars`, `crown` (bool).
  - Internal `decorate(pids) → { [pid]: { rp, stars, crown } }` via one pipeline: `ZMSCORE gc:rk:pts`, `HMGET gc:rk:stars`, `GET gc:rk:crown`.

- [ ] **Step 1: Write failing tests**: empty db → `?live=1` returns empty `top` arrays, `mine.pts === 0`, `mine.stars === 0`, `mine.crown === false`; seed `gc:rk:*` (A 34 pts 3 stars crown, B 27/2, C 12/1; week zset A `weekScore(2,5)`, B `weekScore(2,7)`, C `weekScore(0,-1)`) → week order B, A, C (B wins the tie on points), `top[1].wins === 2`, all-time order A, B, C, `top[0].crown === true`; `me` for C present; daily GET entry for a pid with rank points has `rp` and `stars`.
- [ ] **Step 2: Run** `node smoke-board.js` → FAIL lines.
- [ ] **Step 3: Implement** `readLive(pid, d)` (use the same `boardDay(d)` for week/month keys) and `decorate`; route `q.live` to it; add decoration to `read`. Names from `gc:rk:names`.
- [ ] **Step 4: Run** `node smoke-board.js` → `ALL CHECKS PASSED`.
- [ ] **Step 5: Commit** `git commit -am "Leaderboard: Live lists and rank badge data"`

---

### Task 5: Badges and "Your rank" card (`geo-clue.html`)

**Files:**
- Modify: `geo-clue.html` (new `// ---------- ranks ----------` section after the leaderboard section; CSS for `.badge`, `.rankCard`, `.dots`, `.flipIn`, `.blink`; `#hRank` div above `#hBoard` in `#home`)
- Test: `tests/smoke-ranks-page.js` (jsdom page tests, browser factory like `smoke-board.js`)

**Interfaces:**
- Produces (page globals):
  - `LADDER`, `rankOf(pts)`, `starsText(n)` — same values/behaviour as `lib/ranks.js`.
  - `badgeSvg(i: 0..9, size: number) → string` (SVG, `viewBox="-50 -50 100 100"`, class `badge`; Satellite's red light has class `blink`).
  - `rankTag({ rp, stars, crown }, size = 18) → string` HTML: `👑` if crown, badge, then `starsText(stars)`.
  - `stepDots(r) → string`: 3 dots lit up to `r.step` (all lit plus a thin bar on the final climb; none for Satellite).
  - `renderRankCard(mine: { pts, stars, crown })` fills `#hRank`: big badge (64px), rank name, dots, "N pts to next step", stars, crown.
- Badge art (fixed by the approved design): shield `M-38,-44 L38,-44 L38,6 Q38,36 0,50 Q-38,36 -38,6 Z`; inner rim `M-31,-37 L31,-37 L31,5 Q31,29 0,42 Q-31,29 -31,5 Z`. Tier 1 (i 0–2): fill `#0d2a40`, stroke `#5f93a3` 1.5, no inner rim. Tier 2 (3–5): fill `#001628`, stroke `#99D9D9` 2.5, inner rim `#99D9D9` 1. Tier 3 (6–8): fill `#001628`, stroke `#99D9D9` 3, inner rim `#E9072B` 2. Satellite: circle r46 fill `#001628` stroke `#E9072B` 3, inner circle r40 `#99D9D9` 1.5. Icons (ice `#99D9D9`, stroke 3 round, `.f` = filled ice):

```js
const BADGE_ICONS = [
 '<rect x="-22" y="-14" width="44" height="30" rx="4"/><path d="M-8,-14 L-5,-20 L5,-20 L8,-14"/><circle cx="0" cy="1" r="9"/><circle class="f" cx="14" cy="-8" r="2"/>',
 '<path d="M-16,24 L-16,-8 Q-16,-22 0,-22 Q16,-22 16,-8 L16,24 Z M-16,-4 Q0,6 16,-4 M-5,-22 Q0,-30 5,-22"/><rect x="-9" y="8" width="18" height="11" rx="2"/>',
 '<path d="M-26,22 L-8,-12 L2,4 L10,-20 L28,22 Z"/><path class="f" d="M10,-20 L4,-8 L10,-11 L15,-8 Z"/><path stroke-width="2.5" stroke-dasharray="1 5" d="M-2,20 Q6,12 0,6 Q-6,0 6,-6"/>',
 '<path d="M0,-28 L0,26 M-10,26 L10,26"/><path stroke-width="2.5" d="M2,-20 L20,-20 L26,-14 L20,-8 L2,-8 Z M-2,-4 L-20,-4 L-26,2 L-20,8 L-2,8 Z"/>',
 '<circle cx="0" cy="-2" r="17" stroke-width="1.5"/><path class="f" d="M0,-28 L5,-7 L26,-2 L5,3 L0,24 L-5,3 L-26,-2 L-5,-7 Z"/>',
 '<path stroke-width="2.5" d="M-26,-14 L-10,-20 L8,-14 L26,-20 L26,18 L8,24 L-10,18 L-26,24 Z"/><path stroke-width="1.2" d="M-10,-20 L-10,18 M8,-14 L8,24"/><path stroke-width="2" stroke-dasharray="1 4" d="M-19,12 Q-8,2 4,6 Q12,8 16,0"/><path class="f" d="M16,4 Q9,-4 9,-8 A7,7 0 1 1 23,-8 Q23,-4 16,4 Z"/><circle fill="#001628" stroke="none" cx="16" cy="-8" r="2.5"/>',
 '<path stroke-linecap="butt" stroke-width="6" d="M-22,22 L-10,10"/><path stroke-linecap="butt" stroke-width="9" d="M-8,8 L6,-6"/><path stroke-linecap="butt" stroke-width="12" d="M8,-8 L18,-18"/><path stroke="#E9072B" stroke-width="2" d="M-24,-22 L-24,-12 M-29,-17 L-19,-17"/>',
 '<circle class="f" cx="-22" cy="22" r="4"/><path stroke-width="3.5" stroke-dasharray="1 7" d="M-22,22 Q-24,4 -8,6 Q8,8 6,-8 Q4,-18 12,-20"/><path stroke="#E9072B" stroke-width="3.5" d="M14,-28 L26,-16 M26,-28 L14,-16"/>',
 '<circle cx="0" cy="4" r="20"/><ellipse stroke-width="2" cx="0" cy="4" rx="9" ry="20"/><path stroke-width="2" d="M-20,4 L20,4 M-16,-7 Q0,-3 16,-7 M-16,15 Q0,11 16,15"/><circle fill="#E9072B" stroke="none" cx="-12" cy="-26" r="3"/><circle fill="#E9072B" stroke="none" cx="0" cy="-30" r="3"/><circle fill="#E9072B" stroke="none" cx="12" cy="-26" r="3"/>',
 '<ellipse stroke-width="1.2" stroke-dasharray="3 4" cx="0" cy="4" rx="34" ry="12" transform="rotate(-15 0 4)"/><g transform="rotate(-30)"><rect class="f" x="-7" y="-9" width="14" height="18" rx="2"/><rect stroke-width="2" x="-30" y="-6" width="19" height="12"/><rect stroke-width="2" x="11" y="-6" width="19" height="12"/><path stroke-width="1.5" d="M-20.5,-6 L-20.5,6 M20.5,-6 L20.5,6 M-11,0 L-7,0 M7,0 L11,0 M-5,-9 Q0,-17 5,-9 M0,-13 L0,-19"/><circle class="blink" fill="#E9072B" stroke="none" cx="0" cy="-21" r="3"/></g>'
];
```
  (Icon group: `<g fill="none" stroke="#99D9D9" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">`; `.f { fill:#99D9D9; stroke:none }`. `.blink` animates opacity slowly; `.flipIn` is a short Y-axis flip used in Task 6.)

- [ ] **Step 1: Write failing tests** in `tests/smoke-ranks-page.js`: page `LADDER` deep-equals `require('../lib/ranks.js').LADDER`; page `rankOf(p)` matches lib for p in 0..200; `badgeSvg(i, 24)` for i 0..9 is a non-empty `<svg` string with no `undefined`/`NaN`; Satellite badge contains `blink`; `rankTag({rp:34, stars:7, crown:true})` contains `👑`, `🏆⭐⭐`, and Wayfinder's signpost path; home with the fake board returning `mine:{pts:0,stars:0,crown:false}` shows "Tourist" in `#hRank` and no "NaN"/"undefined".
- [ ] **Step 2: Run** `node smoke-ranks-page.js` → FAIL lines.
- [ ] **Step 3: Implement** the globals above; `renderHome()` calls `renderRankCard(liveMine)`, where `liveMine` comes from the Live board load in Task 7 (until then, default `{pts:0,stars:0,crown:false}`).
- [ ] **Step 4: Run** `node smoke-ranks-page.js` → pass; `node smoke-single.js` and `node smoke-board.js` → pass.
- [ ] **Step 5: Commit** `git commit -am "Geo Clue: rank badges and Your rank card"`

---

### Task 6: Badges in the room, rank change and awards on the final screen (`geo-clue.html`)

**Files:**
- Modify: `geo-clue.html` — `renderLobby`, `showLiveResult` (standings rows), `showLiveFinal`; new `liveAwards(d)`.
- Test: `tests/smoke-ranks-page.js` (new section driving a 4-player live room like `smoke-multiplayer.js`)

**Interfaces:**
- Consumes: `rankTag`, `rankOf`, `badgeSvg`, `starsText` (Task 5); `d.ranks`, `d.crown`, `d.players[id].pid`, `room.ranked`, guess `t` (Task 2).
- Produces: `liveAwards(d) → Array<{ icon, title, names: string[], detail: string }>` in this order, skipping any with nobody:
  - 🎯 Sharpshooter — smallest `km` among guesses with `lat != null`; detail = place (`round.desc || region`) + `fmtDist(km)`.
  - ⚡ Quick Draw — lowest average `t` over that player's guesses that have numeric `t` and `lat != null`; detail = `avg N s`.
  - 🧭 Lost Tourist — largest `km` among guesses with `lat != null`; detail = `fmtDist(km) off`.
  - 📈 Comeback Kid — most places climbed from `standings(d,0)` to `standings(d,4)`, only if ≥ 2; detail = `up N places`.
  - 💯 Perfect — anyone with a `pts === 5000` guess; detail = `N perfect round(s)`.
  - Ties: everyone tied is listed.

- [ ] **Step 1: Write failing tests**: 4 browsers with distinct `gc:pid`s play 5 rounds (offsets chosen so one player is far off and one is exact in a round); on the final screen of each: the winner row shows `+3` and `⭐`, last place shows `−1` (or `0` if floored — first game floors to 0, so expect `0` and no minus sign), `👑` beside the winner; a promoted player sees "Promoted to" only when `rankOf(after).i > rankOf(before).i` (seed the winner at 8 points → expects "Promoted to Backpacker"); 🎯/🧭/💯 lines appear with the right names; a 3-player room shows "Needs 4+ players to count toward ranks."; lobby rows contain an `<svg` badge; awards ignore a guess with no `t` (seed one) without "NaN".
- [ ] **Step 2: Run** → FAIL lines.
- [ ] **Step 3: Implement**:
  - Lobby + round-result standings: after each name add `rankTag` from `d.ranks[pid]` (`{rp: pts, stars}`) and `crown` if `d.crown.pids` includes the pid; players without pid get no badge.
  - Final: if `room.ranked.res`, each row shows the badge for `after`, the change (`+3`, `+1`, `0`, `−1`) and `+⭐` for winners; the viewer's own row: if their rank index rose, show a banner `Promoted to <name>` with the new badge (64px, class `flipIn`). If `room.ranked.skip`, show the one line "Needs 4+ players to count toward ranks." Then an "Awards" block listing `liveAwards(d)` as `icon title · names · detail`.
  - Because `showLiveFinal` draws once, read `room.ranked` from that same `d` (it is saved together with `state = 'final'`).
  - Copy results text adds the award lines.
- [ ] **Step 4: Run** `node smoke-ranks-page.js`, `node smoke-multiplayer.js`, `node smoke-chat.js` → pass.
- [ ] **Step 5: Commit** `git commit -am "Geo Clue live rooms: badges, rank change, promotion banner and awards"`

---

### Task 7: Daily | Live leaderboard switch (`geo-clue.html`)

**Files:**
- Modify: `geo-clue.html` — `loadBoard`, `renderBoard`, `#hBoard` click handler, `renderHome`
- Test: `tests/smoke-board.js` page section (or `smoke-ranks-page.js`)

**Interfaces:**
- Consumes: `GET api/board?live=1…` (Task 4), `rankTag`, `rankOf`, `stepDots`, `renderRankCard` (Task 5).
- Produces: `boardKind` (`'daily'|'live'`, saved in `localStorage` `gc:lbkind`); `liveData` cache with the same 60 s reuse rule as `boardData`; `liveMine` from `liveData.mine`.

- [ ] **Step 1: Write failing tests**: home shows a `Daily | Live` switch; clicking Live fetches `?live=1` once (a second click within 60 s does not refetch); Week rows read like `1. 👑 <badge> Sam ⭐⭐⭐ · 2 wins`; All-time rows show rank name, dots and `34 pts`; empty lists show "No live games yet."; daily rows now include badges when `rp` is present; reload remembers Live; `#hRank` shows the Live `mine` data.
- [ ] **Step 2: Run** → FAIL lines.
- [ ] **Step 3: Implement**: switch above the existing tabs; `loadBoard()` loads Daily as now and, on home render, also loads Live (it feeds the rank card; ~10 Redis commands, cached 60 s); `renderBoard()` draws whichever `boardKind` is picked; the existing "post your daily" prompt only shows on Daily.
- [ ] **Step 4: Run** `node smoke-board.js`, `node smoke-ranks-page.js`, `node smoke-single.js` → pass.
- [ ] **Step 5: Commit** `git commit -am "Geo Clue leaderboard: Daily | Live switch"`

---

### Task 7b: Ranks help section (`geo-clue.html`)

**Files:**
- Modify: `geo-clue.html` — `openHelp()` gains a "Live room ranks" section; the "Your rank" card gets a small "How ranks work" link that opens the help scrolled to that section.
- Test: `tests/smoke-ranks-page.js`

**Content (plain words, short):** what counts (Geo Clue live rooms, 4+ players who guess); points per finish (+3 / +1 / 0 / −1); you never drop below the start of your rank; a table of all 10 badges with name and points to reach; stars = wins, 5 stars = 🏆; 👑 = winner of the latest counted game; the 5 awards with one line each.

- [ ] **Step 1: Write failing tests**: help modal contains "Live room ranks", all 10 rank names, 10 `<svg` badges, "+3", "4 or more"; clicking the card link opens it.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → pass, plus `node smoke-single.js`.
- [ ] **Step 5: Commit** `git commit -am "Geo Clue: ranks help section"`

---

### Task 8: Docs and full check

**Files:**
- Modify: `CLAUDE.md` (file table: `lib/ranks.js`; Geo Clue multiplayer section: ranks, stars, crown, awards, host hand-off, `gc:rk:*` keys, cost note; Testing list: `test-ranks.js`, `smoke-ranks-room.js`, `smoke-ranks-page.js`)

- [ ] **Step 1: Update `CLAUDE.md`** with the facts above, in the file's existing short style.
- [ ] **Step 2: Syntax check** the page script: extract the `<script>` block and run `node --check` on it → no output.
- [ ] **Step 3: Run every test** in `tests/` (the 9 existing + 3 new) → each prints its normal output / `ALL CHECKS PASSED`.
- [ ] **Step 4: Commit** `git commit -am "Docs: live room ranks"`
