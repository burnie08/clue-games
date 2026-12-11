# Geo Clue: Live-only office board + Hall of Fame

## Why
In the office nobody plays the Geo Clue daily; people play Live rooms and care about ranks. When someone opens the
Geo Clue home page they should see, first, **who's on top right now and their rank**. A Hall of Fame adds
long-running bragging rights from Live games.

## Goals
- Replace the home-page leaderboard with a Live-only "Office Standings" board (layout B, picked by the owner).
- Add six Hall of Fame records, filled from Live games from now on.

## Non-goals
- No backfill. Room guesses expire after 6 h; past games are gone. Records start empty.
- The daily game itself stays playable. Only its leaderboard leaves the page.
- Name That Team / Hometown Heroes are untouched (ranks are Geo Clue only).
- No changes to how rank points, stars or the crown are earned.

## Anti-goals
- Records that can be farmed cheaply (e.g. 2 friends padding games played, a random click winning "fastest").
- A board that hides the crown holder or makes people hunt for their own rank.
- Noticeably more Upstash commands per home visit than today.

## Which games count
Exactly the games that already count for ranks: Geo Clue live room, reached the final screen, **4+ different devices
(pid) guessed** (`MIN_PLAYERS`). Each device counts once, using its best tab (same as `awardGame` in `api/room.js`).
Only that device's best tab's guesses are used for records.

## The six records
Stored when `awardGame` hands out rank points (inside the existing one-time lock, so a game is counted once).

| Record | What it measures | Notes |
|---|---|---|
| 🎮 Most games played | count of counted games per pid | zset `gc:rk:games` pid→count, `ZINCRBY` per game |
| 🎯 Closest guess | smallest `km` of any single guess | shows where (round `desc` or `region`) |
| ⚡ Fastest guess | smallest `t` (ms into round) of a guess with `pts ≥ 4000` | stops a 0.5 s random click winning |
| 💥 Biggest win margin | winner's total − 2nd place total | a tie for first = margin 0, never a record |
| 📈 Biggest comeback | places climbed from standings after round 1 to final | same place rule as the page: 1 + players strictly higher; needs 2+ places |
| 🏅 Most awards | running count of end-of-game awards per pid | zset `gc:rk:awards` pid→count |

**Everyone's personal best (owner's choice).** Each record keeps every counted player's own best, not just the holder.
The board shows the holder; tapping a record opens the full list: every player once, with their best, ranked.

Record holding rules:
- A personal best only changes when **beaten**. The holder is #1 of the list; on a tie the one who set it **first**
  stays on top (builder picks the tie-break encoding, e.g. compare stored `at`).
- Two players setting the same new top value in the same game share the top (both shown as holders).
- Storage (builder may adjust): per record a zset `gc:rk:hof:<id>` pid→value (`close`, `fast`, `margin`, `comeback`;
  for `close` / `fast` lower is better) plus a hash `gc:rk:hofd:<id>` pid→JSON `{v, at, where?}` for the details shown.
  "Most games" and "most awards" are zsets `gc:rk:games` / `gc:rk:awards` pid→count (`ZINCRBY`).
- Biggest margin belongs to the winner; biggest comeback to the climber. Only players who set one appear in those lists.

