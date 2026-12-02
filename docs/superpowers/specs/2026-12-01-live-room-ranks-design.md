# Geo Clue live rooms: ranks, title stars, crown and awards

## Why
Geo Clue live rooms are played by a tight-knit office. We want lasting bragging rights that build up over time,
like stars on a soccer jersey and the climbing ranks of Halo 2, so every office game feels like it counts.

## Goals
1. **Ranks**: a 10-rank travel ladder, each rank (except the top) split into 3 steps, earned from placings in live games.
2. **Title stars**: one gold star per live-game win. Every 5 stars show as one trophy (🏆⭐⭐ = 7 wins).
3. **Crown** 👑: worn by whoever won the most recent counted game, office-wide, until someone else wins one.
4. **End-of-game awards**: fun one-game badges on the final screen.
6. **Live leaderboard**: the home leaderboard panel gets a **Daily | Live** switch. Live has Week / Month / All-time tabs.
7. **Host leaving doesn't kill the game**: a counted game still finishes and counts if the host's tab closes.
5. Kraken-coloured badge art (deep navy, ice blue, red accent), original drawings (not the team logo).

## Non-goals
- Name That Team and Hometown Heroes rooms (settings.game must be `geo`).
- Daily, Unlimited and challenge links never affect ranks, stars or crown.
- Awards are not saved or added up over time (maybe later).
- No accounts or logins. Identity = the device id the leaderboard already uses (`gc:pid`).

## Anti-goals (failure even if it works)
- Points, stars or crown counted twice for one game.
- Someone dropping below the start of their current rank in front of coworkers.
- Ranks that come too fast: one lucky first game must not rank anyone up.

## What counts
- A game counts only if it is Geo Clue, it reached the final screen, and **4 or more different devices** made at least one guess.
  (Builder's call: players who joined but never guessed don't count toward the 4 and get nothing.)
- Each device counts once per game, even if it had two tabs in the room (keep its best total).

## Points per game (by final total, after ties)
Let n = counted players. Place 1 = winner.
| Finish | Points |
|---|---|
| Winner | +3 |
| Rest of top half (places 2 … floor(n/2)) | +1 |
| Middle (below top half, above bottom quarter) | 0 |
| Bottom quarter (last floor(n/4) places) | −1 |
- Examples: 4 players → +3, +1, 0, −1. 6 → +3, +1, +1, 0, 0, −1. 8 → +3, +1, +1, +1, 0, 0, −1, −1.
- **Ties** share the better place (two tied for 1st both get +3 and a star).
- **Floor**: points never go below the first point of your current rank. Since you can't drop out of a rank, your rank only goes up.

## The ladder
Each step costs the "per step" points; a rank is 3 steps. Satellite has no steps.
| # | Rank | Per step | Points to reach rank |
|---|---|---|---|
| 1 | Tourist | 3 | 0 |
| 2 | Backpacker | 3 | 9 |
| 3 | Hiker | 4 | 18 |
| 4 | Wayfinder | 4 | 30 |
| 5 | Navigator | 5 | 42 |
| 6 | Cartographer | 5 | 57 |
| 7 | Explorer | 6 | 72 |
| 8 | Pathfinder | 6 | 90 |
| 9 | Globetrotter | 7 | 108 |
| 10 | Satellite | n/a | 159 |
- Globetrotter's 3 steps end at 129. From 129 to 159 is a **final climb** of 30 points: still Globetrotter, all 3 dots lit,
  plus a thin progress bar to Satellite. The floor while on the final climb is 129. (Designer's call: keeps the agreed
  ~8-month pace while Satellite itself stays step-less.)
Expected pace at ~3 counted games/week: strong player ≈ 2 weeks to Backpacker, ≈ 8 months to Satellite; average player ≈ 19 months.

## Badge art
- Tier 1 (ranks 1–3): navy shield, thin muted rim. Tier 2 (4–6): darker navy, bright ice-blue double rim.
  Tier 3 (7–9): ice rim plus red inner rim and red details. Satellite: round badge, red rim.
- Icons: Tourist camera · Backpacker backpack · Hiker mountains with dotted trail · Wayfinder signpost ·
  Navigator compass rose · Cartographer folded map with pin · Explorer spyglass · Pathfinder dotted trail to red X ·
  Globetrotter globe with three red dots · Satellite satellite on a dashed orbit with blinking red light.
- Colours: navy `#001628`, ice blue `#99D9D9`, red `#E9072B`, muted rim `#5f93a3`, tier-1 fill `#0d2a40`.
- Drawn as inline SVG inside `geo-clue.html` (no image files), one function that returns a badge at any size.
- Step dots: 3 small ice-blue dots under the badge, lit up to the current step.
- Polish: on rank-up, the final screen shows the new badge flipping in with "Promoted to <Rank>". Satellite's red light blinks slowly.

