// Live rooms for all three Street View games (Geo Clue, Name That Team, Hometown Heroes; settings.game says which).
// Stores rooms in Upstash Redis (connect it in Vercel → Storage → Upstash for Redis;
// the integration adds KV_REST_API_URL / KV_REST_API_TOKEN automatically). Rooms expire after 6 hours.
//
// Keys:  gc:room:CODE    → room JSON {code, hostId, settings, rounds, state, round, startedAt, forceEnd}
//        gc:room:CODE:p  → hash  playerId → {"name": "..."}
//        gc:room:CODE:g  → hash  "round:playerId" → {"lat","lng","km","pts","pick"}
//        gc:room:CODE:c  → hash  "time:playerId" → {"id","n","t","ts"}  (chat, max MAX_CHAT messages per room)
//        gc:room:CODE:r  → one-time award lock: "1" (30 s expiry) while a finished Geo Clue room hands out rank points, then the ranked JSON
// Ranks (Geo Clue only, lib/ranks.js): gc:rk:pts zset pid→points, gc:rk:stars hash pid→wins, gc:rk:names hash pid→name,
//        gc:rk:crown JSON {pids,names,at} of the last counted winner(s), gc:rk:w:MONDAY / gc:rk:m:YYYY-MM zsets pid→weekScore
// Hall of Fame (lib/hof.js, written once per counted game): gc:rk:hof:close|fast|margin|comeback zsets pid→personal best,
//        gc:rk:hofd:<same id> hashes pid→{v,at,name,where?}, gc:rk:games / gc:rk:awards zsets pid→counts. room.ranked also gets awards + records.

const DB_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const DB_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const TTL = 6 * 3600;
const MAX_PLAYERS = 10;
const ROUNDS = 5;
const MAX_CHAT = 200;
const HOST_SEEN_EVERY = 10000, HOST_GONE = 30000;   // host check-in write interval, and silence after which an active player may take over
const HOST_AWAY_GONE = 5 * 60000;   // longer wait when the host's last check-in said their page was hidden (switched tab, locked phone)
const LOCK_PLACEHOLDER_TTL = 30;
// Party rooms: one fixed code, made by the first person to open it (the owner). The host only watches and runs the
// screen (never counted as a player), late players may join mid-game, the room lasts longer, and it never counts for ranks.
// The owner's device (pid) takes host back whenever it polls. Host can reset the room to the lobby to play again.
const PARTY = { XMAS: { ttl: 72 * 3600, max: 50, rounds: 8, timer: 45 } };   // timer: seconds per round, set on create and on reset
const ttlOf = code => (PARTY[code] ? PARTY[code].ttl : TTL);
const GAMES = ['geo', 'ntt', 'hh'];
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PID_RE = /^[a-z0-9]{16}$/;
const { placePoints, applyDelta, weekScore, weekKey, iso, MIN_PLAYERS } = require('../lib/ranks.js');
const { BEST_IDS, LOWER_BETTER, gameStats, awardCounts, isBetter, topChanges } = require('../lib/hof.js');

async function redis(commands) {
  const r = await fetch(DB_URL + '/pipeline', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + DB_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(commands)
  });
  if (!r.ok) throw new Error('Database error ' + r.status);
  return (await r.json()).map(x => { if (x.error) throw new Error(x.error); return x.result; });
}
const hashToObj = arr => { const o = {}; for (let i = 0; i + 1 < (arr || []).length; i += 2) o[arr[i]] = JSON.parse(arr[i + 1]); return o; };
const clean = (s, n) => String(s || '').replace(/[<>]/g, '').trim().slice(0, n);

