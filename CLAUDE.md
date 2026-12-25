# Clue Games: project guide

Personal daily guessing games. Live at **https://clue-games.vercel.app**.
GitHub: `burnie08/clue-games` (branch `main`). **Vercel auto-deploys every push to `main`** (~1 minute).

## About the owner
- Beginner coder: understands concepts and how pieces connect, but not syntax. Explain changes in plain words.
- Prefers short, bullet-point answers.
- If an approach isn't working, suggest a completely different one.

## What's here
| File | What it is |
|---|---|
| `index.html` | Home page with a card per game |
| `reel-clue.html` | **Reel Clue**: Spotle-style movie guessing (10 guesses, 8 clue tiles). Cast tile: top 5 of the guess, plus "Also in both" = actors #6–40 of the guess who are also in the answer's top 40. Green = same size of role (lead / #2–5 / #6–40), gold = different. Movies cached in `rc:m2:` (bump the prefix if the saved fields change). Data: TMDB API |
| `tune-clue.html` | **Tune Clue**: Heardle-style song guessing (6 tries, growing clips). Data: iTunes Search API (30s previews) |
| `geo-clue.html` | **Geo Clue**: GeoGuessr-style Street View guessing, with challenge links + live rooms. Data: Google Maps JS API |
| `world-clue.html` | **World Clue**: geography puzzles. Puzzles picked with tabs on its home (`P` = `flag` or `country`, settings in `PUZ`). **Flag**: hidden flag under 6 tiles, 6 guesses, distance + arrow + closeness %. **Country**: 8 guesses, 6 clue tiles (region, people, size, languages, coast, distance). **Shape**: country outline, 6 guesses, distance rows like Flag, continent hint after 3 and first letter after 5; answers skip countries under 1,000 km². **Border Hop**: start + end country with 3–5 countries between them over land; name the ones in between in any order; guess limit = fewest + 4; each guess green (on a shortest route), orange (one step off) or red; win when guesses link start to end. Stats store 1 = perfect, 2 = +1… **Map views** (`hopView` in `wc:hop:view`: `classic` = no map, `blank` = map without country borders (harder), `map` = with borders (easy); old `wc:hop:map` true → `map`): picked on home or above the map in game; draws start/end/guesses on a world map (`data/world.js`), zoomed to start, end and helpful guesses. No-borders adds class `nob`, which paints unlit land one colour; borders come back when the game ends. `game.usedMap` keeps the easiest view used (`map` beats `blank`) and adds "🗺️ map" or "🌍 map, no borders" to the share text. Each has daily + unlimited. Land borders in `BORDERS` (from mledoze/countries; Sri Lanka–India removed). Data: built-in `COUNTRIES` (code, name, rough center) + `FACTS` (population from World Bank 2023, area/region/languages/capital/landlocked from mledoze/countries), baked in so nothing to fetch; flag images from flagcdn.com, no key |
| `data/shapes.js` | Country outlines for World Clue Shape (`window.SHAPES`, SVG paths in a 1000×1000 box), built from Natural Earth 1:50m, far-off islands dropped. Loaded only when a Shape game starts |
| `data/lofi.js` | Geo Clue music: 25 real instrument notes (electric piano, double bass, nylon guitar) as base64 MP3s in `window.LOFI`, from the FluidR3 GM SoundFont (MIT) via gleitz/midi-js-soundfonts. Loaded only when a game starts with music on |
| `data/world.js` | World map for Border Hop map mode (`window.WORLD`: per country `b` = box around main land, `d` = SVG path; `_bg` = territories not in the list). x = (lng+180)×20, y = (90−lat)×20. Natural Earth 1:50m. Loaded only when the map is on. Geo Clue also loads it when picking locations, to check each spot's real country |
| `name-that-team.html` | **Name That Team**: Street View in an NHL city, pick which of the 32 teams plays there. Normal + hard mode. Daily / Unlimited / Challenge / Live. Same Google key + cap as Geo Clue |
| `hometown-heroes.html` | **Hometown Heroes**: pin where an NHL player grew up (Kraken players badged). Same modes. Player list for review: `docs/hometown-heroes-players.md` |
| `api/config.js` | Vercel function: returns `GOOGLE_MAPS_KEY` so all three Street View games (Geo Clue, Name That Team, Hometown Heroes) work on every device |
| `api/room.js` | Vercel function: live rooms for all three Street View games (`settings.game` = `geo` / `ntt` / `hh` says which page a room belongs to), stored in Upstash Redis |
| `api/tmdb.js` | Vercel function: passes Reel Clue's TMDB lookups through using `TMDB_KEY`, so players need no key and the key stays hidden. Only allows configuration, discover/search movie and movie/ID |
| `api/usage.js` | Vercel function: shared monthly Street View counter for all players (Redis key `gc:usage:YYYY-MM`, UTC month) |
| `api/board.js` | Vercel function: Geo Clue Office Standings (`?live=1` → crown, people, Hall of Fame holders, your own rank: `mine` = rank points, stars, crown) and one record's full list (`?live=1&hof=ID`), read from the `gc:rk:*` keys in Upstash Redis. The old daily read/submit code is still in the file but the page no longer uses it |
| `lib/ranks.js` | Pure rank math (ladder, placing points, floor, week/month scores, date keys) shared by `api/room.js` and `api/board.js`. The page keeps its own copy of the ladder; `test-ranks.js` checks the two match |
| `lib/hof.js` | Pure Hall of Fame maths used by `api/room.js` `awardGame`: per-game stats (closest, fastest, margin, comeback), award counts, "is this better", top-of-list picking, which records a game broke. `test-hof.js` checks it |
| `tests/` | Smoke tests that run the games in a fake browser with fake APIs (see Testing) |

