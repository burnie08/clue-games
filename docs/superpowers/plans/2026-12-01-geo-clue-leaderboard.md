# Geo Clue Leaderboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Weekly, monthly and all-time leaderboards for the Geo Clue daily game.

**Architecture:** New Vercel function `api/board.js` stores scores in the existing Upstash Redis (same REST pipeline helper as `api/usage.js`). `geo-clue.html` sends the daily score when a daily game ends and shows a Week / Month / All-time panel on the home screen.

**Tech Stack:** Vanilla JS, Vercel Node functions, Upstash Redis REST `/pipeline`, jsdom smoke tests.

**Spec:** `docs/superpowers/specs/2026-12-01-geo-clue-leaderboard-design.md`

## Global Constraints

- No build step, no framework; `geo-clue.html` stays one self-contained file.
- Only `game.mode === 'daily'` scores are ever sent. Unlimited / challenge / live never.
- Week and month rank by **total** points. Week starts **Monday**. All-time ranks by **average**, only players with **10+** games.
- Top **10** shown, plus the player's own row if outside the top 10.
- Accepted score: whole number **0–25,000**; date `YYYY-MM-DD` within **1 day** of server UTC date; one score per `pid` per date.
- Names: max **24** chars, trimmed, HTML-escaped on display (`esc`). Empty name → not submitted yet.
- Never commit keys. Keep Redis commands low (free plan 500K/month).

## Review Focus

1. Player has no name set when the daily ends → panel asks for a name; posting it saves `settings.name` and submits. Test in Task 2.
2. Database missing (503 `nodb`) or offline → game still ends normally, home shows "Leaderboard unavailable", no errors thrown. Test in Task 2.
3. Same device submits the same date twice (reload of final screen, re-render of home) → totals not doubled. Test in Task 1.
4. Hostile submit: score 99999, negative, fractional, date 5 days ago, missing pid, 500-char name → rejected or clamped. Test in Task 1.
5. Name containing `<b>` or `<script>` → shown as text, not HTML. Test in Task 2.

---

### Task 1: `api/board.js` leaderboard function

**Files:**
- Create: `api/board.js`
- Test: `tests/smoke-board.js` (server part)

**Interfaces:**
- Produces:
  - `POST /api/board` body `{action:'submit', pid, name, date, pts}` → `200 {ok:true, added:true|false}`; bad input → `400 {error}`; no DB → `503 {error:'nodb'}`.
  - `GET /api/board?pid=PID` → `200 {week:{key, top, me}, month:{key, top, me}, all:{top, me, min:10}}` where `top` = `[{name, score, games?, rank}]` (max 10, rank 1-based), `me` = `{name, score, rank, games}` or `null`. For `all`, `score` = rounded average, `games` = count; `all.me` is returned even under 10 games with `rank:null`.
- Redis keys (all prefixed `gc:lb:`):
  - `day:DATE` hash pid→pts (`HSETNX`; expire 3 days)
  - `w:MONDAYDATE` zset pid→total (expire 70 days)
  - `m:YYYY-MM` zset pid→total (expire 400 days)
  - `tot` hash pid→total, `cnt` hash pid→games (no expiry)
  - `avg` zset pid→average, only for pid with cnt ≥ 10 (no expiry)
  - `names` hash pid→name (no expiry)
- Exported helper for tests: `module.exports.weekKey = date => 'YYYY-MM-DD'` of that week's Monday (UTC math on the date string).

- [ ] **Step 1: Write failing test** `tests/smoke-board.js`, using the same fake Upstash pattern as `tests/smoke-chat.js` (add `HINCRBY`, `HGET`, `HMGET`, `ZINCRBY`, `ZADD`, `ZREVRANGE … WITHSCORES`, `ZREVRANK`, `ZSCORE` to the fake). Print and check:
  - `weekKey('2026-12-03')` → `'2026-11-30'`; `weekKey('2026-11-30')` → `'2026-11-30'`; `weekKey('2026-12-06')` → `'2026-11-30'`.
  - Submit A 20000 today, B 15000 today → week top = A then B, ranks 1,2.
  - Submit A again today with 25000 → `added:false`, A total still 20000.
  - pts 99999 → 400; pts -5 → 400; pts 12.5 → 400; date 5 days ago → 400; missing pid → 400; 500-char name → stored as first 24 chars.
  - Yesterday's date is accepted.
  - 12 players with ≥1 game: week top length 10, `me` for 12th has rank 12.
  - Player with 10 games (submit on 10 different dates, replacing `global.Date` with a subclass whose `now()` returns each date before each submit) appears in `all.top` with score = average; player with 9 games has `all.me.rank === null`.
  - Command count per GET printed (expect ≤ 15).
