// Smoke test: Geo Clue leaderboard (api/board.js) against a fake Upstash. Prints each step with PASS/FAIL.
// Usage: cd tests && npm install && node smoke-board.js
const path = require('path');
const ROOT = path.join(__dirname, '..');
let fails = 0;
function check(label, ok, extra) { console.log((ok ? 'PASS ' : 'FAIL ') + label + (extra !== undefined ? '  -> ' + JSON.stringify(extra) : '')); if (!ok) fails++; }

// ---- fake Upstash (pipeline REST) ----
const db = new Map(); let cmds = 0;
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
    case 'ZINCRBY': { const z = hash(k); z[a[1]] = (+z[a[1]] || 0) + (+a[0]); return String(z[a[1]]); }
    case 'ZADD': { hash(k)[a[1]] = +a[0]; return 1; }
    case 'ZSCORE': { const z = db.get(k) || {}; return a[0] in z ? String(z[a[0]]) : null; }
    case 'ZREVRANK': { const i = zsorted(k).findIndex(e => e[0] === a[0]); return i < 0 ? null : i; }
    case 'ZREVRANGE': { const s = zsorted(k).slice(+a[0], +a[1] + 1); return String(a[2]).toUpperCase() === 'WITHSCORES' ? s.flatMap(e => [e[0], String(e[1])]) : s.map(e => e[0]); }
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
const get = pid => call('GET', { pid });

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
  r = await get('mondayplr1'); realNow();
  check('week.me null (Sunday belongs to previous week)', r.j.week.me === null, r.j.week.me);
  check('month.me records it', r.j.month.me && r.j.month.me.score === 800, r.j.month.me);
  check('all.me counts 1 game', r.j.all.me && r.j.all.me.games === 1, r.j.all.me);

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
  check('GET uses <= 15 Redis commands', used <= 15, used);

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

(async () => {
  await serverTests();
  console.log(fails ? '\n' + fails + ' CHECK(S) FAILED' : '\nALL CHECKS PASSED');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('CRASH', e); process.exit(1); });