async function load(code) {
  const K = 'gc:room:' + code;
  const [room, players, guesses, chat, seen, ask] = await redis([['GET', K], ['HGETALL', K + ':p'], ['HGETALL', K + ':g'], ['HGETALL', K + ':c'], ['GET', K + ':h'], ['GET', K + ':a']]);
  let hostAsk = null; try { hostAsk = ask ? JSON.parse(ask) : null; } catch (e) {}
  // the check-in key holds the time, plus "a" when the host's page was hidden at that check-in
  return { hostSeen: parseInt(seen, 10) || 0, hostAway: /a$/.test(seen || ''), hostAsk, room: room ? JSON.parse(room) : null, players: hashToObj(players), guesses: hashToObj(guesses),
    chat: Object.values(hashToObj(chat)).sort((a, b) => a.ts - b.ts) };
}
const saveRoom = room => redis([['SET', 'gc:room:' + room.code, JSON.stringify(room), 'EX', ttlOf(room.code)]]);
// player JSON for the players hash: the device id (pid) is kept only when it looks right
const playerJson = (name, pid) => JSON.stringify(PID_RE.test(pid || '') ? { name, pid } : { name });

// A Geo Clue room just finished: hand out rank points, stars and the crown, once.
// Sets room.ranked. The lock key gc:room:CODE:r holds "1" while awarding, then the ranked JSON. If the lock is already
// taken and holds the JSON (an earlier request awarded but its room save failed or was overwritten), that result is reused
// so the room can still be saved as final. Returns false only while another request is mid-award (caller must not save).
async function awardGame(room, data) {
  if ((room.settings.game || 'geo') !== 'geo') return true;
  if (room.settings.party) { room.ranked = { skip: 'party', n: 0 }; return true; }
  // one entry per device (pid) that made at least one guess; two tabs on one device keep the better total
  const tots = {};
  for (const [field, g] of Object.entries(data.guesses)) {
    const sid = field.slice(field.indexOf(':') + 1);
    tots[sid] = (tots[sid] || 0) + (+g.pts || 0);
  }
  const best = {};
  for (const [sid, tot] of Object.entries(tots)) {
    const p = data.players[sid];
    if (!p || !PID_RE.test(p.pid || '')) continue;
    if (!best[p.pid] || tot > best[p.pid].tot) best[p.pid] = { pid: p.pid, tot, name: p.name, sid };
  }
  const list = Object.values(best), n = list.length;
  if (n < MIN_PLAYERS) { room.ranked = { skip: 'players', n }; return true; }
  const LK = 'gc:room:' + room.code + ':r';
  const [lock] = await redis([['SET', LK, '1', 'NX', 'EX', LOCK_PLACEHOLDER_TTL]]);
  if (lock !== 'OK') {
    const [done] = await redis([['GET', LK]]);
    let ranked = null; try { ranked = done && done !== '1' ? JSON.parse(done) : null; } catch (e) {}
    if (!ranked || typeof ranked !== 'object') return false;
    room.ranked = ranked;
    return true;
  }
  const pids = list.map(p => p.pid);
  const [ptsArr, starsArr] = await redis([['ZMSCORE', 'gc:rk:pts', ...pids], ['HMGET', 'gc:rk:stars', ...pids]]);
  const placed = placePoints(list.map(p => ({ pid: p.pid, tot: p.tot })));
  const today = iso(new Date()), WK = 'gc:rk:w:' + weekKey(today), MO = 'gc:rk:m:' + today.slice(0, 7);
  const res = {}, cmds = [], winners = [];
  for (const p of placed) {
    const i = pids.indexOf(p.pid), name = best[p.pid].name;
    const before = Math.max(0, +(ptsArr || [])[i] || 0), after = applyDelta(before, p.delta);
    const stars = (+(starsArr || [])[i] || 0) + (p.win ? 1 : 0);
    res[p.pid] = { name, place: p.place, delta: p.delta, before, after, win: p.win, stars };
    cmds.push(['ZADD', 'gc:rk:pts', after, p.pid], ['HSET', 'gc:rk:names', p.pid, name],
      ['ZINCRBY', WK, weekScore(p.win ? 1 : 0, p.delta), p.pid], ['ZINCRBY', MO, weekScore(p.win ? 1 : 0, p.delta), p.pid]);
    if (p.win) { cmds.push(['HINCRBY', 'gc:rk:stars', p.pid, 1]); winners.push(p.pid); }
  }
  const sids = {};
  for (const [sid, p] of Object.entries(data.players)) if (p.pid && res[p.pid]) sids[sid] = p.pid;
  // Hall of Fame: own try/catch, so a failure here never costs the game its rank points (records [], no HoF writes)
  let awards = [], records = [];
  try {
    const nameOf = pid => best[pid].name;
    const stats = gameStats(list.map(p => ({ pid: p.pid, name: p.name,
      g: Array.from({ length: ROUNDS }, (_, r) => data.guesses[r + ':' + p.sid] || null) })), room.rounds);
    awards = stats.awards.map(a => ({ icon: a.icon, title: a.title, detail: a.detail, counts: a.counts,
      ...(typeof a.km === 'number' ? { km: a.km } : {}), ...(a.where ? { where: a.where } : {}),
      names: a.perfect ? a.pids.map(pid => nameOf(pid) + ' ×' + a.perfect[pid]) : a.pids.map(nameOf) }));
    const reads = [];
    BEST_IDS.forEach(id => reads.push(['ZMSCORE', 'gc:rk:hof:' + id, ...pids], [LOWER_BETTER.includes(id) ? 'ZRANGE' : 'ZREVRANGE', 'gc:rk:hof:' + id, 0, 0, 'WITHSCORES']));
    const got = await redis(reads);
    const at = Date.now(), hofCmds = [], recs = [];
    BEST_IDS.forEach((id, i) => {
      const stored = got[i * 2] || [], top = got[i * 2 + 1] || [];
      const oldTop = top.length >= 2 ? { v: +top[1] } : null;   // only the best value is needed
      const gb = stats.bests[id] || {};
      const ch = topChanges(id, oldTop, gb);
      if (ch) { const row = { id, names: ch.pids.map(nameOf), v: ch.v }; if (gb[ch.pids[0]].where) row.where = gb[ch.pids[0]].where; recs.push(row); }
      Object.keys(gb).forEach(pid => {
        const old = stored[pids.indexOf(pid)];
        if (old != null && !isBetter(id, gb[pid].v, +old)) return;
        const d = { v: gb[pid].v, at, name: nameOf(pid) }; if (gb[pid].where) d.where = gb[pid].where;
        hofCmds.push(['ZADD', 'gc:rk:hof:' + id, gb[pid].v, pid], ['HSET', 'gc:rk:hofd:' + id, pid, JSON.stringify(d)]);
      });
    });
    pids.forEach(pid => hofCmds.push(['ZINCRBY', 'gc:rk:games', 1, pid]));
    const counts = awardCounts(stats.awards);
    Object.keys(counts).forEach(pid => hofCmds.push(['ZINCRBY', 'gc:rk:awards', counts[pid], pid]));
    cmds.push(...hofCmds); records = recs;
  } catch (e) { records = []; }
  const ranked = { n, res, sids, awards, records };
  cmds.push(['SET', 'gc:rk:crown', JSON.stringify({ pids: winners, names: winners.map(w => best[w].name), at: Date.now() })],
    ['EXPIRE', WK, 70 * 86400], ['EXPIRE', MO, 400 * 86400], ['SET', LK, JSON.stringify(ranked), 'EX', TTL]);
  await redis(cmds);
  room.ranked = ranked;
  return true;
}