## Where it shows
- **Lobby, in-game scoreboard, final screen**: small badge + crown + stars next to each name.
- **Final screen**: for a counted game, each player's points change (+3 / +1 / 0 / −1), new star, rank-up banner.
  For a game that doesn't count, one line: "Needs 4+ players to count toward ranks."
- **Leaderboard panel** (home): small badge + stars + crown next to names.
- **Home screen**: "Your rank" card: big badge, rank name, step dots, points to the next step, stars.

## Live leaderboard
- Same panel as the daily board, with a **Daily | Live** switch above the Week / Month / All-time tabs (remember the last choice).
- **Week / Month**: most counted live-game wins in that period; tie-break = rank points earned in that period
  (can be negative). Same week (Monday start) and month rules as the daily board.
- **All-time**: the rank ladder, highest rank points first.
- Each row: crown (if held), small badge, name, stars, rank name + step dots, and the number (wins or points).
  Top 10 plus your own row if lower, like the daily board.
- Only counted games (Geo Clue, 4+ guessing devices) feed it.
- Redis: `gc:rk:pts` becomes a **sorted set** (pid → rank points) so it can be ranked; week/month use
  `gc:rk:w:MONDAY` and `gc:rk:m:YYYY-MM` sorted sets with a combined score (builder's call, e.g. wins × 10000 + period points + 5000),
  with the same expiry as the daily board keys.
- Builder's call: which date decides the week/month for a room game (e.g. server UTC date when the game finishes).

## When the host leaves
- The server notes when the host last checked in (`room.hostSeen`, written at most every 10 s from the host's own `get`, so it costs little).
- If another player's `get` finds the host silent for 30 s, the server makes the **next player who guessed in the
  current or previous round** the new host (earliest joined first). Their page shows the host buttons and a short "You're the host now" note.
- The game then finishes the normal way (the new host's `next`), so points, stars and crown are handed out as usual.
- Builder's call: exact timings, and what happens if the old host comes back (stays a normal player).

## End-of-game awards (every live game, any size, not saved)
| Award | Goes to |
|---|---|
| 🎯 Sharpshooter | single closest guess of the game (with the place name/distance) |
| ⚡ Quick Draw | fastest average time to lock in a guess (rounds with a guess only) |
| 🧭 Lost Tourist | single farthest miss (no-guess rounds don't count) |
| 📈 Comeback Kid | most places climbed from after round 1 to the end (only if they climbed 2+ places) |
| 💯 Perfect | anyone with a 5,000-point round |
- Ties: everyone tied gets it. An award is skipped if nobody qualifies.
- Worked out on each page from the room data. Needs one server change: each guess also stores `t`, ms since the round started.

## Approaches
1. **Server awards everything when the game ends** (picked). When the host's `next` moves the room to `final`,
   `/api/room` works out the placings and writes points, stars and crown once, keyed by device id. Every page reads
   the same numbers; closing a tab early doesn't lose points; hard to double count or fake.
2. Each page reports its own result: less server work, but players who leave early lose points and it's easy to double count or fake.
3. Browser-only storage: ruled out, other players' badges couldn't be seen.

## How (server)
- Pages send their device id (`gc:pid`, from the leaderboard code) as `pid` on `create` and `join`; stored in the player JSON.
- On the `next` that sets `state = 'final'` for a `geo` room: take a one-time lock (`SET gc:room:CODE:r 1 NX EX 6h`);
  only if the lock is new, compute and write results. Store per-player results in the room JSON as
  `room.ranked = { pid: {place, delta, before, after, star} }` or `room.ranked = {skip: 'players'}`.
- Redis keys (prefix `gc:rk:`): `pts` sorted set pid→points, `stars` hash pid→stars, `names` hash pid→latest name,
  `crown` string JSON `{pids:[…], names:[…], at}`.
- `get` on a room also returns `ranks: {pid: {pts, stars}}` for its players plus `crown` (one extra pipeline, ~3 commands).
- `/api/board` GET also returns `pts`, `stars` and crown for the names it lists, plus the Live week/month/all-time lists
  (builder's call: one combined GET or a separate `?live=1` GET loaded only when the Live switch is picked; prefer the cheaper one).
- Rank and step are worked out from points on the page (one shared table), not stored.

## Builder's calls
- Exact sizes and placement of badges in each screen; follow the dark theme.
- Wording of banners and the "doesn't count" line.
- Old games played before this ships don't count.
- Smoke tests: extend the live-room tests to cover a 4-player counted game, a 3-player uncounted game, ties,
  the floor, double `next`, two tabs from one device, the host going silent mid-game, and the Live board lists.