- [ ] **Step 2:** `cd tests && node smoke-board.js` → fails (module not found).
- [ ] **Step 3:** Implement `api/board.js`. Submit flow: validate → `HSETNX day` + `EXPIRE` → if 0 return `added:false` → pipeline `ZINCRBY w`, `EXPIRE w`, `ZINCRBY m`, `EXPIRE m`, `HINCRBY tot`, `HINCRBY cnt`, `HSET names` → if cnt ≥ 10 `ZADD avg round(tot/cnt) pid`. GET flow: one pipeline of `ZREVRANGE 0 9 WITHSCORES` ×3 (w, m, avg), `ZREVRANK`+`ZSCORE` ×3 for pid, `HGET tot`, `HGET cnt`; second pipeline `HMGET names` for all pids seen, `HMGET cnt` for the avg top pids. Server dates use UTC; accept `|date − todayUTC| ≤ 1 day`. `Cache-Control: no-store`.
- [ ] **Step 4:** `node smoke-board.js` → every line matches the expectations above; `node smoke-single.js` still passes.
- [ ] **Step 5:** Commit `Geo Clue leaderboard: add /api/board`.

### Task 2: Leaderboard on the Geo Clue page

**Files:**
- Modify: `geo-clue.html` (home HTML near `#hStatsRow`, `showFinal`, `renderHome`, styles)
- Modify: `tests/smoke-board.js` (page part), `tests/smoke-single.js` fake fetch must tolerate `/api/board` (return 503 like no DB)
- Modify: `CLAUDE.md` (file table row for `api/board.js`, Redis keys, cost note, test command)

**Interfaces:**
- Consumes: Task 1 endpoints.
- Produces in page: `pid()` → device id from `localStorage` `gc:pid` (create random 16-char base36 if missing); `submitBoard()` → posts today's daily score if `settings.name` set and `gc:lbsent` !== `game.key`, then sets `gc:lbsent`; `loadBoard()` → fetches GET and renders `#hBoard`.

- [ ] **Step 1: Write failing page test** in `tests/smoke-board.js`: browser with fake fetch routed to the Task 1 handler. Check:
  - Play the daily (same steps as `smoke-single.js` geo) with `settings.name='Ann'` → one submit sent with `date === game.key` and pts = total.
  - Re-open home twice → still one submit (guard `gc:lbsent`).
  - Home `#hBoard` shows tabs Week / Month / All-time; Week lists `Ann`; clicking All-time shows "Play 10 dailies to join (1/10)".
  - Browser with no name: final panel shows `#lbName` input + `#lbPost` button; typing `<b>Bo</b>` and clicking posts; home board text contains `<b>Bo</b>` literally (no `<b>` element in `#hBoard`); `settings.name` saved.
  - Fetch returning 503 → home shows "Leaderboard unavailable", final panel still has `#homeBtn`, no thrown errors.
- [ ] **Step 2:** Run → fails.
- [ ] **Step 3:** Implement. Home: `<div id="hBoard" class="opts">` after `#hStatsRow`, title "🏆 Leaderboard", 3 tab buttons (Week default), list rows `rank. name … score` with own row highlighted `(you)`, own row appended under a divider when rank > 10. Week/month score labels "pts", all-time "avg · N games". Load only when the home screen renders (one GET). Final daily panel: if name set → `submitBoard()` and line "Posted to the leaderboard ✓"; else name input + Post button. Also call `submitBoard()` from `renderHome` when today's daily is final but not sent (retries offline cases).
- [ ] **Step 4:** Run `node smoke-board.js`, `node smoke-single.js`, `node smoke-multiplayer.js`, `node smoke-chat.js` → all as expected; syntax check of the page script.
- [ ] **Step 5:** Update `CLAUDE.md`; commit `Geo Clue leaderboard: weekly, monthly, all-time on home screen`.