// Rank points + stars for the room's devices, and the current crown. Extras only: a failure here never breaks polling.
async function ranksFor(room, players) {
  if ((room.settings.game || 'geo') !== 'geo') return {};
  const pids = [...new Set(Object.values(players).map(p => p.pid).filter(p => PID_RE.test(p || '')))];
  if (!pids.length) return {};
  try {
    const [pts, stars, crown] = await redis([['ZMSCORE', 'gc:rk:pts', ...pids], ['HMGET', 'gc:rk:stars', ...pids], ['GET', 'gc:rk:crown']]);
    const ranks = {};
    pids.forEach((pid, i) => { ranks[pid] = { pts: +(pts || [])[i] || 0, stars: +(stars || [])[i] || 0 }; });
    let c = null; try { c = crown ? JSON.parse(crown) : null; } catch (e) {}
    return { ranks, crown: c };
  } catch (e) { return {}; }
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!DB_URL || !DB_TOKEN) return res.status(503).json({ error: 'nodb' });
  try {
    const body = req.method === 'POST' ? (typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {})) : {};
    const q = req.query || {};
    const action = body.action || q.action || 'get';
    const code = String(body.code || q.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    const id = clean(body.id, 40);
    const K = 'gc:room:' + code;
    const TTL = ttlOf(code), party = PARTY[code] || null;   // party rooms keep longer (shadows the 6 h default below)
    const fail = (status, msg) => res.status(status).json({ error: msg });

    if (action === 'create') {
      const want = body.party && party ? party.rounds : ROUNDS;
      const s = body.settings || {}, rounds = Array.isArray(body.rounds) ? body.rounds.slice(0, want) : [];
      if (!id || rounds.length !== want) return fail(400, 'Bad request');
      const room = {
        hostId: id, state: 'lobby', round: 0, startedAt: 0, forceEnd: -1, createdAt: Date.now(),
        settings: { pack: clean(s.pack, 20) || 'world', move: clean(s.move, 10) || 'move', timer: body.party && party ? party.timer : Math.max(0, Math.min(600, +s.timer || 0)),
          game: GAMES.includes(s.game) ? s.game : 'geo', hard: s.hard === true, ...(body.party && party ? { party: true } : {}) },
        rounds: rounds.map(r => ({ pano: clean(r.pano, 200), heading: +r.heading || 0, lat: +r.lat, lng: +r.lng, desc: clean(r.desc, 200), region: clean(r.region, 60), ans: clean(r.ans, 40) }))
      };
      if (body.party && party) {
        // the party room has a fixed code: whoever makes it first owns it; if it already exists, just say so (the page joins)
        room.code = code; room.ownerPid = PID_RE.test(body.pid || '') ? body.pid : '';
        const [ok] = await redis([['SET', K, JSON.stringify(room), 'NX', 'EX', TTL]]);
        if (ok !== 'OK') return res.status(200).json({ code, exists: true });
        await redis([['HSET', K + ':p', id, playerJson(clean(body.name, 24) || 'Host', body.pid)], ['EXPIRE', K + ':p', TTL], ['SET', K + ':h', String(Date.now()), 'EX', TTL]]);
        return res.status(200).json({ code });
      }
      for (let tries = 0; tries < 8; tries++) {
        room.code = Array.from({ length: 4 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
        const RK = 'gc:room:' + room.code;
        const [ok] = await redis([['SET', RK, JSON.stringify(room), 'NX', 'EX', TTL]]);
        if (ok === 'OK') {
          await redis([['HSET', RK + ':p', id, playerJson(clean(body.name, 24) || 'Host', body.pid)], ['EXPIRE', RK + ':p', TTL], ['SET', RK + ':h', String(Date.now()), 'EX', TTL]]);
          return res.status(200).json({ code: room.code });
        }
      }
      return fail(500, 'Could not create a room, try again');
    }

    if (!code) return fail(400, 'Missing room code');
    const data = await load(code);
    const room = data.room;
    if (!room) return fail(404, 'Room not found. It may have expired.');

    if (action === 'get') {
      // party room: the owner's device always takes host back (they run the big screen)
      if (party && room.settings.party && room.ownerPid && id && id !== room.hostId && data.players[id] &&
          data.players[id].pid === room.ownerPid && PID_RE.test(body.pid || '') && body.pid === room.ownerPid) {
        room.hostId = id; await redis([['SET', K + ':h', String(Date.now()), 'EX', TTL]]); await saveRoom(room);
      }
      // host check-in / hand-off: the host's polls stamp hostSeen (at most every 10 s); if the host goes quiet for 30 s
      // (5 min if their page was hidden at the last check-in, so looking away doesn't cost them host),
      // a joined player who is still active (lobby: any; play: guessed this or last round) becomes the host
      // Geo Clue only: the Name That Team / Hometown Heroes pages can't redraw after a host change
      // party rooms also hand host on from the final screen, so someone can still press Reset if the host's computer is gone
      const partyEnd = room.settings.party && party && room.state === 'final';
      if (id && (room.settings.game || 'geo') === 'geo' && (room.state === 'lobby' || room.state === 'play' || partyEnd)) {
        // hostSeen lives in its own key (gc:room:CODE:h) so a check-in never rewrites the room JSON over a host action
        const now = Date.now(), seen = data.hostSeen || room.createdAt || 0, HK = K + ':h';
        const away = body.away === true;
        if (id === room.hostId) {
          // check in every 10 s, and straight away when the page is hidden or shown again
          if (now - seen > HOST_SEEN_EVERY || away !== data.hostAway) await redis([['SET', HK, now + (away ? 'a' : ''), 'EX', TTL]]);
        } else if (now - seen > (data.hostAway ? HOST_AWAY_GONE : HOST_GONE) && data.players[id] &&
            (room.state === 'lobby' || partyEnd || data.guesses[room.round + ':' + id] || data.guesses[(room.round - 1) + ':' + id])) {
          room.hostId = id; await redis([['SET', HK, String(now), 'EX', TTL]]); await saveRoom(room);
        }
      }
      return res.status(200).json({ ...data, ...(await ranksFor(room, data.players)), now: Date.now() });
    }

    if (action === 'join') {
      if (!id) return fail(400, 'Bad request');
      // the page says which game it is: a room for another game isn't joined here, so the page can hand
      // over to the right one without leaving a "ghost" player behind (older pages send no game and just join)
      const game = room.settings.game || 'geo';
      if (body.game != null && body.game !== game) return res.status(200).json({ ok: false, game });
      if (!data.players[id]) {
        const max = room.settings.party && party ? party.max : MAX_PLAYERS;
        // party room: open in any state, so the owner (or anyone) can get back in after a finished game and the owner can reset it
        if (room.state !== 'lobby' && !(room.settings.party && party)) return fail(409, 'That game has already started.');
        if (Object.keys(data.players).length >= max) return fail(409, `Room is full (max ${max}).`);
      }
      await redis([['HSET', K + ':p', id, playerJson(clean(body.name, 24) || 'Player', body.pid)], ['EXPIRE', K + ':p', TTL]]);
      return res.status(200).json({ ok: true, game });
    }

    if (action === 'guess') {
      const round = +body.round;
      if (room.state !== 'play' || room.round !== round) return fail(409, 'Round is over');
      if (!data.players[id]) return fail(403, 'Not in this room');
      if (room.settings.party && id === room.hostId) return fail(409, 'The host is watching this game');
      const g = { pts: Math.max(0, Math.min(5000, Math.round(+body.pts || 0))), km: body.km == null || !isFinite(+body.km) ? null : Math.max(0, +body.km),
        lat: body.lat == null ? null : +body.lat, lng: body.lng == null ? null : +body.lng,
        pick: body.pick == null ? null : clean(body.pick, 40), t: Math.max(0, Date.now() - (room.startedAt || 0)) };
      await redis([['HSETNX', K + ':g', round + ':' + id, JSON.stringify(g)], ['EXPIRE', K + ':g', TTL]]);
      return res.status(200).json({ ok: true });
    }

    if (action === 'chat') {
      if (!data.players[id]) return fail(403, 'Not in this room');
      const text = String(body.text || '').replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 200);   // the page escapes it when showing
      if (!text) return fail(400, 'Empty message');
      if (data.chat.length >= MAX_CHAT) return fail(409, 'Chat is full for this room');
      const now = Date.now(), mine = data.chat.filter(m => m.id === id);
      if (mine.length && now - mine[mine.length - 1].ts < 1000) return fail(429, 'Slow down a little');
      const msg = { id, n: data.players[id].name, t: text, ts: now };
      await redis([['HSET', K + ':c', now.toString(36) + ':' + id, JSON.stringify(msg)], ['EXPIRE', K + ':c', TTL]]);
      return res.status(200).json({ ok: true });
    }

    if (action === 'askhost') {
      // a player asks the host to hand host to someone (themselves included); the host answers yes (sethost) or no (denyhost).
      // Kept in its own key (gc:room:CODE:a, gone after 60 s) so a player never rewrites the room JSON over a host action
      const to = clean(body.to, 40), ask = data.hostAsk;
      if ((room.settings.game || 'geo') !== 'geo') return fail(400, 'Not available in this game');
      if (room.state === 'final') return fail(409, 'The game is over');
      if (!data.players[id]) return fail(403, 'Not in this room');
      if (id === room.hostId) return fail(400, 'You are the host');
      if (!data.players[to] || to === room.hostId) return fail(400, 'That player is not in this room');
      if (ask && ask.from === id && Date.now() - ask.at < 5000) return fail(429, 'Slow down a little');
      // one open request at a time, so a second ask can't wipe out the first before the host answers
      if (ask && ask.from !== id && data.players[ask.from] && data.players[ask.to] && ask.to !== room.hostId) return fail(409, 'Someone already asked. Try again in a minute.');
      await redis([['SET', K + ':a', JSON.stringify({ from: id, to, at: Date.now() }), 'EX', 60]]);
      return res.status(200).json({ ok: true });
    }

    // host-only actions
    if (id !== room.hostId) return fail(403, 'Only the host can do that');
    if (action === 'denyhost') {
      await redis([['DEL', K + ':a']]);
      return res.status(200).json({ ok: true });
    }
    if (action === 'start') {
      if (room.state !== 'lobby') return res.status(200).json({ ok: true });
      Object.assign(room, { state: 'play', round: 0, startedAt: Date.now() });
    } else if (action === 'next') {
      if (room.state === 'final') return res.status(200).json({ ok: true });
      if (room.round >= (room.rounds || []).length - 1) {
        room.state = 'final';
        let first = true;
        // a database hiccup while awarding must not leave the room stuck before the final screen
        try { first = await awardGame(room, data); } catch (e) { room.ranked = { skip: 'error', n: 0 }; }
        if (!first) return res.status(200).json({ ok: true });   // another request is handing out the points right now
      } else Object.assign(room, { round: room.round + 1, startedAt: Date.now() });
    } else if (action === 'reset') {
      // party rooms only: back to the lobby with the same places, scores wiped (to test first, or play again)
      if (!room.settings.party) return fail(400, 'Not available in this room');
      Object.assign(room, { state: 'lobby', round: 0, startedAt: 0, forceEnd: -1 }); delete room.ranked;
      if (party) room.settings.timer = party.timer;   // back to the party's round timer
      await redis([['DEL', K + ':g', K + ':r']]);
    } else if (action === 'endround') {
      room.forceEnd = room.round;
    } else if (action === 'kick') {
      // host removes a player (a ghost tab, or someone who shouldn't be there); Geo Clue rooms only, not after the final
      const to = clean(body.to, 40);
      if ((room.settings.game || 'geo') !== 'geo') return fail(400, 'Not available in this game');
      if (room.state === 'final') return fail(409, 'The game is over');
      if (!data.players[to] || to === id) return fail(400, 'That player is not in this room');
      await redis([['HDEL', K + ':p', to]]);
      return res.status(200).json({ ok: true });
    } else if (action === 'sethost') {
      // host hands host to another player (Geo Clue only: the other pages can't redraw after a host change)
      const to = clean(body.to, 40);
      if ((room.settings.game || 'geo') !== 'geo') return fail(400, 'Not available in this game');
      if (room.state === 'final') return fail(409, 'The game is over');
      if (!data.players[to] || to === id) return fail(400, 'That player is not in this room');
      room.hostId = to;
      await redis([['SET', K + ':h', String(Date.now()), 'EX', TTL], ['DEL', K + ':a']]);   // fresh check-in so the new host isn't handed off at once; any open request is answered
    } else if (action === 'settings') {
      if (room.state !== 'lobby') return fail(409, 'The game has already started');
      const s = body.settings || {};
      if (s.timer != null) room.settings.timer = Math.max(0, Math.min(600, +s.timer || 0));
      if (['move', 'nomove', 'nmpz'].includes(s.move)) room.settings.move = s.move;
      if (typeof s.hard === 'boolean') room.settings.hard = s.hard;
    } else return fail(400, 'Unknown action');
    await saveRoom(room);
    return res.status(200).json({ ok: true });
  } catch (e) {
    return res.status(500).json({ error: e.message || 'Server error' });
  }
};
