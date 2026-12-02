// Smoke test: Geo Clue leaderboard (api/board.js) against a fake Upstash. Prints each step with PASS/FAIL.
// Usage: cd tests && npm install && node smoke-board.js
const path = require('path');
const ROOT = path.join(__dirname, '..');
let fails = 0;
function check(label, ok, extra) { console.log((ok ? 'PASS ' : 'FAIL ') + label + (extra !== undefined ? '  -> ' + JSON.stringify(extra) : '')); if (!ok) fails++; }

// ---- fake Upstash (pipeline REST) ----
const db = new Map(); let cmds = 0, failZincr = 0;
const hash = k => { let h = db.get(k); if (!h) { h = {}; db.set(k, h); } return h; };
const zsorted = k => Object.entries(db.get(k) || {}).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? 1 : -1));
function run(c) {
  cmds++; const [op, k, ...a] = c;
  switch (op) {
    case 'HSETNX': { const h = hash(k); if (a[0] in h) return 0; h[a[0]] = a[1]; return 1; }
    case 'HSET': { hash(k)[a[0]] = a[1]; return 1; }
    case 'HGET': { const h = db.get(k) || {}; return a[0] in h ? String(h[a[0]]) : null; }
    case 'HMGET': { const h = db.get(k) || {}; return a.map(f => f in h ? String(h[f]) : null); }
    case 'HINCRBY': { const h = hash(k); h[a[0]] = (+h[a[0]] || 0) + (+a[1]); return h[a[0]]; }
    case 'HDEL': { const h = db.get(k) || {}; return delete h[a[0]] ? 1 : 0; }
    case 'ZINCRBY': { if (failZincr > 0) { failZincr--; throw new Error('boom'); } const z = hash(k); z[a[1]] = (+z[a[1]] || 0) + (+a[0]); return String(z[a[1]]); }
    case 'ZADD': { hash(k)[a[1]] = +a[0]; return 1; }
    case 'ZSCORE': { const z = db.get(k) || {}; return a[0] in z ? String(z[a[0]]) : null; }
    case 'ZREVRANK': { const i = zsorted(k).findIndex(e => e[0] === a[0]); return i < 0 ? null : i; }
    case 'ZREVRANGE': { const s = zsorted(k).slice(+a[0], +a[1] + 1); return String(a[2]).toUpperCase() === 'WITHSCORES' ? s.flatMap(e => [e[0], String(e[1])]) : s.map(e => e[0]); }
    case 'ZMSCORE': { const z = db.get(k) || {}; return a.map(m => m in z ? String(z[m]) : null); }
    case 'GET': { const v = db.get(k); return typeof v === 'string' ? v : null; }
    case 'EXPIRE': return 1;
    default: throw new Error('cmd ' + op);
  }
}
process.env.KV_REST_API_URL = 'https://fake.upstash'; process.env.KV_REST_API_TOKEN = 't';
global.fetch = async (u, o) => ({ ok: true, json: async () => JSON.parse(o.body).map(c => ({ result: run(c) })) });
const board = require(path.join(ROOT, 'api', 'board.js'));
function call(method, bodyOrQuery) {
  return new Promise(res => {
    const r = { code: 200, setHeader() {}, status(c) { this.code = c; return this; }, json(j) { res({ status: this.code, j }); } };
    board(method === 'POST' ? { method, body: bodyOrQuery, query: {} } : { method, query: bodyOrQuery || {} }, r);
  });
}
const submit = (pid, name, date, pts) => call('POST', { action: 'submit', pid, name, date, pts });
const get = (pid, d) => call('GET', d === undefined ? { pid } : { pid, d });

// ---- date helpers (real clock + faked clock) ----
const RealDate = Date;
const iso = d => d.toISOString().slice(0, 10);
const dayOffset = n => iso(new RealDate(RealDate.now() + n * 86400000));
function fakeNow(isoDate) {
  global.Date = class extends RealDate {
    constructor(...a) { if (a.length) super(...a); else super(isoDate + 'T12:00:00Z'); }
    static now() { return new RealDate(isoDate + 'T12:00:00Z').getTime(); }
  };
}
function realNow() { global.Date = RealDate; }

