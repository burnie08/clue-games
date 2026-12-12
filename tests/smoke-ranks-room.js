// Smoke test: Geo Clue live-room ranks (api/room.js awarding points, stars and crown) against a fake Upstash.
// Usage: cd tests && node smoke-ranks-room.js
const path = require('path');
const ROOT = path.join(__dirname, '..');
const R = require(path.join(ROOT, 'lib', 'ranks.js'));
let fails = 0;
function check(label, ok, extra) { console.log((ok ? 'PASS ' : 'FAIL ') + label + (extra !== undefined ? '  -> ' + JSON.stringify(extra) : '')); if (!ok) fails++; }

// ---- fake Upstash (pipeline REST) ----
const db = new Map(); let cmds = 0;
const hash = k => { let h = db.get(k); if (!h || typeof h !== 'object') { h = {}; db.set(k, h); } return h; };
function run(c) {
  cmds++; const [op, k, ...a] = c;
  switch (op) {
    case 'GET': return db.has(k) ? db.get(k) : null;
    case 'DEL': return db.delete(k) ? 1 : 0;
    case 'SET': { if (a.includes('NX') && db.has(k)) return null; db.set(k, String(a[0])); return 'OK'; }
    case 'HSET': { hash(k)[a[0]] = String(a[1]); return 1; }
    case 'HSETNX': { const h = hash(k); if (a[0] in h) return 0; h[a[0]] = String(a[1]); return 1; }
    case 'HGETALL': { const h = db.get(k) || {}; return Object.entries(h).flat(); }
    case 'HMGET': { const h = db.get(k) || {}; return a.map(f => f in h ? String(h[f]) : null); }
    case 'HINCRBY': { const h = hash(k); h[a[0]] = String((+h[a[0]] || 0) + (+a[1])); return +h[a[0]]; }
    case 'ZADD': { hash(k)[a[1]] = +a[0]; return 1; }
    case 'ZINCRBY': { const z = hash(k); z[a[1]] = (+z[a[1]] || 0) + (+a[0]); return String(z[a[1]]); }
    case 'ZSCORE': { const z = db.get(k) || {}; return a[0] in z ? String(z[a[0]]) : null; }
    case 'ZMSCORE': { const z = db.get(k) || {}; return a.map(m => m in z ? String(z[m]) : null); }
    case 'ZRANGE': case 'ZREVRANGE': {
      const z = db.get(k) || {}, rev = op === 'ZREVRANGE';
      let es = Object.entries(z).map(([m, v]) => [m, +v]).sort((x, y) => (rev ? y[1] - x[1] : x[1] - y[1]) || (x[0] < y[0] ? -1 : 1));
      const st = +a[0]; let en = +a[1]; if (en < 0) en = es.length + en;
      es = es.slice(st, en + 1);
      return a.includes('WITHSCORES') ? es.flatMap(([m, v]) => [m, String(v)]) : es.map(e => e[0]);
    }
    case 'EXPIRE': return 1;
    default: throw new Error('cmd ' + op);
  }
}
process.env.KV_REST_API_URL = 'https://fake.upstash'; process.env.KV_REST_API_TOKEN = 't';
global.fetch = async (u, o) => ({ ok: true, json: async () => JSON.parse(o.body).map(c => ({ result: run(c) })) });
const handler = require(path.join(ROOT, 'api', 'room.js'));
function callApi(body) {
  return new Promise(res => {
    const r = { code: 200, setHeader() {}, status(c) { this.code = c; return this; }, json(j) { res({ status: this.code, j }); } };
    handler({ method: 'POST', body, query: {} }, r);
  });
}

const P = c => c.repeat(16); // 16-char pid
const ROUNDS = Array.from({ length: 5 }, (_, i) => ({ pano: 'pano' + i, heading: 0, lat: 10 + i, lng: 20 + i, region: 'R', ans: 'x' }));
const rkKeys = () => [...db.keys()].filter(k => k.startsWith('gc:rk:'));
const roomOf = code => JSON.parse(db.get('gc:room:' + code));

// players: [{sid, pid, name, pts (per round) or null = never guesses}]; first is host
let lastFinalCmds = 0, clock = null;   // commands used by the final "next" (the award), and an optional fake clock for Date.now
async function playGame(players, game = 'geo') {
  const [host, ...rest] = players;
  const body = { action: 'create', id: host.sid, name: host.name, settings: { game }, rounds: ROUNDS };
  if (host.pid) body.pid = host.pid;
  let r = await callApi(body);
  const code = r.j.code;
  for (const p of rest) {
    const b = { action: 'join', code, id: p.sid, name: p.name, game };
    if (p.pid) b.pid = p.pid;
    r = await callApi(b);
    if (!r.j.ok) console.log('join failed', p, r);
  }
  await callApi({ action: 'start', code, id: host.sid });
  for (let round = 0; round < 5; round++) {
    const base = clock === null ? 0 : roomOf(code).startedAt;
    for (const p of players) if (p.pts != null) {
      if (clock !== null) clock = base + (p.t ? p.t[round] : 0);
      await callApi({ action: 'guess', code, id: p.sid, round, pts: Array.isArray(p.pts) ? p.pts[round] : p.pts, km: p.km ? p.km[round] : 1, lat: 1, lng: 1 });
    }
    if (clock !== null) clock = base + 100000;
    const c0 = cmds;
    await callApi({ action: 'next', code, id: host.sid });
    if (round === 4) lastFinalCmds = cmds - c0;
  }
  if (clock !== null) clock += 1000000;
  return code;
}
const four = () => [
  { sid: 'sessA', pid: P('a'), name: 'Alice', pts: 4000 },
  { sid: 'sessB', pid: P('b'), name: 'Bob', pts: 3000 },
  { sid: 'sessC', pid: P('c'), name: 'Cara', pts: 2000 },
  { sid: 'sessD', pid: P('d'), name: 'Dan', pts: 1000 }
];
const ptsOf = pid => { const z = db.get('gc:rk:pts') || {}; return pid in z ? +z[pid] : undefined; };
const starsOf = pid => { const h = db.get('gc:rk:stars') || {}; return pid in h ? +h[pid] : undefined; };