## How it's built
- **No build step, no framework.** Each game is a single self-contained HTML file with its own `<style>` and `<script>` (vanilla JS). Keep it that way unless there's a strong reason.
- All three share the same dark theme CSS variables (`--bg`, `--panel`, `--accent` …) and the same layout pattern:
  - `#home` screen (today's status, play buttons, stats) → game → `#endS` end-of-game summary → back to home.
  - Top bar during play: ⌂ Home · Stats · ? · ⚙.
- Daily puzzles are picked with a **seeded shuffle** (`mulberry32`) keyed by the local date, so everyone gets the same answer each day. Changing a song list, film pool, or seed changes which answer each day gets.
- Saved data lives in the browser's `localStorage` (per device). Key prefixes: `rc:` Reel, `tc:` Tune, `gc:` Geo, `wc:` World (`wc:<puzzle>:g:DATE`, `:stats`, `:unl`, `:ustats`, plus `wc:puz` = last tab), `nt:` Name That Team, `hh:` Hometown Heroes (both read the Google key and cap from `gc:settings`).

## Keys & environment variables (Vercel → clue-games → Settings → Environment Variables)
| Variable | Used by | Notes |
|---|---|---|
| `GOOGLE_MAPS_KEY` | Geo Clue via `/api/config` | Browser key, restricted in Google Cloud to the site's address + Maps JavaScript API only |
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` | `/api/room` | Free Upstash database (created on upstash.com). `KV_REST_API_URL` / `KV_REST_API_TOKEN` also work |
| `TMDB_KEY` | Reel Clue via `/api/tmdb` | Same TMDB key as Cinemania. A key pasted in ⚙ Settings is used first; if TMDB rejects it the game falls back to this one. From a local file there is no site key, so a pasted key is needed |
| (none) | Tune Clue | iTunes needs no key; called with JSONP so it also works from a local file |

**Never commit API keys.** The repo is public.

## Cost guardrails (keep these)
- Google Street View: 5,000 free loads/month. Each Geo Clue round = 1 load per player. Every load bumps a shared counter (`/api/usage`), shown as a meter on the Geo Clue home screen and in ⚙. The game stops when the shared count reaches the ⚙ limit (default 4,000); if the counter is unreachable it falls back to this browser's own count. Finding locations uses Street View *metadata* (free).
- Google Maps is only loaded when a Geo Clue game starts (not on its home screen).
- Geo Clue placement rules (`placementFault`, all free metadata/map checks; missing data never fails a rule; if every try fails it still uses a rule-breaking spot rather than erroring): no sea/ferries (`onLand`: on a country on `data/world.js` or within 6 km, the map is only accurate to ~4 km; regions not on the map skip it), photos from `MIN_YEAR` 2013 on (`imageDate`), at least one link (no stuck photos), car not foot (`byCar`: next linked photo ≥ `FOOT_GAP_M` 4 m away). **No country twice per game**: callers pass a `used` Set; regions of used countries are dropped while the pack has others (USA/Washington packs ignore it). Changing these changes which spots daily seeds produce.
- Geo Clue mega jumps (moving mode only): ⏫ 10 / ⏬ 10 buttons (`#jumps`, top center; below the chips under 900px) walk `JUMP_N` = 10 photos (~100 m) along the road by metadata (`megaJump`), then show only the last one. Back keeps the view direction.
- Geo Clue "what's new" box: `showNews()` opens once per device when entering a live room (`gc:news` = last `NEWS_ID` seen; `NEWS_ON` switch). Current: `jump10`, with demo clip `img/mega-jump.gif` (recorded in a real game). For the next announcement change the text and bump `NEWS_ID`.
- Geo Clue skips short isolated roads: `notIsolated()` looks for coverage 5 km away in 12 directions (metadata, free) and needs 2+ hits. If every try fails, it keeps the first spot found.
- Upstash free plan: 500K commands/month. The usage counter adds ~1 command per Street View load and per home/settings view. Live rooms poll every 2s, and every room `get` costs ~9 commands (6 to load the room + 3 for rank badges on geo rooms with device ids; Name That Team / Hometown Heroes skip the 3). A 4-player, 5-minute Geo Clue game is ~5K commands; if all four keep the tab open for the 15-minute post-game chat polling (every 5s) that adds ~6K more, so ~6–12K per game.
- Office Standings: one home visit = one Live board GET (~15 commands), reused for up to a minute. Tapping a Hall of Fame record = one full-list GET (~2 commands). The daily board is no longer loaded or posted. Awarding a counted game costs more than it did (see ranks cost).

## Geo Clue Office Standings + Hall of Fame
- Home screen "🏆 Office Standings", Live games only (the daily game has no leaderboard any more; no Daily | Live switch, no week/month tabs, no name prompts, no `gc:lbkind` / `gc:lbsent`). Device id still in `localStorage` `gc:pid`; name from ⚙ Settings.
- Layout: crown card (last counted winner(s), rank, stars), then everyone with a counted game grouped by rank name (highest first; inside a group by rank points, then stars; up to 100 people), your own row marked with points to the next step, then the Hall of Fame. Empty board: "No Live games yet. Play a Live room with 4+ people to get on the board."
- **Which games count**: same as ranks (Geo Clue live room, reached final, 4+ devices guessed). Each device uses its best tab. No backfill: records start empty and fill from games after this shipped.
- **Six records** (written by `awardGame` inside the one-time lock):
  - 🎮 Most games played (count of counted games)
  - 🎯 Closest guess (smallest km of one guess, shows where)
  - ⚡ Fastest guess (smallest `t`, only guesses worth 4,000+ pts so a random click can't win)
  - 💥 Biggest win margin (winner's total minus 2nd; a tie for first is margin 0 and never counts)
  - 📈 Biggest comeback (places climbed from after round 1 to final, needs 2+)
  - 🏅 Most awards (running count; Sharpshooter, Quick Draw, Comeback Kid, Perfect. **Lost Tourist does not count**, it's a joke award)
- **Rules**: a personal best only changes when **beaten** (a tie keeps the one who set it first). Everyone's best is kept, not just the holder: tap a record to see every player's best, ranked, your row marked. Two players setting the same new top in one game share the top. Players with no `pid` are ignored. Names are saved with each best as they were then. Failures in the Hall of Fame part never stop rank points (own try/catch). Guess km is clamped to 0 or more (not a number becomes null).
- **Final screen**: shows the server's awards (`room.ranked.awards`, by device) and "🏆 New record: …" lines (`room.ranked.records`) when the game broke a top spot. Games under 4 devices still use the page's own `liveAwards` (nothing saved).
- **Redis keys**: see ranks keys (`gc:rk:hof:*`, `gc:rk:hofd:*`, `gc:rk:games`, `gc:rk:awards`).
- Bad entries: ZREM/HDEL that pid from the `gc:rk:*` keys in the Upstash console. The old `gc:lb:*` daily keys are no longer written by the page.

## Geo Clue spotting clues + big panels
- After each round (solo and live), a "💡 Spotting clue" card pops up at the top: a tip for the round's region from `CLUES` (keyed by region name, every region in every pack must have one). Each clue is `[text, picture]`; `clueArt()` draws the picture as a small SVG (plate, drive side, script sample, speed/stop/warning/town/highway sign, striped pole, bollard, or emoji scenery), and the card shows the country flag from flagcdn.com (Washington regions: state flag). Picked by pano ID so a live room sees the same tip. Slides in 1.5s after the reveal with a soft chime (`clue` effect). Hidden on next round, final and home.
- Region boxes spill into neighbours, so `findLocation` checks the spot's real country: `REGION_ISO` maps region → country code, `data/world.js` is loaded once when locations are picked, and a spot inside a different country is skipped (spots on no country, e.g. coast roads, are kept). Puerto Rico and Hong Kong aren't on that map, so aren't checked. If the map fails to load (8s), games play without the check. Tests preload `data/world.js` into the fake page.
- `#resPanel.big` = larger panel for live round standings and every final screen. Wide screens: docked to the right (top to bottom, scrolls), clue card centred in the space left of it, and `sidePad()` gives `map.fitBounds` extra right padding so no pin hides under it. Phones: bottom sheet up to 52% of the screen.

## Geo Clue sound
- `Snd` in `geo-clue.html`: a lo-fi loop (real notes from `data/lofi.js`, drums made in code) plays during a game and stops at home. Six effects made in code: pin drop, guess locked in, answer reveal, great guess (4,000+ pts), way off (under 1,000 or no guess), ticks in the last 5 seconds of a timer.
- Switches: ⚙ Music / Sound effects (`settings.music`, `settings.sfx`), plus the 🔊 mute button in the top bar (`settings.mute`).
- Every sound must fade in and out. Instant starts/stops, and very short sharp noise bursts, made speakers pop in testing.
- Browsers only allow sound after a tap, so the sound wakes up on the first tap or key press.

## Geo Clue multiplayer
- **Challenge links**: `geo-clue.html?c=<base64url JSON>`. Format v1: `{v:1, p:pack, m:move, t:timer, r:[[panoId, heading, region]×5], s:[[name, [pts×5]], …]}`. Locations are re-read from Street View metadata by pano ID.
- **Live rooms**: `geo-clue.html?room=CODE`. `/api/room` actions: `create`, `join`, `get`, `start`, `guess`, `next`, `endround`, `settings`, `chat`, `sethost`, `askhost`, `denyhost`, `kick`. Host-only: start/next/endround/settings/sethost/denyhost/kick. **Remove** (`kick`, Geo Clue rooms, lobby button for the host, not after the final): deletes the player from `:p`; their page sees it is gone and returns home. `join` takes the page's `game`; if the room is for another game it answers `{ok:false, game}` without adding the player, and the page redirects there (no ghost players). Rooms expire after 6h, max 10 players. Each browser *tab* is one player (`sessionStorage` id).
- Redis keys: `gc:room:CODE` (room JSON), `gc:room:CODE:p` (players hash), `gc:room:CODE:g` (guesses hash, field `round:playerId`), `gc:room:CODE:c` (chat hash, field `time:playerId`, max 200 per room, 1 message/second per player), `gc:room:CODE:r` (one-time award lock, see ranks), `gc:room:CODE:h` (host check-in time), `gc:room:CODE:a` (open request to change host, JSON `{from,to,at}`, gone after 60 s), `gc:rk:*` (rank keys, see ranks).
- **Chat** (Geo Clue only for now): 💬 button bottom-left in lobby, game and final screen. `get` returns `chat` sorted by time. After the game ends the page keeps checking every 5s for 15 min so chat still works.

## Geo Clue Christmas party room (XMAS)
- `geo-clue.html?room=XMAS`: fixed 8-spot Christmas game (`XMAS` list in the page: pano, heading, region, fact, flag, emoji art). The first person to open it makes the room (`create` with `party: true`, only allowed for codes in `PARTY` in `api/room.js`) and owns it: their device (`ownerPid`) takes host back on any poll.
- Host only watches and runs the screen: never counted as a player (`playerIds()`), can't guess. Anyone can join at any time, even after the final (so the owner can always get back in and Reset). On the final screen host also passes on after 30 s of silence, so another computer can Reset if the owner's is gone. Max 50 players, room lasts 72h, never counts for ranks (`ranked.skip = 'party'`). Host has 🔄 Reset room on the final screen (`reset` action: back to lobby, guesses wiped).
- After each round a 🎄 fact card about the spot replaces the spotting clue. Festive look (`body.xmas`: snow, red/green) and a Jingle Bells lo-fi loop (`xsection` in `Snd`).
- Normal rooms are unchanged (5 rounds). Round counts on the page come from `nR()` / `room.rounds.length`.

## Geo Clue live room ranks
- **What counts**: Geo Clue live rooms only (`settings.game === 'geo'`), reached the final screen, and **4+ different devices** (`pid`) made at least one guess (`MIN_PLAYERS`). Each device counts once (its best total if two tabs). Old games from before this shipped don't count.
- **Points** by final place (ties share the better place): winner +3, rest of top half +1, middle 0, bottom quarter −1. **Floor**: points never drop below the start of your current rank.
- **Ladder** (`lib/ranks.js`, 3 steps per rank): Tourist 0 · Backpacker 9 · Hiker 18 · Wayfinder 30 · Navigator 42 · Cartographer 57 · Explorer 72 · Pathfinder 90 · Globetrotter 108 (final climb 129→159 still Globetrotter) · Satellite 159 (no steps).
- **Stars**: one per counted win (ties each get one). Shown as one 🏆 per 5 stars, then ⭐.
- **Crown** 👑: office-wide, on whoever won the last counted game (`gc:rk:crown`). "👑 = office crown" only; the lobby host is marked with the text "· host".
- **Awards** on the final screen: counted games show the server's list (`room.ranked.awards`; 🎯 ⚡ 📈 💯 add to 🏅 Most awards, `gc:rk:awards`; 🎯 and 🧭 carry raw `km` so the page shows them in the player's units); uncounted games show the page's own list, not saved. Awards: 🎯 Sharpshooter, ⚡ Quick Draw, 🧭 Lost Tourist, 📈 Comeback Kid (2+ places climbed), 💯 Perfect. Guesses store `t` (ms into the round) for Quick Draw.
- **Server awards once**: `/api/room` `next` that reaches `final` takes a lock `gc:room:CODE:r` (`SET NX`, placeholder "1" for 30 s, then the ranked JSON). Points, stars and crown are written once; `room.ranked` holds each player's result.
- **Host hand-off**: host's polls stamp `gc:room:CODE:h` at most every 10 s. If another player's `get` finds the host silent for 30 s (5 min if the host's page was hidden at its last check-in: the page sends `away` on every poll and checks in at once when hidden or shown, stored as an `a` after the time in `:h`), the next active player (lobby: anyone joined; in play: guessed this or last round) becomes host. Players store `pid` on join. The host can also hand host on by hand: "Make host" button by each other player in the lobby (asks to confirm), `sethost` with `to` = player id; Geo Clue rooms only, not after the final; refreshes the `:h` check-in. Other players see the same button (not on the host's row, but on their own) and it asks the host instead: `askhost` stores `:a` (one open request at a time, 5 s between asks per player); the host gets a Yes / No box in the lobby (Yes = `sethost`, No = `denyhost`, which deletes `:a`); the asker gets a toast for yes, no or no answer.
- **Redis keys** `gc:rk:*`: `pts` zset pid→points, `stars` hash pid→wins, `names` hash pid→name, `crown` string JSON `{pids,names,at}`, `w:MONDAY` / `m:YYYY-MM` zsets pid→wins×10000 + period points (expire 70 / 400 days). Still written but no longer shown anywhere. Hall of Fame keys: `hof:close` / `hof:fast` / `hof:margin` / `hof:comeback` zsets pid→best (close and fast: lower is better), `hofd:<id>` hashes pid→JSON `{v, at, name, where?}`, `games` zset pid→counted games, `awards` zset pid→award count.
- **Live board**: `/api/board?live=1` returns `{crown, people, hof, mine}` for Office Standings (see that section); `&hof=ID` returns one record's full list. Ranked by rank points.
- **Cost**: every room `get` is ~9 commands (load 6 + rank badges 3 on geo rooms with pids, a second request); host check-in (Geo Clue rooms only) adds 1 write per 10 s; the 15-minute post-game polling costs the same per poll; awarding a counted game costs ~49–61 commands once (was ~31; the Hall of Fame adds about 20–30); home visit = Live GET ~15, cached 60 s on the page; record tap ~2.

## Name That Team / Hometown Heroes multiplayer
- Same live-room API as Geo Clue. New room fields: `settings.game` (`'geo'|'ntt'|'hh'`), `settings.hard`, `rounds[i].ans` (the right answer), and guess `pick` (the chosen team). A page redirects a room or challenge that belongs to another game.
- Challenge link, Name That Team: `{v:1, g:'ntt', h:0|1, m, t, r:[[pano, heading, ans(team code)]×5], s:[[name,[pts×5]],…]}`
- Challenge link, Hometown Heroes: `{v:1, g:'hh', m, t, r:[[pano, heading, ans(player id)]×5], s}`

## Testing
```
cd tests
npm install           # first time only (installs jsdom)
node smoke-single.js        # home → play → end → home for all three games
node smoke-reel-cast.js      # Reel Clue cast tile: top 5, "Also in both", ring colours
node smoke-multiplayer.js   # 2-player live room + challenge link round trip
node smoke-live-timer.js    # live room timer settings + timeouts
node smoke-room-games.js    # room API with game/hard/ans/pick, Geo Clue redirects + hostile challenge links
node smoke-ntt.js           # Name That Team solo
node smoke-ntt-multi.js     # Name That Team challenge + live room
node smoke-hh.js            # Hometown Heroes
node smoke-xmas.js          # Christmas party room XMAS: 8 rounds, watching host, late join, facts, reset
node smoke-chat.js          # Geo Clue live room chat
node smoke-board.js         # api/board.js (Live standings, Hall of Fame) + the Office Standings home board in the page
node test-ranks.js          # lib/ranks.js math + page copy of the ladder
node test-hof.js            # lib/hof.js Hall of Fame maths
node smoke-ranks-room.js    # live room ranks: counting, ties, floor, double next, two tabs, host hand-off, Live board
node smoke-ranks-page.js    # ranks on the page: badges, Your rank card, Office Standings board + Hall of Fame, awards, help
```
These print what happened at each step. Read the output and check it makes sense. They fake TMDB/iTunes/Google/Redis, so they test the game logic, not the real services. After changing a game, also run a quick syntax check of its script.

## Local preview
- Reel Clue and Tune Clue: double-click the HTML file.
- Geo Clue and the `/api` functions need the hosted site, or `npx vercel dev` (needs the Vercel CLI and `vercel link`; the Google key must also allow `http://localhost:3000/*`).