async function serverTests() {
  console.log('--- weekKey ---');
  check("weekKey('2026-12-03') = 2026-11-30", board.weekKey('2026-12-03') === '2026-11-30', board.weekKey('2026-12-03'));
  check("weekKey('2026-11-30') = 2026-11-30", board.weekKey('2026-11-30') === '2026-11-30', board.weekKey('2026-11-30'));
  check("weekKey('2026-12-06') = 2026-11-30", board.weekKey('2026-12-06') === '2026-11-30', board.weekKey('2026-12-06'));

  const today = dayOffset(0), yest = dayOffset(-1);
  console.log('--- two players, week ranking ---');
  let r = await submit('playeraaa1', 'Alice', today, 20000); check('A submit 20000 ok+added', r.status === 200 && r.j.added === true, r);
  r = await submit('playerbbb1', 'Bob', today, 15000); check('B submit 15000 ok+added', r.status === 200 && r.j.added === true, r);
  r = await get('playeraaa1');
  const wt = r.j.week.top;
  check('week top = A then B ranks 1,2', wt.length === 2 && wt[0].name === 'Alice' && wt[0].rank === 1 && wt[1].name === 'Bob' && wt[1].rank === 2 && wt[0].score === 20000, wt);
  check('week me = A rank 1', r.j.week.me && r.j.week.me.rank === 1 && r.j.week.me.score === 20000, r.j.week.me);
  check('month present', r.j.month.top.length === 2 && /^\d{4}-\d{2}$/.test(r.j.month.key), r.j.month);

  console.log('--- duplicate / validation ---');
  r = await submit('playeraaa1', 'Alice', today, 25000); check('A again -> added:false', r.status === 200 && r.j.added === false, r);
  r = await get('playeraaa1'); check('A total still 20000', r.j.week.me.score === 20000, r.j.week.me);
  r = await submit('playerccc1', 'C', today, 99999); check('pts 99999 -> 400', r.status === 400, r);
  r = await submit('playerccc1', 'C', today, -5); check('pts -5 -> 400', r.status === 400, r);
  r = await submit('playerccc1', 'C', today, 12.5); check('pts 12.5 -> 400', r.status === 400, r);
  r = await submit('playerccc1', 'C', dayOffset(-5), 1000); check('date 5 days ago -> 400', r.status === 400, r);
  r = await submit('playerccc1', 'C', 'not-a-date', 1000); check('bad date -> 400', r.status === 400, r);
  r = await submit('', 'C', today, 1000); check('missing pid -> 400', r.status === 400, r);
  r = await submit('bad pid!', 'C', today, 1000); check('invalid pid chars -> 400', r.status === 400, r);
  r = await submit('playerddd1', 'x'.repeat(500), today, 500); check('500-char name accepted', r.status === 200, r);
  r = await get('playerddd1'); check('name stored as first 24 chars', r.j.week.me && r.j.week.me.name === 'x'.repeat(24), r.j.week.me && r.j.week.me.name.length);
  r = await submit('playereee1', 'Eve', yest, 700); check('yesterday accepted', r.status === 200 && r.j.added === true, r);
  r = await submit('playerfff1', '  Fay  ', today, 600); check('trim player submit ok', r.status === 200 && r.j.added === true, r);
  r = await get('playerfff1'); check('name trimmed', r.j.week.me && r.j.week.me.name === 'Fay', r.j.week.me);

  console.log('--- Monday clock: Sunday submit lands in previous week ---');
  fakeNow('2026-03-02'); // a Monday (UTC)
  r = await submit('mondayplr1', 'Moe', '2026-03-01', 800); check('Sunday submit on Monday accepted', r.status === 200 && r.j.added === true, r);
  r = await get('mondayplr1'); // no d: server falls back to UTC today (Monday)
  check('no d: week.me null (UTC Monday is a new week)', r.j.week.me === null, r.j.week.me);
  check('month.me records it', r.j.month.me && r.j.month.me.score === 800, r.j.month.me);
  check('all.me counts 1 game', r.j.all.me && r.j.all.me.games === 1, r.j.all.me);
  r = await get('mondayplr1', '2026-03-01'); // player is still on local Sunday
  check('d = local Sunday: week.me present, week key = previous Monday', r.j.week.me && r.j.week.me.score === 800 && r.j.week.key === '2026-02-23', r.j.week);
  r = await get('mondayplr1', '2026-03-09');
  check('far-off d falls back to UTC (week.me null, key 2026-03-02)', r.j.week.me === null && r.j.week.key === '2026-03-02', r.j.week.key);
  r = await get('mondayplr1', 'garbage');
  check('bad d falls back to UTC', r.j.week.me === null && r.j.week.key === '2026-03-02', r.j.week.key);
  realNow();

  console.log('--- 12 players, top 10 + me ---');
  for (let i = 1; i <= 12; i++) {
    const pid = 'bulkplayer' + String(i).padStart(2, '0');
    await submit(pid, 'P' + i, today, 14000 - i * 100);
  }
  r = await get('bulkplayer12');
  check('week top length 10', r.j.week.top.length === 10, r.j.week.top.length);
  // others: A 20000, B 15000, then bulk 1..12 (13900..12800), ddd 500, eee 700 -> bulk12 is rank 14? count players above
  const above = 2 + 11; // A, B, bulk1..11
  check('me for 12th bulk has correct rank ' + (above + 1), r.j.week.me && r.j.week.me.rank === above + 1, r.j.week.me);
  check('top ranks 1..10', r.j.week.top.every((e, i) => e.rank === i + 1));

  console.log('--- all-time average, 10+ games ---');
  const base = new RealDate('2026-01-10T00:00:00Z').getTime();
  const dates = Array.from({ length: 10 }, (_, i) => iso(new RealDate(base + i * 86400000)));
  const ptsT = [1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 10000]; // avg 5500
  for (let i = 0; i < 10; i++) {
    fakeNow(dates[i]);
    const a = await submit('tenplayer1', 'Tenny', dates[i], ptsT[i]);
    const b = i < 9 ? await submit('nineplayr1', 'Nina', dates[i], 20000) : null;
    realNow();
    if (!a.j.added || (b && !b.j.added)) check('mocked-date submit ' + dates[i], false, [a, b]);
  }
  r = await get('tenplayer1');
  check('10-game player in all.top with avg 5500', r.j.all.top.length === 1 && r.j.all.top[0].name === 'Tenny' && r.j.all.top[0].score === 5500 && r.j.all.top[0].games === 10 && r.j.all.top[0].rank === 1, r.j.all.top);
  check('all.min = 10', r.j.all.min === 10);
  check('all.me for 10-game', r.j.all.me && r.j.all.me.rank === 1 && r.j.all.me.games === 10, r.j.all.me);
  r = await get('nineplayr1');
  check('9-game player: all.me.rank null, score 20000, games 9', r.j.all.me && r.j.all.me.rank === null && r.j.all.me.score === 20000 && r.j.all.me.games === 9, r.j.all.me);
  check('9-game player not in all.top', !r.j.all.top.some(e => e.name === 'Nina'));
  r = await get('nobodyhere1'); check('unknown pid: me all null', r.status === 200 && r.j.week.me === null && r.j.all.me === null, r.j.all.me);
  r = await call('GET', {}); check('GET without pid still works (no me)', r.status === 200 && r.j.week.me === null, r.status);

  console.log('--- command count per GET ---');
  const before = cmds; await get('tenplayer1'); const used = cmds - before;
  check('GET uses <= 16 Redis commands (incl. 3 badge lookups)', used <= 16, used);

  console.log('--- failed increment frees the day slot ---');
  r = await submit('retryplr01', 'Rex', today, 1234); failZincr = 1;
  const r0 = await submit('retryplr02', 'Ray', today, 1000);
  check('submit with failing ZINCRBY -> 500', r0.status === 500, r0);
  failZincr = 0;
  r = await submit('retryplr02', 'Ray', today, 1000); check('retry same pid/date -> added:true', r.status === 200 && r.j.added === true, r);
  r = await get('retryplr02'); check('totals correct after retry (week 1000, 1 game)', r.j.week.me && r.j.week.me.score === 1000 && r.j.all.me.games === 1, r.j.week.me);

  console.log('--- live board ---');
  const { weekScore } = require(path.join(ROOT, 'lib', 'ranks.js'));
  const live = (pid, d) => call('GET', { pid, d, live: '1' });
  const rkKeys = ['gc:rk:pts', 'gc:rk:stars', 'gc:rk:names', 'gc:rk:crown'];
  const wK = 'gc:rk:w:' + board.weekKey(today), mK = 'gc:rk:m:' + today.slice(0, 7);
  [...rkKeys, wK, mK].forEach(k => db.delete(k));
  r = await live('rkaaaaaaa1', today);
  check('live empty: status 200, empty tops', r.status === 200 && r.j.week.top.length === 0 && r.j.month.top.length === 0 && r.j.all.top.length === 0, r.j);
  check('live empty: me null everywhere', r.j.week.me === null && r.j.month.me === null && r.j.all.me === null, r.j);
  check('live empty: mine zeros', r.j.mine && r.j.mine.pts === 0 && r.j.mine.stars === 0 && r.j.mine.crown === false, r.j.mine);
  check('live empty: keys present', /^\d{4}-\d{2}-\d{2}$/.test(r.j.week.key) && /^\d{4}-\d{2}$/.test(r.j.month.key), [r.j.week.key, r.j.month.key]);
  r = await call('GET', { live: '1', d: today });
  check('live without pid: mine zeros, no crash', r.status === 200 && r.j.mine.pts === 0 && r.j.mine.stars === 0 && r.j.mine.crown === false, r.j.mine);

  const RA = 'rkaaaaaaa1', RB = 'rkbbbbbbb1', RC = 'rkccccccc1';
  db.set('gc:rk:pts', { [RA]: 34, [RB]: 27, [RC]: 12 });
  db.set('gc:rk:stars', { [RA]: '3', [RB]: '2', [RC]: '1' });
  db.set('gc:rk:names', { [RA]: 'Ann', [RB]: 'Ben', [RC]: 'Cat' });
  db.set('gc:rk:crown', JSON.stringify({ pids: [RA], names: ['Ann'], at: 1 }));
  db.set(wK, { [RA]: weekScore(2, 5), [RB]: weekScore(2, 7), [RC]: weekScore(0, -1) });
  db.set(mK, { [RA]: weekScore(2, 5), [RB]: weekScore(2, 7), [RC]: weekScore(0, -1) });
  r = await live(RC, today);
  const lw = r.j.week.top;
  check('week order B, A, C', lw.map(e => e.name).join(',') === 'Ben,Ann,Cat', lw);
  check('week top[1] wins 2, pts 5, ranks 1..3', lw[1].wins === 2 && lw[1].pts === 5 && lw.every((e, i) => e.rank === i + 1), lw);
  check('week C negative pts: wins 0, pts -1', lw[2].wins === 0 && lw[2].pts === -1, lw[2]);
  check('week entries carry rp/stars/crown', lw[1].rp === 34 && lw[1].stars === 3 && lw[1].crown === true && lw[0].crown === false, lw);
  check('month matches week order', r.j.month.top.map(e => e.name).join(',') === 'Ben,Ann,Cat', r.j.month.top);
  const la = r.j.all.top;
  check('all-time order A, B, C', la.map(e => e.name).join(',') === 'Ann,Ben,Cat', la);
  check('all-time top[0] score=rp=34, crown true, stars 3', la[0].score === 34 && la[0].rp === 34 && la[0].crown === true && la[0].stars === 3 && la[0].rank === 1, la[0]);
  check('me for C present on week/month/all', r.j.week.me && r.j.week.me.name === 'Cat' && r.j.week.me.rank === 3 && r.j.week.me.pts === -1 && r.j.month.me && r.j.all.me && r.j.all.me.rank === 3 && r.j.all.me.rp === 12, [r.j.week.me, r.j.month.me, r.j.all.me]);
  check('mine = C: 12 pts, 1 star, no crown', r.j.mine.pts === 12 && r.j.mine.stars === 1 && r.j.mine.crown === false, r.j.mine);
  r = await live(RA, today);
  check('mine = A has crown', r.j.mine.pts === 34 && r.j.mine.stars === 3 && r.j.mine.crown === true, r.j.mine);
  r = await live('rknobodyx1', today);
  check('unknown pid: me null, mine zeros', r.j.week.me === null && r.j.all.me === null && r.j.mine.pts === 0 && r.j.mine.crown === false, r.j.mine);
  { const other = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    const r2 = await live(RC, other);
    check('live week/month keys use the server UTC date, not the page date', r2.j.week.key === board.weekKey(today) && r2.j.month.key === today.slice(0, 7) && r2.j.week.top.length === 3, [r2.j.week.key, r2.j.month.key]); }
  { const b4 = cmds; await live(RC, today); const u = cmds - b4; check('live GET uses <= 13 Redis commands', u <= 13, u); }
  db.set('gc:rk:pts', { ...db.get('gc:rk:pts'), playeraaa1: 6 }); db.get('gc:rk:stars').playeraaa1 = '1';
  r = await get('playeraaa1', today);
  check('daily GET entry has rp/stars/crown', r.j.week.top[0].rp === 6 && r.j.week.top[0].stars === 1 && r.j.week.top[0].crown === false && r.j.week.me.rp === 6, [r.j.week.top[0], r.j.week.me]);
  check('daily GET entry without rank points: 0/0/false', r.j.week.top[1].rp === 0 && r.j.week.top[1].stars === 0 && r.j.week.top[1].crown === false, r.j.week.top[1]);

  console.log('--- no db ---');
  const keep = process.env.KV_REST_API_URL;
  // DB url is read at require time, so re-require with env cleared
  delete process.env.KV_REST_API_URL; delete process.env.KV_REST_API_TOKEN; delete process.env.UPSTASH_REDIS_REST_URL; delete process.env.UPSTASH_REDIS_REST_TOKEN;
  delete require.cache[require.resolve(path.join(ROOT, 'api', 'board.js'))];
  const nodb = require(path.join(ROOT, 'api', 'board.js'));
  r = await new Promise(res => { const rr = { code: 200, setHeader() {}, status(c) { this.code = c; return this; }, json(j) { res({ status: this.code, j }); } }; nodb({ method: 'GET', query: {} }, rr); });
  check('no env -> 503 nodb', r.status === 503 && r.j.error === 'nodb', r);
  process.env.KV_REST_API_URL = keep; process.env.KV_REST_API_TOKEN = 't';
}