**Final screen (owner's choices):**
- The end-of-game awards shown are the **server's** list (by device, best tab, devices with a pid), sent back in
  `room.ranked`, so what people see is what gets counted. The page's own `liveAwards` stays only for games that
  don't count (under 4 devices), where nothing is saved anyway.
- When a game sets a new top of any record, the final screen says so, e.g. "🏆 New record: Closest guess, Priya, 42 m".
  `awardGame` returns the broken records in `room.ranked` (this changes the saved lock JSON; old games without it just show none).

Builder's own calls (accepted): ties at the top of games / awards show everyone tied; the crown card lists every
winner of a shared win; players with no pid are ignored for records; names are saved with each best as they were then.

Awards counted for 🏅 (server copy of the page's `liveAwards` rules, by device not tab): 🎯 Sharpshooter,
⚡ Quick Draw, 📈 Comeback Kid, 💯 Perfect (once per game however many perfect rounds). **🧭 Lost Tourist does not count**
(it's a joke award, not an achievement). Ties: everyone named gets one.

## The board (layout B)
Home page, where the leaderboard box is now. Title "🏆 Office Standings". No Daily/Live switch, no Week/Month tabs.

```
🏆 Office Standings
┌────────────────────────────────────────┐
│ [badge] 👑 Sam                          │  crown card: last counted winner(s),
│         Globetrotter · ⭐⭐⭐ · won last game │  their rank name, stars
└────────────────────────────────────────┘
GLOBETROTTER
  [b] 👑 Sam ⭐⭐⭐
EXPLORER
  [b] Priya ⭐⭐
NAVIGATOR
  [b] You ⭐            4 to next step     ← your row highlighted
  [b] Alex
HALL OF FAME
  🎮 Most games   Alex · 23      🎯 Closest   Priya · 42 m · Kyoto
  ⚡ Fastest      Alex · 3.1 s   💥 Margin    Sam · 6,120 pts
  📈 Comeback     Jordan · up 4  🏅 Awards    Priya · 17
```

- Everyone with a counted game, grouped under their rank name, highest rank first; inside a group by rank points, then stars.
- Each person: badge, crown if they hold it, name, stars. Own row marked and shows points to the next step (same text as the rank card).
- Empty record: "—, not set yet".
- Each record shows holder, number, date (small). Tap a record to open everyone's best for it, ranked, your row marked.
- The "Your rank" card above stays as it is.
- Before any counted game: "No Live games yet. Play a Live room with 4+ people to get on the board."

## Server changes
- `api/room.js` `awardGame`: also work out the six records and award counts for the counted devices, and push the
  writes into the same command batch. Needs the current `gc:rk:hof` first (1 extra read, `HGETALL`), so ~+3–8 commands
  once per counted game.
- `api/board.js` `?live=1`: return `{ crown, people:[{name, rp, stars, crown, me}], hof:{…}, mine }` instead of week/month/all.
  People = all of `gc:rk:pts` (office-sized; cap at 100). The home load returns only each record's holder(s)
  (top of each zset + its detail), aiming for about today's ~13 commands. The full list for one record is a separate
  GET (e.g. `?live=1&hof=close`), fetched only when someone taps it (~3 commands).
- Week/month keys `gc:rk:w:*` / `gc:rk:m:*` keep being written (cheap) but are no longer read. Builder may drop the writes.

## Page changes (`geo-clue.html`)
- Home board renders layout B from the new Live data. Remove the Daily/Live switch, Week/Month/All-time tabs and
  the `gc:lbkind` choice.
- Stop loading the daily board on home (saves ~16 commands per visit).
- Stop posting dailies and remove the name prompts for it (home and final daily screen). The daily API code can stay in
  `api/board.js` unused.
- Help text: add a short "Hall of Fame" paragraph next to the ranks help; remove daily-leaderboard help.

## Constraints
- No build step, single HTML file, vanilla JS, existing dark theme variables.
- Keep Upstash use at or below today's per home visit.
- `CLAUDE.md` must be updated (leaderboard section, Redis keys, cost notes).

## Approaches considered
1. **Work out records at game end on the server (picked).** Uses guesses already stored with distance, time and points.
   Counted once inside the existing award lock. No extra polling cost.
2. Page posts its own records after the final screen. Rejected: every player's tab would post, easy to fake, needs a new lock.
3. Recompute records from stored history on each board load. Rejected: room data expires after 6 h, so there's no history to read.

## Left to the builder
- Exact CSS, spacing and how the Hall of Fame grid wraps on phones.
- Whether to delete the unused week/month writes.
- Test updates: `smoke-board.js` (daily section goes), `smoke-ranks-room.js` (records + counts), `smoke-ranks-page.js` (new board).
