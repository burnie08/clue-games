# Geo Clue leaderboard: short design

## Why
Players want to compare daily Geo Clue scores with everyone, not just their own device.

## Goals
- Weekly, monthly and all-time leaderboards for the **Geo Clue daily game only**.
- Week (Monday start) and month: rank by **total** daily points in that period.
- All-time: rank by **average** daily score, only players with **10+** daily games.
- Show top 10, plus the player's own row if they are lower.

## Non-goals
- Name That Team, Hometown Heroes (maybe later).
- Unlimited, challenge links and live rooms never count.
- Accounts or logins.

## Approaches
1. **Store in the existing Upstash Redis via a new `/api/board` function** (picked). Already set up, free plan has plenty of room.
2. A separate database service: more setup and keys for no gain.
3. No server: impossible, a shared board needs shared storage.

## How
- Player identity: a random device id saved in `localStorage` (`gc:pid`), name from `settings.name` (asked for if empty, max 24 chars).
- `POST /api/board {action:'submit', pid, name, date, pts}` when a daily game ends.
- `GET /api/board?pid=…` returns `{week, month, all}`, each `{top:[{name,score,games}], me}`.
- Redis: `gc:lb:day:DATE` hash pid→pts (one per device per day, `HSETNX`), sorted sets `gc:lb:w:WEEK`, `gc:lb:m:YYYY-MM`, `gc:lb:tot`, `gc:lb:cnt`, and hash `gc:lb:names` pid→name.
- Week key = date of the Monday of the game's week. Month key from the game date.
- Anti-cheat (casual): date must be within one day of the server's UTC date; `pts` 0–25,000 whole number; one score per device per date.
- Home screen gets a Leaderboard panel with Week / Month / All-time tabs. Daily end screen sends the score.

## Builder's calls
- Exact look of the panel, follow the existing dark theme.
- Scores from before this ships are not uploaded.