// ---- page tests (geo-clue.html in jsdom, /api/board routed to the real handler) ----
const { JSDOM } = require('jsdom'); const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const pageHtml = fs.readFileSync(path.join(ROOT, 'geo-clue.html'), 'utf8');
const pageSrc = pageHtml.match(/<script>([\s\S]*)<\/script>/)[1];
function browser(opts) {
  opts = opts || {};
  const dom = new JSDOM(pageHtml, { runScripts: 'outside-only', url: 'https://clue-games.vercel.app/geo-clue.html' });
  const w = dom.window, d = w.document;
  w.HTMLMediaElement.prototype.load = () => {}; w.HTMLMediaElement.prototype.play = () => Promise.resolve(); w.HTMLMediaElement.prototype.pause = () => {};
  w.requestAnimationFrame = () => 0; w.cancelAnimationFrame = () => {};
  const s = { key: 'AIzaX' }; if (opts.name) s.name = opts.name;
  w.localStorage.setItem('gc:settings', JSON.stringify(s));
  const log = { posts: [], gets: 0, gUrls: [], errors: [] };
  w.addEventListener('error', e => log.errors.push(e.message));
  w.fetch = async (u, o) => {
    u = String(u);
    if (u.includes('api/board')) {
      if (opts.board503) { log.gets++; return { ok: false, status: 503, json: async () => ({ error: 'nodb' }) }; }
      if (o && o.method === 'POST') { const b = JSON.parse(o.body); log.posts.push(b); const r = await call('POST', b); return { ok: r.status < 300, status: r.status, json: async () => r.j }; }
      log.gets++; log.gUrls.push(u); const q = new URL(u, 'https://x/').searchParams; const r = await call('GET', { pid: q.get('pid') || '', d: q.get('d') || undefined });
      return { ok: r.status < 300, status: r.status, json: async () => r.j };
    }
    return { ok: false, status: 503, json: async () => ({ error: 'nodb' }) };
  };
  class LL { constructor(a, b) { this.a = a; this.b = b } lat() { return this.a } lng() { return this.b } }
  class O { constructor(o) { this.o = o || {}; this.ls = {} } addListener(e, f) { this.ls[e] = f } setMap(m) { this.m = m } getMap() { return this.m } }
  class Marker extends O { constructor(o) { super(o); this.m = o.map; this.p = o.position } setPosition(p) { this.p = p } getPosition() { return new LL(this.p.lat, this.p.lng) } }
  class Map extends O { setCenter() {} setZoom() {} fitBounds() {} }
  class Pano extends O { constructor(e, o) { super(o); this.pano = o.pano } setOptions(o) { this.pano = o.pano } getPano() { return this.pano } setPano(p) { this.pano = p } setPov() {} setZoom() {} }
  let n = 0; class SVS { async getPanorama(r) { n++; return { data: { location: { pano: 'P' + n, latLng: new LL(r.location.lat, r.location.lng), description: 'X' } } }; } }
  w.__LL = LL;
  w.google = { maps: { importLibrary: async k => ({ core: { LatLngBounds: class { extend() {} }, SymbolPath: { CIRCLE: 0 } }, maps: { Map, Polyline: O }, streetView: { StreetViewPanorama: Pano, StreetViewService: SVS, StreetViewSource: { GOOGLE: 'g', OUTDOOR: 'o' } }, marker: { Marker } })[k] } };
  w.eval(pageSrc + ';window.__t={g:()=>game,map:()=>map};');
  return { w, d, log };
}
async function playDaily(b) {
  const { w, d } = b;
  d.querySelector('#hDaily').click(); await sleep(50); await w.__gcReady(); await sleep(200);
  for (let i = 0; i < 5; i++) { const r = w.__t.g().rounds[i]; w.__t.map().ls.click({ latLng: new w.__LL(r.lat + 1, r.lng + 1) }); d.querySelector('#guessBtn').click(); d.querySelector('#nextBtn').click(); }
  await sleep(100);
}
const txt = (d, sel) => (d.querySelector(sel) ? d.querySelector(sel).textContent.replace(/\s+/g, ' ').trim() : '');