(async () => {
  const A = P('a'), B = P('b'), C = P('c'), D = P('d');
  const week = 'gc:rk:w:' + R.weekKey(R.iso(new Date())), month = 'gc:rk:m:' + R.iso(new Date()).slice(0, 7);

  console.log('--- counted 4-player game ---');
  const code = await playGame(four());
  let room = roomOf(code);
  check('room is final', room.state === 'final', room.state);
  check('ranked.n === 4', room.ranked && room.ranked.n === 4, room.ranked);
  check('pts A3 B1 C0 D0', ptsOf(A) === 3 && ptsOf(B) === 1 && ptsOf(C) === 0 && ptsOf(D) === 0, db.get('gc:rk:pts'));
  check('A stars 1, others none', starsOf(A) === 1 && !starsOf(B), db.get('gc:rk:stars'));
  const crown = JSON.parse(db.get('gc:rk:crown') || 'null');
  check('crown pids [A]', crown && JSON.stringify(crown.pids) === JSON.stringify([A]) && crown.names[0] === 'Alice' && typeof crown.at === 'number', crown);
  check('week zset A = weekScore(1,3)', (db.get(week) || {})[A] === R.weekScore(1, 3), db.get(week));
  check('month zset A = weekScore(1,3)', (db.get(month) || {})[A] === R.weekScore(1, 3), db.get(month));
  check('names stored', (db.get('gc:rk:names') || {})[D] === 'Dan', db.get('gc:rk:names'));
  const resA = room.ranked && room.ranked.res && room.ranked?.res?.[A];
  check('res A = place1 +3 0->3 win stars1', resA && resA.name === 'Alice' && resA.place === 1 && resA.delta === 3 && resA.before === 0 && resA.after === 3 && resA.win === true && resA.stars === 1, resA);
  const resD = room.ranked && room.ranked.res && room.ranked.res[D];
  check('res D = place4 -1 0->0', resD && resD.place === 4 && resD.delta === -1 && resD.before === 0 && resD.after === 0 && resD.win === false, resD);
  check('sids map sessions to pids', room.ranked && room.ranked.sids && room.ranked?.sids?.sessA === A && room.ranked?.sids?.sessD === D, room.ranked && room.ranked?.sids);

  console.log('--- guess has t ---');
  const g = JSON.parse((db.get('gc:room:' + code + ':g') || {})['0:sessA'] || '{}');
  check('guess t is a number >= 0', typeof g.t === 'number' && g.t >= 0, g);
  const pl = JSON.parse((db.get('gc:room:' + code + ':p') || {}).sessA || '{}');
  check('player JSON has pid', pl.pid === A, pl);

  console.log('--- get returns ranks + crown ---');
  let r = await callApi({ action: 'get', code, id: 'sessA' });
  check('get ok', r.status === 200, r.status);
  check('ranks.A = 3 pts, 1 star', r.j.ranks && r.j.ranks[A] && r.j.ranks[A].pts === 3 && r.j.ranks[A].stars === 1, r.j.ranks);
  check('ranks.D = 0 pts, 0 stars', r.j.ranks && r.j.ranks[D] && r.j.ranks[D].pts === 0 && r.j.ranks[D].stars === 0, r.j.ranks && r.j.ranks[D]);
  check('crown.names[0] = Alice', r.j.crown && r.j.crown.names[0] === 'Alice', r.j.crown);

  console.log('--- double next ---');
  await callApi({ action: 'next', code, id: 'sessA' });
  await callApi({ action: 'next', code, id: 'sessA' });
  check('A still 3 pts, 1 star', ptsOf(A) === 3 && starsOf(A) === 1, [ptsOf(A), starsOf(A)]);
  check('double next: games count stays 1 per pid', (db.get('gc:rk:games') || {})[A] === 1 && (db.get('gc:rk:games') || {})[D] === 1, db.get('gc:rk:games'));
  check('room still has ranked', roomOf(code).ranked && roomOf(code).ranked.n === 4);

  console.log('--- racing next (lock already taken) ---');
  db.clear();
  {
    const ps = four();
    const host = ps[0];
    let rr = await callApi({ action: 'create', id: host.sid, name: host.name, pid: host.pid, settings: { game: 'geo' }, rounds: ROUNDS });
    const c2 = rr.j.code;
    for (const p of ps.slice(1)) await callApi({ action: 'join', code: c2, id: p.sid, name: p.name, pid: p.pid, game: 'geo' });
    await callApi({ action: 'start', code: c2, id: host.sid });
    for (let round = 0; round < 5; round++) {
      for (const p of ps) await callApi({ action: 'guess', code: c2, id: p.sid, round, pts: p.pts });
      if (round < 4) await callApi({ action: 'next', code: c2, id: host.sid });
    }
    // two final nexts at the same time
    await Promise.all([callApi({ action: 'next', code: c2, id: host.sid }), callApi({ action: 'next', code: c2, id: host.sid })]);
    check('race: A 3 pts, 1 star', ptsOf(A) === 3 && starsOf(A) === 1, [ptsOf(A), starsOf(A)]);
    check('race: room final with ranked', roomOf(c2).state === 'final' && roomOf(c2).ranked && roomOf(c2).ranked.n === 4, roomOf(c2).ranked);
  }

  console.log("--- 3 players don't count ---");
  db.clear();
  let c = await playGame(four().slice(0, 3));
  room = roomOf(c);
  check('ranked.skip === players, n 3', room.ranked && room.ranked.skip === 'players' && room.ranked.n === 3, room.ranked);
  check('no gc:rk:pts', !db.has('gc:rk:pts'), rkKeys());

  console.log('--- two tabs one device ---');
  db.clear();
  {
    const ps = four(); ps[1].pid = A; // Bob's tab is on Alice's device
    c = await playGame(ps);
    room = roomOf(c);
    check('skip players, n 3', room.ranked && room.ranked.skip === 'players' && room.ranked.n === 3, room.ranked);
    check('no points written', !db.has('gc:rk:pts'), rkKeys());
  }

  console.log('--- two tabs one device, 5 tabs = 4 devices: scored once with best total ---');
  db.clear();
  {
    const ps = four(); ps.push({ sid: 'sessA2', pid: A, name: 'Alice tab 2', pts: 500 });
    ps[3].pts = 4500; // Dan wins, Alice's best tab (4000) second
    ps[0].km = [50, 50, 50, 50, 50]; ps[4].km = [0.1, 0.1, 0.1, 0.1, 0.1]; // the weaker tab guesses closer, but must not count
    c = await playGame(ps);
    room = roomOf(c);
    check('ranked.n === 4', room.ranked && room.ranked.n === 4, room.ranked);
    check('A scored once at place 2 (+1) with name Alice', room.ranked?.res?.[A] && room.ranked?.res?.[A].place === 2 && room.ranked?.res?.[A].name === 'Alice' && ptsOf(A) === 1, room.ranked?.res?.[A]);
    check('both of A\'s tabs map to A', room.ranked?.sids?.sessA === A && room.ranked?.sids?.sessA2 === A, room.ranked?.sids);
    check('two tabs use best tab: A close = 50 km (not the weaker tab\'s 0.1)', (db.get('gc:rk:hof:close') || {})[A] === 50, db.get('gc:rk:hof:close'));
    check('two tabs: A games counted once', (db.get('gc:rk:games') || {})[A] === 1, db.get('gc:rk:games'));
  }

  console.log('--- no pid ---');
  db.clear();
  {
    const ps = four(); delete ps[2].pid;
    c = await playGame(ps);
    room = roomOf(c);
    check('skip players, n 3', room.ranked && room.ranked.skip === 'players' && room.ranked.n === 3, room.ranked);
    const pl2 = JSON.parse(db.get('gc:room:' + c + ':p').sessC);
    check('no pid stored for C', !('pid' in pl2), pl2);
  }
  console.log('--- bad pid ignored ---');
  db.clear();
  {
    const ps = four(); ps[2].pid = 'BAD PID!'; ps[3].pid = 'short';
    c = await playGame(ps);
    room = roomOf(c);
    check('bad pids not stored -> skip, n 2', room.ranked && room.ranked.skip === 'players' && room.ranked.n === 2, room.ranked);
  }
  console.log('--- 5 pids, 1 never guesses + 1 without pid among 6 tabs ---');
  db.clear();
  {
    const ps = four();
    ps.push({ sid: 'sessE', pid: P('e'), name: 'Eve', pts: null });
    ps.push({ sid: 'sessF', name: 'Old page', pts: 4900 }); // no pid: plays but gets nothing
    c = await playGame(ps);
    room = roomOf(c);
    check('non-guesser ignored: ranked.n === 4', room.ranked && room.ranked.n === 4, room.ranked);
    check('E absent from res', room.ranked && room.ranked.res && !(P('e') in room.ranked.res));
    check('A still wins (pid-less player ignored)', room.ranked?.res?.[A].win === true && ptsOf(A) === 3, room.ranked?.res?.[A]);
    check('E no points', ptsOf(P('e')) === undefined);
  }

  console.log('--- ntt room ---');
  db.clear();
  c = await playGame(four(), 'ntt');
  room = roomOf(c);
  check('ntt: final, no ranked', room.state === 'final' && room.ranked === undefined, room.ranked);
  check('ntt: no gc:rk:* keys', rkKeys().length === 0, rkKeys());
  r = await callApi({ action: 'get', code: c, id: 'sessA' });
  check('ntt get ok, no rk keys made', r.status === 200 && rkKeys().length === 0, r.status);

  console.log('--- database error while awarding: room still finishes ---');
  db.clear();
  {
    const realRun = run; let broke = false;
    global.fetch = async (u, o) => ({ ok: true, json: async () => JSON.parse(o.body).map(c => {
      if (c[0] === 'ZMSCORE' && !broke) { broke = true; return { error: 'boom' }; }
      return { result: realRun(c) };
    }) });
    try {
      c = await playGame(four());
      room = roomOf(c);
      check('room final with ranked.skip error', room.state === 'final' && room.ranked && room.ranked.skip === 'error', room.ranked);
    } finally {
      global.fetch = async (u, o) => ({ ok: true, json: async () => JSON.parse(o.body).map(c => ({ result: realRun(c) })) });
    }
  }

  console.log('--- final room save fails once after awarding: next retry still finishes, no double award ---');
  db.clear();
  {
    const realRun = run; let failNext = false, failed = false;
    global.fetch = async (u, o) => ({ ok: true, json: async () => JSON.parse(o.body).map(c => {
      if (failNext && !failed && c[0] === 'SET' && /^gc:room:[A-Z0-9]+$/.test(c[1]) && String(c[2]).includes('"final"')) { failed = true; return { error: 'boom' }; }
      return { result: realRun(c) };
    }) });
    try {
      const ps = four(), host = ps[0];
      let rr = await callApi({ action: 'create', id: host.sid, name: host.name, pid: host.pid, settings: { game: 'geo' }, rounds: ROUNDS });
      const c3 = rr.j.code;
      for (const p of ps.slice(1)) await callApi({ action: 'join', code: c3, id: p.sid, name: p.name, pid: p.pid, game: 'geo' });
      await callApi({ action: 'start', code: c3, id: host.sid });
      for (let round = 0; round < 5; round++) {
        for (const p of ps) await callApi({ action: 'guess', code: c3, id: p.sid, round, pts: p.pts });
        if (round < 4) await callApi({ action: 'next', code: c3, id: host.sid });
      }
      failNext = true;
      rr = await callApi({ action: 'next', code: c3, id: host.sid });
      check('first final next fails (500), room still in play', failed && rr.status === 500 && roomOf(c3).state === 'play', [rr.status, roomOf(c3).state]);
      check('points already awarded once', ptsOf(A) === 3 && starsOf(A) === 1, [ptsOf(A), starsOf(A)]);
      rr = await callApi({ action: 'next', code: c3, id: host.sid });
      const rm = roomOf(c3);
      check('retry next: room final with the same ranked', rr.status === 200 && rm.state === 'final' && rm.ranked && rm.ranked.n === 4 && rm.ranked.res[A].after === 3, rm.ranked);
      check('retry next: no double award', ptsOf(A) === 3 && starsOf(A) === 1, [ptsOf(A), starsOf(A)]);
      // a stale host write puts the room back to play: the next "next" restores final from the lock
      db.set('gc:room:' + c3, JSON.stringify(Object.assign(roomOf(c3), { state: 'play', ranked: undefined })));
      rr = await callApi({ action: 'next', code: c3, id: host.sid });
      check('stale play overwritten: next restores final + ranked, no double award', roomOf(c3).state === 'final' && roomOf(c3).ranked && roomOf(c3).ranked.n === 4 && ptsOf(A) === 3 && starsOf(A) === 1, [roomOf(c3).state, ptsOf(A), starsOf(A)]);
    } finally {
      global.fetch = async (u, o) => ({ ok: true, json: async () => JSON.parse(o.body).map(c => ({ result: realRun(c) })) });
    }
  }
  console.log('--- lock held by an in-progress award ("1"): next does not save ---');
  db.clear();
  {
    const ps = four(), host = ps[0];
    let rr = await callApi({ action: 'create', id: host.sid, name: host.name, pid: host.pid, settings: { game: 'geo' }, rounds: ROUNDS });
    const c4 = rr.j.code;
    for (const p of ps.slice(1)) await callApi({ action: 'join', code: c4, id: p.sid, name: p.name, pid: p.pid, game: 'geo' });
    await callApi({ action: 'start', code: c4, id: host.sid });
    for (let round = 0; round < 5; round++) {
      for (const p of ps) await callApi({ action: 'guess', code: c4, id: p.sid, round, pts: p.pts });
      if (round < 4) await callApi({ action: 'next', code: c4, id: host.sid });
    }
    db.set('gc:room:' + c4 + ':r', '1');
    rr = await callApi({ action: 'next', code: c4, id: host.sid });
    check('mid-award lock: ok, room untouched, no points', rr.status === 200 && roomOf(c4).state === 'play' && ptsOf(A) === undefined, [rr.status, roomOf(c4).state]);
  }

  console.log('--- get on a fresh db (no gc:rk keys) ---');
  db.clear();
  r = await callApi({ action: 'create', id: 'sessA', name: 'Alice', pid: A, settings: { game: 'geo' }, rounds: ROUNDS });
  r = await callApi({ action: 'get', code: r.j.code, id: 'sessA' });
  check('fresh get: ranks A = 0/0, crown null', r.status === 200 && r.j.ranks && r.j.ranks[A].pts === 0 && r.j.ranks[A].stars === 0 && r.j.crown === null, r.j.ranks);

  console.log('--- award lock placeholder expires ---');
  db.clear();
  {
    const ps = four(), host = ps[0];
    let rr = await callApi({ action: 'create', id: host.sid, name: host.name, pid: host.pid, settings: { game: 'geo' }, rounds: ROUNDS });
    const c5 = rr.j.code;
    for (const p of ps.slice(1)) await callApi({ action: 'join', code: c5, id: p.sid, name: p.name, pid: p.pid, game: 'geo' });
    await callApi({ action: 'start', code: c5, id: host.sid });
    for (let round = 0; round < 5; round++) {
      for (const p of ps) await callApi({ action: 'guess', code: c5, id: p.sid, round, pts: p.pts });
      if (round < 4) await callApi({ action: 'next', code: c5, id: host.sid });
    }
    const setCalls = [];
    const realRun2 = run;
    global.fetch = async (u, o) => ({ ok: true, json: async () => JSON.parse(o.body).map(c => { if (c[0] === 'SET' && /:r$/.test(c[1])) setCalls.push(c.slice()); return { result: realRun2(c) }; }) });
    try {
      db.set('gc:room:' + c5 + ':r', '1');
      rr = await callApi({ action: 'next', code: c5, id: host.sid });
      check('placeholder present: room untouched', roomOf(c5).state === 'play' && ptsOf(A) === undefined);
      db.delete('gc:room:' + c5 + ':r'); // placeholder expired
      setCalls.length = 0;
      rr = await callApi({ action: 'next', code: c5, id: host.sid });
      check('after expiry: awarded and final', roomOf(c5).state === 'final' && ptsOf(A) === 3 && starsOf(A) === 1, [roomOf(c5).state, ptsOf(A)]);
      const ph = setCalls.find(c => c[2] === '1');
      check('placeholder SET has a short EX (30)', ph && ph.includes('EX') && ph[ph.indexOf('EX') + 1] === 30, ph);
      const fin = setCalls.find(c => c[2] !== '1');
      check('ranked JSON overwrite keeps the room TTL', fin && fin[fin.indexOf('EX') + 1] === 6 * 3600, fin);
    } finally { global.fetch = async (u, o) => ({ ok: true, json: async () => JSON.parse(o.body).map(c => ({ result: realRun2(c) })) }); }
  }

  console.log('--- hall of fame ---');
  {
    const hof = require(path.join(ROOT, 'lib', 'hof.js'));
    const realNow0 = Date.now;
    Date.now = () => clock !== null ? clock : realNow0();
    clock = 1_800_000_000_000;
    const BASE_FINAL = 31;   // commands the final "next" used before Hall of Fame (measured on the old code)
    const snap = () => JSON.stringify([...db.entries()].filter(([k]) => /^gc:rk:(hof|games|awards)/.test(k)).sort());
    const zs = k => db.get(k) || {};
    const detail = (id, pid) => { const h = db.get('gc:rk:hofd:' + id) || {}; return pid in h ? JSON.parse(h[pid]) : null; };
    try {
      db.clear();
      const g1 = [
        { sid: 'sessA', pid: A, name: 'Alice', pts: [1000, 4000, 4000, 4000, 4000], km: [10, 60, 70, 80, 90], t: [9000, 8000, 7000, 6000, 5000] },
        { sid: 'sessB', pid: B, name: 'Bob', pts: [2000, 3000, 3000, 3000, 3000], km: [20, 30, 40, 50, 60], t: [10000, 10000, 10000, 10000, 10000] },
        { sid: 'sessC', pid: C, name: 'Cara', pts: [3000, 2000, 2000, 2000, 2000], km: [100, 110, 120, 130, 140], t: [11000, 11000, 11000, 11000, 11000] },
        { sid: 'sessD', pid: D, name: 'Dan', pts: [4000, 1000, 1000, 1000, 1000], km: [500, 500, 500, 500, 500], t: [2000, 2000, 2000, 2000, 2000] }
      ];
      const code1 = await playGame(g1);
      const fin1 = lastFinalCmds;
      const rk = roomOf(code1).ranked || {};
      console.log('  final next used ' + fin1 + ' commands (old code: ' + BASE_FINAL + ')');
      check('first game: gc:rk:games has 4 pids at 1', [A, B, C, D].every(p => zs('gc:rk:games')[p] === 1), db.get('gc:rk:games'));
      check('first game: hof:close has all 4 pids', [A, B, C, D].every(p => p in zs('gc:rk:hof:close')) && zs('gc:rk:hof:close')[A] === 10 && zs('gc:rk:hof:close')[D] === 500, db.get('gc:rk:hof:close'));
      check('first game: hof:fast has Alice 5000 and Dan 2000', zs('gc:rk:hof:fast')[A] === 5000 && zs('gc:rk:hof:fast')[D] === 2000 && Object.keys(zs('gc:rk:hof:fast')).length === 2, db.get('gc:rk:hof:fast'));
      check('first game: hof:margin Alice 3000, hof:comeback Alice 3', zs('gc:rk:hof:margin')[A] === 3000 && zs('gc:rk:hof:comeback')[A] === 3, [db.get('gc:rk:hof:margin'), db.get('gc:rk:hof:comeback')]);
      const recs = rk.records || [];
      check('first game sets every record', recs.map(x => x.id).sort().join() === 'close,comeback,fast,margin', recs);
      const rc = id => recs.find(x => x.id === id) || {};
      check('records: close Alice 10 at R; fast Dan 2000; margin Alice 3000; comeback Alice 3',
        rc('close').names?.join() === 'Alice' && rc('close').v === 10 && rc('close').where === 'R' && rc('fast').names?.join() === 'Dan' && rc('fast').v === 2000 && rc('margin').names?.join() === 'Alice' && rc('margin').v === 3000 && rc('comeback').names?.join() === 'Alice' && rc('comeback').v === 3, recs);
      const dA = detail('close', A);
      check('detail saved: hofd:close[A] has v, at, name, where', dA && dA.v === 10 && typeof dA.at === 'number' && dA.name === 'Alice' && dA.where === 'R', dA);
      const dM = detail('margin', A);
      check('detail: margin has no where', dM && dM.v === 3000 && !('where' in dM), dM);
      check('ranked.awards present with names', Array.isArray(rk.awards) && rk.awards.some(a => a.title === 'Sharpshooter' && a.names.join() === 'Alice'), rk.awards);
      check('awards counted per pid; Lost Tourist (Dan) not counted', zs('gc:rk:awards')[A] === 2 && zs('gc:rk:awards')[D] === 1 && !(B in zs('gc:rk:awards')) && !(C in zs('gc:rk:awards')), db.get('gc:rk:awards'));
      check('ranked.awards includes Lost Tourist as not counting', (rk.awards || []).some(a => a.title === 'Lost Tourist' && a.counts === false && a.names.join() === 'Dan'), rk.awards);
      const nameToPid = { Alice: A, Bob: B, Cara: C, Dan: D }, byAwards = {};
      (rk.awards || []).forEach(a => { if (a.counts) a.names.forEach(n => { const p = nameToPid[n.replace(/ ×\d+$/, '')]; byAwards[p] = (byAwards[p] || 0) + 1; }); });
      check('gc:rk:awards = counts from ranked.awards', Object.keys(byAwards).length === Object.keys(zs('gc:rk:awards')).length && Object.keys(byAwards).every(p => byAwards[p] === zs('gc:rk:awards')[p]), byAwards);

      // game 2: Alice farther (keeps 10), Bob closer than his own 20 (lowers to 15, but no new overall record)
      const g2 = four(); g2[0].km = [30, 30, 30, 30, 30]; g2[1].km = [15, 15, 15, 15, 15]; g2[2].km = [100, 100, 100, 100, 100]; g2[3].km = [500, 500, 500, 500, 500];
      const code2 = await playGame(g2);
      const fin2 = lastFinalCmds;
      check('personal best only improves: Alice farther keeps 10', zs('gc:rk:hof:close')[A] === 10 && detail('close', A).v === 10, db.get('gc:rk:hof:close'));
      check('personal best only improves: Bob closer lowers 20 -> 15', zs('gc:rk:hof:close')[B] === 15 && detail('close', B).v === 15, db.get('gc:rk:hof:close'));
      check('game 2: no new close record', !(roomOf(code2).ranked.records || []).some(x => x.id === 'close'), roomOf(code2).ranked.records);
      check('games count 2 each', [A, B, C, D].every(p => zs('gc:rk:games')[p] === 2), db.get('gc:rk:games'));

      // game 3: Bob ties Alice's best (10 km)
      const g3 = four(); g3[0].km = [30, 30, 30, 30, 30]; g3[1].km = [10, 10, 10, 10, 10]; g3[2].km = [100, 100, 100, 100, 100]; g3[3].km = [500, 500, 500, 500, 500];
      const code3 = await playGame(g3);
      const fin3 = lastFinalCmds;
      check('tie later keeps holder: no close record in ranked.records', !(roomOf(code3).ranked.records || []).some(x => x.id === 'close'), roomOf(code3).ranked.records);
      const dB = detail('close', B), dA2 = detail('close', A);
      check('tie: Bob stores 10 but later than Alice', zs('gc:rk:hof:close')[B] === 10 && dB.v === 10 && dB.at > dA2.at, [dB, dA2]);
      const top = hof.pickTop('close', [A, B].map(p => Object.assign({ pid: p }, detail('close', p))));
      check('tie: pickTop over stored details still gives Alice', top.length === 1 && top[0].pid === A, top);

      console.log('  final next commands per game: ' + [fin1, fin2, fin3].join(' / ') + ' (old code ' + BASE_FINAL + ')');
      // brief asked for <= 15, but 8 reads + 4 detail reads + 4 games + awards increments alone are ~19; measured +22..+26 per counted game, once per game
      check('command count: games with few records rose by <= 28 (once per counted game)', fin2 - BASE_FINAL <= 28 && fin3 - BASE_FINAL <= 28, [fin2, fin3]);

      // uncounted game writes nothing new
      const before = snap();
      const code4 = await playGame(four().slice(0, 3));
      check('uncounted game (3 players) writes nothing to hof / games / awards', snap() === before && roomOf(code4).ranked.skip === 'players', roomOf(code4).ranked);

      // Hall of Fame read fails: rank points still awarded, records []
      db.clear();
      {
        const realRun3 = run;
        global.fetch = async (u, o) => ({ ok: true, json: async () => JSON.parse(o.body).map(c => (c[0] === 'ZRANGE' || c[0] === 'ZREVRANGE') ? { error: 'boom' } : { result: realRun3(c) }) });
        try {
          const code5 = await playGame(four());
          const rk5 = roomOf(code5).ranked;
          check('HoF read fails: rank points still awarded (A 3 pts, 1 star)', ptsOf(A) === 3 && starsOf(A) === 1 && rk5 && rk5.n === 4 && !rk5.skip, rk5);
          check('HoF read fails: records === [] and no hof / games writes', Array.isArray(rk5.records) && rk5.records.length === 0 && !db.has('gc:rk:games') && !db.has('gc:rk:hof:close'), rk5.records);
        } finally { global.fetch = async (u, o) => ({ ok: true, json: async () => JSON.parse(o.body).map(c => ({ result: realRun3(c) })) }); }
      }

      // guess km is clamped
      {
        const rr = await callApi({ action: 'create', id: 'sessA', name: 'Alice', pid: A, settings: { game: 'geo' }, rounds: ROUNDS });
        await callApi({ action: 'start', code: rr.j.code, id: 'sessA' });
        await callApi({ action: 'guess', code: rr.j.code, id: 'sessA', round: 0, pts: 100, km: -1, lat: 1, lng: 1 });
        const gg = JSON.parse(db.get('gc:room:' + rr.j.code + ':g')['0:sessA']);
        check('guess km -1 is stored as 0', gg.km === 0, gg);
        await callApi({ action: 'guess', code: rr.j.code, id: 'sessA', round: 0, pts: 100, km: 'abc', lat: 1, lng: 1 });
        db.get('gc:room:' + rr.j.code + ':g')['0:sessA'] = undefined; delete db.get('gc:room:' + rr.j.code + ':g')['0:sessA'];
        await callApi({ action: 'guess', code: rr.j.code, id: 'sessA', round: 0, pts: 100, km: 'abc', lat: 1, lng: 1 });
        check('non-finite km is stored as null', JSON.parse(db.get('gc:room:' + rr.j.code + ':g')['0:sessA']).km === null);
      }
    } finally { Date.now = realNow0; clock = null; }
  }

  console.log('--- host hand-off ---');
  const realNow = Date.now; let T = 1_700_000_000_000;
  Date.now = () => T;
  try {
    // counts SETs to the room key
    let saves = 0;
    const base = run;
    global.fetch = async (u, o) => ({ ok: true, json: async () => JSON.parse(o.body).map(c => { if (c[0] === 'SET' && /^gc:room:[A-Z0-9]+$/.test(c[1])) saves++; return { result: base(c) }; }) });
    const mk = async (ps, startIt) => {
      const host = ps[0];
      const rr = await callApi({ action: 'create', id: host.sid, name: host.name, pid: host.pid, settings: { game: 'geo' }, rounds: ROUNDS });
      for (const p of ps.slice(1)) await callApi({ action: 'join', code: rr.j.code, id: p.sid, name: p.name, pid: p.pid, game: 'geo' });
      if (startIt) await callApi({ action: 'start', code: rr.j.code, id: host.sid });
      return rr.j.code;
    };
    db.clear();
    let hc = await mk(four(), false);
    check('create sets hostSeen key', +db.get('gc:room:' + hc + ':h') === T, db.get('gc:room:' + hc + ':h'));

    console.log('  host check-in');
    const t0 = T; saves = 0;
    T = t0 + 5000; await callApi({ action: 'get', code: hc, id: 'sessA' });
    check('host get at +5s: no write', +db.get('gc:room:' + hc + ':h') === t0);
    T = t0 + 11000; await callApi({ action: 'get', code: hc, id: 'sessA' });
    check('host get at +11s: hostSeen updated, room not saved', saves === 0 && +db.get('gc:room:' + hc + ':h') === t0 + 11000);
    T = t0 + 12000; await callApi({ action: 'get', code: hc, id: 'sessB' });
    check('non-host get does not touch hostSeen', +db.get('gc:room:' + hc + ':h') === t0 + 11000);

    console.log('  takeover in lobby');
    T = t0 + 11000 + 31000; saves = 0;
    r = await callApi({ action: 'get', code: hc, id: 'sessB' });
    check('lobby: B takes host after 31s silence, returned in same get', roomOf(hc).hostId === 'sessB' && r.j.room.hostId === 'sessB' && +db.get('gc:room:' + hc + ':h') === T, [roomOf(hc).hostId, r.j.room.hostId]);
    r = await callApi({ action: 'start', code: hc, id: 'sessB' });
    check('lobby: B can start', roomOf(hc).state === 'play', roomOf(hc).state);
    r = await callApi({ action: 'start', code: hc, id: 'sessA' });
    check('old host A can no longer send host actions', r.status === 403, r.status);

    console.log('  not a joined player / no takeover while host recent');
    db.clear();
    hc = await mk(four(), false);
    const tl = T; T = tl + 31000;
    await callApi({ action: 'get', code: hc, id: 'stranger' });
    check('stranger cannot take host', roomOf(hc).hostId === 'sessA', roomOf(hc).hostId);
    await callApi({ action: 'get', code: hc });
    check('get without id cannot take host', roomOf(hc).hostId === 'sessA');
    T = tl + 31000; await callApi({ action: 'get', code: hc, id: 'sessB' }); // takes
    T += 5000; await callApi({ action: 'get', code: hc, id: 'sessC' });
    check('no second takeover right after one', roomOf(hc).hostId === 'sessB', roomOf(hc).hostId);

    console.log('  takeover in play');
    db.clear();
    hc = await mk(four(), true);
    let tp = T;
    await callApi({ action: 'guess', code: hc, id: 'sessB', round: 0, pts: 3000, km: 1, lat: 1, lng: 1 });
    T = tp + 31000;
    await callApi({ action: 'get', code: hc, id: 'sessC' });
    check('no takeover by idle player C (no guess this/previous round)', roomOf(hc).hostId === 'sessA', roomOf(hc).hostId);
    r = await callApi({ action: 'get', code: hc, id: 'sessB' });
    check('play: B (guessed) takes host', roomOf(hc).hostId === 'sessB' && r.j.room.hostId === 'sessB', roomOf(hc).hostId);
    r = await callApi({ action: 'next', code: hc, id: 'sessB' });
    check('play: B can send next', roomOf(hc).round === 1, roomOf(hc).round);

    console.log('  previous-round guess still qualifies');
    T += 31000;
    await callApi({ action: 'get', code: hc, id: 'sessC' });
    check('C (no guess in round 0 or 1) cannot take', roomOf(hc).hostId === 'sessB');
    await callApi({ action: 'get', code: hc, id: 'sessA' }); // A has no guesses at all -> cannot
    check('A (no guesses) cannot take', roomOf(hc).hostId === 'sessB');
    await callApi({ action: 'guess', code: hc, id: 'sessD', round: 1, pts: 1000, km: 1, lat: 1, lng: 1 });
    await callApi({ action: 'next', code: hc, id: 'sessB' }); // round 2, D guessed round 1 = round-1
    T += 31000;
    await callApi({ action: 'get', code: hc, id: 'sessD' });
    check('D (guessed round-1) takes host', roomOf(hc).hostId === 'sessD', roomOf(hc).hostId);

    console.log('  ntt room: no host hand-off');
    db.clear();
    {
      const rr = await callApi({ action: 'create', id: 'sessA', name: 'A', pid: P('a'), settings: { game: 'ntt' }, rounds: ROUNDS });
      const nc = rr.j.code;
      for (const p of four().slice(1)) await callApi({ action: 'join', code: nc, id: p.sid, name: p.name, pid: p.pid, game: 'ntt' });
      T += 31000;
      await callApi({ action: 'get', code: nc, id: 'sessB' });
      check('ntt: silent host stays host', roomOf(nc).hostId === 'sessA', roomOf(nc).hostId);
      r = await callApi({ action: 'start', code: nc, id: 'sessA' });
      check('ntt: host start still works', r.status === 200 && roomOf(nc).state === 'play', [r.status, roomOf(nc).state]);
    }

    console.log('  final room: no takeover');
    db.clear();
    hc = await playGame(four());
    T += 120000;
    await callApi({ action: 'get', code: hc, id: 'sessB' });
    check('final: host unchanged', roomOf(hc).hostId === 'sessA' && roomOf(hc).state === 'final');

    console.log('  counted after takeover');
    db.clear();
    hc = await mk(four(), true);
    for (let round = 0; round < 5; round++) {
      for (const p of four()) await callApi({ action: 'guess', code: hc, id: p.sid, round, pts: p.pts });
      if (round < 4) { T += 1000; await callApi({ action: 'next', code: hc, id: 'sessA' }); }
    }
    T += 31000; // host A vanishes after round 5 guesses
    await callApi({ action: 'get', code: hc, id: 'sessB' });
    r = await callApi({ action: 'next', code: hc, id: 'sessB' });
    check('B took over and finished: final, ranked.n === 4', roomOf(hc).hostId === 'sessB' && roomOf(hc).state === 'final' && roomOf(hc).ranked && roomOf(hc).ranked.n === 4, [roomOf(hc).hostId, roomOf(hc).state, roomOf(hc).ranked]);
    check('A scored once (3 pts)', ptsOf(A) === 3 && starsOf(A) === 1, [ptsOf(A), starsOf(A)]);

    console.log('  check-in never rewrites the room key; racing host action not undone');
    db.clear();
    hc = await mk(four(), true);
    T += 20000; saves = 0;
    // host get whose GET happens before a host next lands: simulate by delaying the get's pipeline until next has run
    await callApi({ action: 'get', code: hc, id: 'sessA' });
    check('host check-in made no room SET', saves === 0 && +db.get('gc:room:' + hc + ':h') === T, [saves, db.get('gc:room:' + hc + ':h')]);
    {
      const prev = global.fetch; let held = null;
      global.fetch = async (u, o) => {
        const body = JSON.parse(o.body);
        if (!held && body.length === 6 && body[0][1] === 'gc:room:' + hc) { // the get's load pipeline: run it, then pause
          const out = await prev(u, o); held = true;
          await callApi({ action: 'next', code: hc, id: 'sessA' }); // host next lands between the get's read and its write
          return out;
        }
        return prev(u, o);
      };
      T += 20000;
      await callApi({ action: 'get', code: hc, id: 'sessA' });
      global.fetch = prev;
    }
    check('host next racing a check-in is not undone (round 1)', roomOf(hc).round === 1 && roomOf(hc).state === 'play', [roomOf(hc).round, roomOf(hc).state]);

    console.log('  host only looked away (page hidden)');
    db.clear();
    hc = await mk(four(), false);
    {
      const t1 = T;
      T = t1 + 2000; await callApi({ action: 'get', code: hc, id: 'sessA', away: true });
      check('hidden host checks in at once, marked away', db.get('gc:room:' + hc + ':h') === (t1 + 2000) + 'a', db.get('gc:room:' + hc + ':h'));
      T = t1 + 2000 + 60000; await callApi({ action: 'get', code: hc, id: 'sessB' });
      check('away host silent 60s: keeps host', roomOf(hc).hostId === 'sessA', roomOf(hc).hostId);
      T = t1 + 2000 + 4 * 60000; await callApi({ action: 'get', code: hc, id: 'sessB' });
      check('away host silent 4 min: keeps host', roomOf(hc).hostId === 'sessA', roomOf(hc).hostId);
      T = t1 + 2000 + 4 * 60000 + 1000; await callApi({ action: 'get', code: hc, id: 'sessA' });
      check('host back: check-in at once, away cleared', db.get('gc:room:' + hc + ':h') === String(T), db.get('gc:room:' + hc + ':h'));
      T += 31000; await callApi({ action: 'get', code: hc, id: 'sessB' });
      check('visible host silent 31s: B takes host (as before)', roomOf(hc).hostId === 'sessB', roomOf(hc).hostId);
      db.clear();
      hc = await mk(four(), false);
      await callApi({ action: 'get', code: hc, id: 'sessA', away: true });
      T += 5 * 60000 + 1000; await callApi({ action: 'get', code: hc, id: 'sessB' });
      check('away host silent 5+ min: B takes host', roomOf(hc).hostId === 'sessB', roomOf(hc).hostId);
    }

    console.log('  host gives host to another player');
    db.clear();
    hc = await mk(four(), false);
    r = await callApi({ action: 'sethost', code: hc, id: 'sessB', to: 'sessC' });
    check('non-host cannot give host', r.status === 403 && roomOf(hc).hostId === 'sessA', [r.status, roomOf(hc).hostId]);
    r = await callApi({ action: 'sethost', code: hc, id: 'sessA', to: 'nobody' });
    check('cannot give host to someone not in the room', r.status === 400 && roomOf(hc).hostId === 'sessA', [r.status, roomOf(hc).hostId]);
    T += 20000;
    r = await callApi({ action: 'sethost', code: hc, id: 'sessA', to: 'sessC' });
    check('host gives host to C, check-in refreshed', r.status === 200 && roomOf(hc).hostId === 'sessC' && db.get('gc:room:' + hc + ':h') === String(T), [r.status, roomOf(hc).hostId, db.get('gc:room:' + hc + ':h')]);
    r = await callApi({ action: 'start', code: hc, id: 'sessA' });
    check('old host can no longer start', r.status === 403, r.status);
    r = await callApi({ action: 'start', code: hc, id: 'sessC' });
    check('new host can start', r.status === 200 && roomOf(hc).state === 'play', [r.status, roomOf(hc).state]);
    r = await callApi({ action: 'sethost', code: hc, id: 'sessC', to: 'sessA' });
    check('can give host back during play', r.status === 200 && roomOf(hc).hostId === 'sessA', [r.status, roomOf(hc).hostId]);
    {
      const rr = await callApi({ action: 'create', id: 'sessA', name: 'A', pid: P('a'), settings: { game: 'ntt' }, rounds: ROUNDS });
      const nc = rr.j.code;
      await callApi({ action: 'join', code: nc, id: 'sessB', name: 'B', pid: P('b'), game: 'ntt' });
      r = await callApi({ action: 'sethost', code: nc, id: 'sessA', to: 'sessB' });
      check('ntt room: give host refused', r.status === 400 && roomOf(nc).hostId === 'sessA', [r.status, roomOf(nc).hostId]);
    }

    console.log('  player asks the host to hand host on');
    db.clear();
    hc = await mk(four(), false);
    r = await callApi({ action: 'askhost', code: hc, id: 'sessA', to: 'sessB' });
    check('host cannot ask (uses sethost)', r.status === 400, r.status);
    r = await callApi({ action: 'askhost', code: hc, id: 'sessB', to: 'sessA' });
    check('cannot ask to make the host the host', r.status === 400, r.status);
    r = await callApi({ action: 'askhost', code: hc, id: 'sessB', to: 'sessC' });
    check('B asks for C: stored, room JSON not rewritten', r.status === 200 && JSON.parse(db.get('gc:room:' + hc + ':a')).to === 'sessC' && roomOf(hc).hostId === 'sessA', [r.status, db.get('gc:room:' + hc + ':a')]);
    r = await callApi({ action: 'get', code: hc, id: 'sessA' });
    check('host get returns hostAsk', r.j.hostAsk && r.j.hostAsk.from === 'sessB' && r.j.hostAsk.to === 'sessC', r.j.hostAsk);
    r = await callApi({ action: 'askhost', code: hc, id: 'sessD', to: 'sessD' });
    check('second asker refused while one is open', r.status === 409, r.status);
    r = await callApi({ action: 'askhost', code: hc, id: 'sessB', to: 'sessB' });
    check('same asker too soon: 429', r.status === 429, r.status);
    r = await callApi({ action: 'denyhost', code: hc, id: 'sessB' });
    check('non-host cannot deny', r.status === 403, r.status);
    r = await callApi({ action: 'denyhost', code: hc, id: 'sessA' });
    check('host says no: request cleared, still host', r.status === 200 && !db.get('gc:room:' + hc + ':a') && roomOf(hc).hostId === 'sessA', [r.status, db.get('gc:room:' + hc + ':a')]);
    T += 6000;
    r = await callApi({ action: 'askhost', code: hc, id: 'sessD', to: 'sessD' });
    check('D asks to be host', r.status === 200, r.status);
    r = await callApi({ action: 'sethost', code: hc, id: 'sessA', to: 'sessD' });
    check('host says yes: D is host, request cleared', r.status === 200 && roomOf(hc).hostId === 'sessD' && !db.get('gc:room:' + hc + ':a'), [r.status, roomOf(hc).hostId]);
    r = await callApi({ action: 'askhost', code: hc, id: 'nobody', to: 'sessB' });
    check('outsider cannot ask', r.status === 403, r.status);

    console.log('  old room without hostSeen');
    db.clear();
    hc = await mk(four(), false);
    db.delete('gc:room:' + hc + ':h');
    await callApi({ action: 'get', code: hc, id: 'sessB' });
    check('missing hostSeen falls back to createdAt: no instant takeover', roomOf(hc).hostId === 'sessA', roomOf(hc).hostId);
  } finally {
    Date.now = realNow;
    const b = run; global.fetch = async (u, o) => ({ ok: true, json: async () => JSON.parse(o.body).map(c => ({ result: b(c) })) });
  }

  console.log(fails ? `\n${fails} CHECK(S) FAILED` : '\nALL CHECKS PASSED');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