async function pageTests() {
  db.clear();
  console.log('--- page: named player plays the daily ---');
  const A = browser({ name: 'Ann' });
  await sleep(100);
  check('home shows #hBoard with 3 tabs', !!A.d.querySelector('#hBoard') && A.d.querySelectorAll('#hBoard .lbTabs:not(.lbKind) button').length === 3, txt(A.d, '#hBoard'));
  await playDaily(A);
  const total = A.w.__t.g().rounds.reduce((a, r) => a + (r.pts || 0), 0);
  check('final panel says posted', /Posted to the leaderboard/.test(txt(A.d, '#resPanel')), txt(A.d, '#resPanel').slice(-120));
  check('one submit, date = game.key, pts = total', A.log.posts.length === 1 && A.log.posts[0].date === A.w.__t.g().key && A.log.posts[0].pts === total && A.log.posts[0].name === 'Ann', A.log.posts);
  check('pid is 16 lowercase base36 chars', A.log.posts.length > 0 && /^[a-z0-9]{16}$/.test(A.log.posts[0].pid), A.log.posts[0] && A.log.posts[0].pid);
  A.d.querySelector('#homeBtn').click(); await sleep(100);
  const getsAfterFirst = A.log.gets;
  check('home board shows Ann (you) in Week', /Ann/.test(txt(A.d, '#hBoard')) && /\(you\)/.test(txt(A.d, '#hBoard')), txt(A.d, '#hBoard'));
  const tabs = A.d.querySelectorAll('#hBoard .lbTabs:not(.lbKind) button');
  check('tab labels Week / Month / All-time', [...tabs].map(b => b.textContent).join('|') === 'Week|Month|All-time', [...tabs].map(b => b.textContent));
  if (tabs[2]) tabs[2].click(); await sleep(30);
  check('All-time tab says Play 10 dailies to join (1/10)', /Play 10 dailies to join \(1\/10\)/.test(txt(A.d, '#hBoard')), txt(A.d, '#hBoard'));
  check('tab switch does not refetch', A.log.gets === getsAfterFirst, A.log.gets);
  for (let i = 0; i < 2; i++) { A.d.querySelector('#hDaily').click(); await sleep(100); A.d.querySelector('#homeBtn').click(); await sleep(100); }
  check('still exactly one submit after re-opening home twice', A.log.posts.length === 1, A.log.posts.length);

  console.log('--- page: board GET throttle ---');
  const T = browser({ name: 'Tee' });
  await sleep(100);
  const g0 = T.log.gets;
  check('first render did a GET with local d', g0 >= 1 && /[?&]d=[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(T.log.gUrls[0]), T.log.gUrls[0]);
  T.w.renderHome(); await sleep(50); T.w.renderHome(); await sleep(50);
  check('two more renderHome calls -> no extra GET', T.log.gets === g0, [g0, T.log.gets]);
  await playDaily(T); await sleep(100);
  T.d.querySelector('#homeBtn').click(); await sleep(100);
  check('after a successful submit -> fresh GET', T.log.gets > g0 && T.log.posts.length === 1, [g0, T.log.gets]);
  const g1 = T.log.gets; T.w.renderHome(); await sleep(50);
  check('and cached again afterwards', T.log.gets === g1, [g1, T.log.gets]);

  console.log('--- page: no name, posts via final panel ---');
  const B = browser({});
  await sleep(100);
  await playDaily(B);
  check('final panel has #lbName + #lbPost', !!B.d.querySelector('#lbName') && !!B.d.querySelector('#lbPost'), txt(B.d, '#resPanel').slice(-150));
  check('nothing submitted before posting', B.log.posts.length === 0, B.log.posts.length);
  if (B.d.querySelector('#lbName')) { B.d.querySelector('#lbName').value = '<b>Bo</b>'; B.d.querySelector('#lbPost').click(); } await sleep(150);
  check('one submit with the typed name', B.log.posts.length === 1 && B.log.posts[0].name === '<b>Bo</b>', B.log.posts);
  const saved = JSON.parse(B.w.localStorage.getItem('gc:settings'));
  check('settings.name saved', saved.name === '<b>Bo</b>', saved.name);
  check('final panel shows posted, #homeBtn still there', /Posted to the leaderboard/.test(txt(B.d, '#resPanel')) && !!B.d.querySelector('#homeBtn'));
  B.d.querySelector('#homeBtn').click(); await sleep(100);
  check('home board shows <b>Bo</b> as text', txt(B.d, '#hBoard').includes('<b>Bo</b>'), txt(B.d, '#hBoard'));
  check('no <b> element inside #hBoard', !B.d.querySelector('#hBoard b'));

  console.log('--- page: no name, skipped final panel, posts from home ---');
  const D = browser({});
  await sleep(100);
  check('home: no name box before playing', !D.d.querySelector('#hbName'));
  await playDaily(D);
  D.d.querySelector('#homeBtn').click(); await sleep(100);
  check('home board shows name box for unposted daily', !!D.d.querySelector('#hbName') && !!D.d.querySelector('#hbPost'), txt(D.d, '#hBoard'));
  check('nothing submitted yet', D.log.posts.length === 0, D.log.posts.length);
  if (D.d.querySelector('#hbName')) { D.d.querySelector('#hbName').value = 'Dee'; D.d.querySelector('#hbPost').click(); } await sleep(150);
  check('one submit from home with typed name', D.log.posts.length === 1 && D.log.posts[0].name === 'Dee', D.log.posts);
  check('name box gone, Dee on the board', !D.d.querySelector('#hbName') && /Dee/.test(txt(D.d, '#hBoard')), txt(D.d, '#hBoard'));

  console.log('--- page: board unavailable (503) ---');
  const C = browser({ name: 'Cy', board503: true });
  await sleep(100);
  check('home shows Leaderboard unavailable', /Leaderboard unavailable/.test(txt(C.d, '#hBoard')), txt(C.d, '#hBoard'));
  await playDaily(C);
  check('final panel still has #homeBtn', !!C.d.querySelector('#homeBtn'));
  C.d.querySelector('#homeBtn').click(); await sleep(100);
  check('home still unavailable, no errors', /Leaderboard unavailable/.test(txt(C.d, '#hBoard')) && C.log.errors.length === 0, C.log.errors);
}

(async () => {
  await serverTests();
  await pageTests();
  console.log(fails ? '\n' + fails + ' CHECK(S) FAILED' : '\nALL CHECKS PASSED');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('CRASH', e); process.exit(1); });
