// Smoke test: Geo Clue rank badges + "Your rank" card (geo-clue.html in jsdom). Prints PASS/FAIL per check.
// Usage: cd tests && node smoke-ranks-page.js
const path = require('path'), fs = require('fs');
const { JSDOM } = require('jsdom');
const ROOT = path.join(__dirname, '..');
const lib = require(path.join(ROOT, 'lib', 'ranks.js'));
let fails = 0;
function check(label, ok, extra) { console.log((ok ? 'PASS ' : 'FAIL ') + label + (extra !== undefined ? '  -> ' + JSON.stringify(extra) : '')); if (!ok) fails++; }
const sleep = ms => new Promise(r => setTimeout(r, ms));
const pageHtml = fs.readFileSync(path.join(ROOT, 'geo-clue.html'), 'utf8');
const pageSrc = pageHtml.match(/<script>([\s\S]*)<\/script>/)[1];

function browser() {
  const dom = new JSDOM(pageHtml, { runScripts: 'outside-only', url: 'https://clue-games.vercel.app/geo-clue.html' });
  const w = dom.window, d = w.document;
  w.HTMLMediaElement.prototype.load = () => {}; w.HTMLMediaElement.prototype.play = () => Promise.resolve(); w.HTMLMediaElement.prototype.pause = () => {};
  w.requestAnimationFrame = () => 0; w.cancelAnimationFrame = () => {};
  w.localStorage.setItem('gc:settings', JSON.stringify({ key: 'AIzaX' }));
  const errors = []; w.addEventListener('error', e => errors.push(e.message));
  w.fetch = async () => ({ ok: false, status: 503, json: async () => ({ error: 'nodb' }) });
  w.eval(pageSrc + ';window.__t={LADDER:()=>LADDER,rankOf,starsText,badgeSvg,rankTag,stepDots,renderRankCard};');
  return { w, d, errors };
}

(async () => {
  const b = browser(); const { w, d } = b; const T = w.__t;
  await sleep(100);
  console.log('--- ladder + rankOf match lib/ranks.js ---');
  check('LADDER deep-equals lib', JSON.stringify(T.LADDER()) === JSON.stringify(lib.LADDER));
  let bad = [];
  for (let p = 0; p <= 200; p++) if (JSON.stringify(T.rankOf(p)) !== JSON.stringify(lib.rankOf(p))) bad.push(p);
  check('rankOf(0..200) matches lib', bad.length === 0, bad.slice(0, 5));
  check('starsText matches lib', [0, 1, 4, 5, 7, 12].every(n => T.starsText(n) === lib.starsText(n)));

  console.log('--- badges ---');
  let ok = true; const sv = [];
  for (let i = 0; i < 10; i++) { const s = T.badgeSvg(i, 24); sv.push(s); if (!/^<svg/.test(s) || /undefined|NaN/.test(s) || !s.includes('viewBox="-50 -50 100 100"') || !s.includes('width="24"')) ok = false; }
  check('badgeSvg(0..9, 24) is clean svg', ok);
  check('only Satellite has blink + circle frame', sv.every((s, i) => s.includes('blink') === (i === 9)) && sv[9].includes('<circle') && !sv[9].includes('M-38,-44'));
  check('tiers: i0 no inner rim, i4 ice rim, i7 red rim', !sv[0].includes('M-31,-37') && sv[4].includes('M-31,-37') && sv[7].includes('M-31,-37') && sv[7].includes('#E9072B'));
  const tag = T.rankTag({ rp: 34, stars: 7, crown: true });
  check('rankTag has crown, trophy+stars, Wayfinder signpost', tag.includes('👑') && tag.includes('🏆⭐⭐') && tag.includes('M0,-28 L0,26 M-10,26 L10,26'), tag.slice(0, 80));
  check('rankTag without crown/stars is plain badge', !T.rankTag({ rp: 0, stars: 0, crown: false }).includes('👑'));
  check('stepDots: Hiker step 1 = 1 lit of 3; Satellite none', (T.stepDots(lib.rankOf(22)).match(/class="dot on"/g) || []).length === 1 && (T.stepDots(lib.rankOf(22)).match(/class="dot[ "]/g) || []).length === 3 && !/dot/.test(T.stepDots(lib.rankOf(170))));

  console.log('--- home card ---');
  const card = () => d.querySelector('#hRank').textContent.replace(/\s+/g, ' ').trim();
  check('#hRank sits above #hBoard', d.querySelector('#hRank').nextElementSibling === d.querySelector('#hBoard'));
  check('before Live loads: neutral "Your rank" card (loading/unavailable), not Tourist', /Your rank/.test(card()) && /loading|unavailable/.test(card()) && !/Tourist|NaN|undefined/.test(card()), card());
  T.renderRankCard({ pts: 0, stars: 0, crown: false });
  check('a real 0-point player sees Tourist, no NaN/undefined', /Tourist/.test(card()) && !/NaN|undefined/.test(card()) && /3 pts to next step/.test(card()), card());
  T.renderRankCard({ pts: 140, stars: 6, crown: true });
  check('final climb: "19 pts to Satellite", crown, stars', /Globetrotter/.test(card()) && /19 pts to Satellite/.test(card()) && /👑/.test(card()) && /🏆⭐/.test(card()), card());
  T.renderRankCard({ pts: 170, stars: 0, crown: false });
  check('Satellite: no "pts to" line', /Satellite/.test(card()) && !/pts to/.test(card()), card());
  check('no page errors', b.errors.length === 0, b.errors);
  helpSection(b);
  await liveSection();
  await giveHostSection();
  await boardSection();
  console.log(fails ? `\n${fails} FAILED` : '\nAll passed'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error('ERR', e); process.exit(1); });

// ===================== ranks help section (Task 7b) =====================
function helpSection(b) {
  const { w, d } = b; const T = w.__t;
  console.log('--- ranks help ---');
  T.renderRankCard({ pts: 5, stars: 0, crown: false });
  const link = d.querySelector('#hRank .rcHow');
  check('rank card has a "How ranks work" link', !!link && /How ranks work/.test(link.textContent));
  if (link) link.click();
  const mb = d.querySelector('#mbody'), txt = mb.textContent.replace(/\s+/g, ' ');
  check('link opens the help modal', !d.querySelector('#modal').hidden && /Live room ranks/.test(txt));
  check('help has 10 rank badges (svg)', (mb.innerHTML.match(/<svg/g) || []).length === 10, (mb.innerHTML.match(/<svg/g) || []).length);
  check('help lists all 10 rank names', lib.LADDER.every(r => txt.includes(r.name)), txt.slice(0, 100));
  check('help has points to reach (e.g. 159, 108)', txt.includes('159') && txt.includes('108'));
  check('help says "4 or more" and "+3"', txt.includes('4 or more') && txt.includes('+3'));
  check('help covers the Globetrotter climb, stars, 🏆, 👑, host, all 5 awards', /129/.test(txt) && /Satellite/.test(txt) && txt.includes('🏆') && txt.includes('👑') && /host/.test(txt) &&
    ['Sharpshooter', 'Quick Draw', 'Lost Tourist', 'Comeback Kid', 'Perfect'].every(a => txt.includes(a)));
  check('help has a #ranksHelp section and no NaN/undefined', !!mb.querySelector('#ranksHelp') && !/NaN|undefined/.test(txt));
  w.eval('closeModal')();
  w.eval('openHelp')();
  check('plain ? help also includes the section', /Live room ranks/.test(d.querySelector('#mbody').textContent));
  check('help: no page errors', b.errors.length === 0, b.errors);
}

// ===================== live room: badges, rank change, awards (Task 6) =====================
// fake Upstash (pipeline REST) with the rank commands, same as smoke-ranks-room.js
const db = new Map();
const hashOf = k => { let h = db.get(k); if (!h || typeof h !== 'object') { h = {}; db.set(k, h); } return h; };
function run(c) {
  const [op, k, ...a] = c;
  switch (op) {
    case 'GET': return db.has(k) ? db.get(k) : null;
    case 'DEL': return db.delete(k) ? 1 : 0;
    case 'SET': { if (a.includes('NX') && db.has(k)) return null; db.set(k, String(a[0])); return 'OK'; }
    case 'HSET': { hashOf(k)[a[0]] = String(a[1]); return 1; }
    case 'HSETNX': { const h = hashOf(k); if (a[0] in h) return 0; h[a[0]] = String(a[1]); return 1; }
    case 'HGETALL': { const h = db.get(k) || {}; return Object.entries(h).flat(); }
    case 'HMGET': { const h = db.get(k) || {}; return a.map(f => f in h ? String(h[f]) : null); }
    case 'HINCRBY': { const h = hashOf(k); h[a[0]] = String((+h[a[0]] || 0) + (+a[1])); return +h[a[0]]; }
    case 'ZADD': { hashOf(k)[a[1]] = +a[0]; return 1; }
    case 'ZINCRBY': { const z = hashOf(k); z[a[1]] = (+z[a[1]] || 0) + (+a[0]); return String(z[a[1]]); }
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
let roomHandler = null;
function callApi(body) {
  if (!roomHandler) {
    process.env.KV_REST_API_URL = 'https://fake.upstash'; process.env.KV_REST_API_TOKEN = 't';
    global.fetch = async (u, o) => ({ ok: true, json: async () => JSON.parse(o.body).map(c => ({ result: run(c) })) });
    roomHandler = require(path.join(ROOT, 'api', 'room.js'));
  }
  return new Promise(res => {
    const r = { code: 200, setHeader() {}, status(c) { this.code = c; return this; }, json(j) { res({ status: this.code, j }); } };
    roomHandler({ method: 'POST', body, query: {} }, r);
  });
}
global.__panoLocs = {}; let panoN = 0;
function liveBrowser(name, pidv) {
  const dom = new JSDOM(pageHtml, { runScripts: 'outside-only', url: 'https://clue-games.vercel.app/geo-clue.html' });
  const w = dom.window, d = w.document;
  w.HTMLMediaElement.prototype.load = () => {}; w.HTMLMediaElement.prototype.play = () => Promise.resolve(); w.HTMLMediaElement.prototype.pause = () => {};
  w.requestAnimationFrame = () => 0; w.cancelAnimationFrame = () => {};
  w.localStorage.setItem('gc:settings', JSON.stringify({ key: 'AIzaX', name, timer: 0, music: false, sfx: false }));
  w.localStorage.setItem('gc:pid', JSON.stringify(pidv));
  w.navigator.clipboard = { writeText: async t => { w.__copied = t; } };
  const errors = []; w.addEventListener('error', e => errors.push(e.message));
  class LL { constructor(a, b) { this.a = a; this.b = b; } lat() { return this.a; } lng() { return this.b; } }
  class O { constructor(o) { this.o = o || {}; this.ls = {}; } addListener(e, f) { this.ls[e] = f; } setMap(m) { this.m = m; } getMap() { return this.m; } }
  class Marker extends O { constructor(o) { super(o); this.m = o.map; this.p = o.position; } setPosition(p) { this.p = p; } getPosition() { return new LL(this.p.lat, this.p.lng); } }
  class Map extends O { setCenter() {} setZoom() {} fitBounds() {} }
  class Pano extends O { setOptions() {} getPano() { return 'x'; } setPano() {} setPov() {} setZoom() {} }
  class SVS { async getPanorama(r) {
    if (r.pano) { const l = global.__panoLocs[r.pano]; return { data: { location: { pano: r.pano, latLng: new LL(l.lat, l.lng), description: 'Road ' + r.pano } } }; }
    const id = 'PANO' + (++panoN); global.__panoLocs[id] = { lat: r.location.lat, lng: r.location.lng };
    return { data: { location: { pano: id, latLng: new LL(r.location.lat, r.location.lng), description: 'Road ' + id } } }; } }
  w.google = { maps: { importLibrary: async k => ({ core: { LatLngBounds: class { extend() {} }, SymbolPath: { CIRCLE: 0 } }, maps: { Map, Polyline: O },
    streetView: { StreetViewPanorama: Pano, StreetViewService: SVS, StreetViewSource: { GOOGLE: 'g', OUTDOOR: 'o' } }, marker: { Marker } })[k] } };
  w.fetch = async (u, o) => {
    if (String(u).includes('api/room')) { const { status, j } = await callApi(JSON.parse(o.body)); return { ok: status < 300, status, json: async () => j }; }
    if (String(u).includes('api/config')) return { ok: true, status: 200, json: async () => ({ googleMapsKey: '' }) };
    if (String(u).includes('api/board') && String(u).includes('live=1')) { w.__liveCalls = (w.__liveCalls || 0) + 1; return { ok: true, status: 200, json: async () => ({ crown: null, people: [], hof: { games: [], close: [], fast: [], margin: [], comeback: [], awards: [] }, mine: { pts: 40, stars: 1, crown: false } }) }; }
    return { ok: false, status: 503, json: async () => ({ error: 'nodb' }) };
  };
  w.eval(fs.readFileSync(path.join(ROOT, 'data/world.js'), 'utf8'));
  w.eval(pageSrc + ';window.__t={g:()=>game,map:()=>map,poll:pollRoom,liveAwards:typeof liveAwards==="function"?liveAwards:null,live:()=>live};');
  return { w, d, errors, name, pid: pidv,
    async ready() { await sleep(20); if (w.__gcReady) await w.__gcReady(); await sleep(80); },
    guess(off) { const r = w.__t.g().rounds[w.__t.g().idx]; w.__t.map().ls.click({ latLng: new LL(r.lat + off, r.lng + off) }); d.querySelector('#guessBtn').click(); },
    panel() { return d.querySelector('#resPanel').textContent.replace(/\s+/g, ' ').trim(); },
    async poll() { await w.__t.poll(); await sleep(20); } };
}
const PIDS = { A: 'aaaaaaaaaaaaaaaa', B: 'bbbbbbbbbbbbbbbb', C: 'cccccccccccccccc', D: 'dddddddddddddddd', E: 'eeeeeeeeeeeeeeee', F: 'ffffffffffffffff', G: 'gggggggggggggggg' };
// players: [[name, pid, offsets×5]]; first is host. beforeFinal(code) runs before the host shows the final results.
async function playRoom(players, beforeFinal) {
  const bs = players.map(([n, p]) => liveBrowser(n, p)); await sleep(50);
  const [A, ...rest] = bs;
  A.d.querySelector('#hCreate').click(); await A.ready(); await sleep(100);
  const code = A.d.querySelector('.rcode').textContent;
  for (const b of rest) { b.d.querySelector('#hCode').value = code; b.d.querySelector('#hJoin').click(); await sleep(50); await b.ready(); await sleep(50); }
  for (const b of bs) await b.poll();
  const lobbyRows = bs.map(b => [...b.d.querySelectorAll('#lobbyBody .rounds div')].map(x => x.innerHTML));
  A.d.querySelector('#lbStart').click(); await sleep(50);
  for (const b of rest) await b.poll();
  let resultRows = null;
  for (let r = 0; r < 5; r++) {
    for (let i = 0; i < bs.length; i++) { bs[i].guess(players[i][2][r]); await sleep(30); }
    for (const b of bs) await b.poll();
    if (r === 0) resultRows = [...A.d.querySelectorAll('#resPanel .rounds')].pop().innerHTML;
    if (r === 4 && beforeFinal) beforeFinal(code);
    A.d.querySelector('#liveNext').click(); await sleep(40);
    for (const b of bs) await b.poll();
  }
  return { bs, code, lobbyRows, resultRows };
}
const rowOf = (b, name) => [...b.d.querySelectorAll('#resPanel .rounds > div')].find(x => x.textContent.includes(name));

async function liveSection() {
  console.log('--- live room: 4 players ---');
  db.set('gc:rk:pts', { [PIDS.A]: 8 });   // Ann is 1 point short of Backpacker
  // Ann: worst round 1, then near-perfect -> wins (comeback). Dee: exact in round 1, way off in round 3 -> last.
  const players = [['Ann', PIDS.A, [2.5, 0.01, 0.01, 0.01, 0.01]], ['Bob', PIDS.B, [1, 1, 1, 1, 1]],
    ['Cat', PIDS.C, [1.5, 1.5, 1.5, 1.5, 1.5]], ['Dee', PIDS.D, [0, 3, 40, 3, 3]]];
  const { bs, lobbyRows, resultRows } = await playRoom(players, code => {
    // guess times: Bob 1.0 s, Cat 0.8 s except one old guess with no t (must be skipped), others slow
    const g = db.get('gc:room:' + code + ':g'), p = db.get('gc:room:' + code + ':p');
    for (const f of Object.keys(g)) {
      const o = JSON.parse(g[f]), who = JSON.parse(p[f.split(':')[1]]).name;
      o.t = who === 'Bob' ? 1000 : who === 'Cat' ? 800 : 5000;
      if (who === 'Cat' && f.startsWith('0:')) delete o.t;
      g[f] = JSON.stringify(o);
    }
  });
  const A = bs[0];
  check('lobby rows show an <svg badge', lobbyRows.every(rows => rows.length === 4 && rows.every(h => h.includes('<svg'))), lobbyRows[0][0] && lobbyRows[0][0].slice(0, 120));
  check('lobby: host row says "host", no 👑 (nobody holds the crown yet)', lobbyRows.every(rows => /· host/.test(rows[0]) && !rows[0].includes('👑') && rows.slice(1).every(h => !/· host/.test(h) && !h.includes('👑'))), lobbyRows[0]);
  check('lobby: host sees "Make host" on every other row, not their own', /Make host/.test(lobbyRows[0].slice(1).join('')) && lobbyRows[0].slice(1).every(h => h.includes('Make host')) && !lobbyRows[0][0].includes('Make host'), lobbyRows[0]);
  check('lobby: other players see "Make host" on every row except the host row', lobbyRows.slice(1).every(rows => !rows[0].includes('Make host') && rows.slice(1).every(h => h.includes('Make host'))));
  check('round result totals show badges', (resultRows.match(/<svg/g) || []).length === 4);
  console.log('      final (Ann view):', A.panel().slice(0, 300));
  const ch = el => el && el.querySelector('.rkCh') ? el.querySelector('.rkCh').textContent.trim() : null;
  for (const b of bs) {
    const win = rowOf(b, 'Ann'), last = rowOf(b, 'Dee');
    check(`${b.name}: winner row +3, ⭐, 👑 and badge`, !!win && ch(win) === '+3' && win.textContent.includes('⭐') && win.textContent.includes('👑') && win.innerHTML.includes('<svg'), win && win.textContent);
    check(`${b.name}: last place shows 0 (floored, no minus)`, !!last && ch(last) === '0' && !/[−-]1/.test(last.textContent), last && last.textContent);
    check(`${b.name}: Bob +1, Cat 0`, ch(rowOf(b, 'Bob')) === '+1' && ch(rowOf(b, 'Cat')) === '0');
    check(`${b.name}: promotion banner only for Ann`, /Promoted to Backpacker/.test(b.panel()) === (b.name === 'Ann'));
    check(`${b.name}: no NaN/undefined`, !/NaN|undefined/.test(b.panel()));
    check(`${b.name}: no page errors`, b.errors.length === 0, b.errors);
  }
  check('promotion banner has a 64px flipIn badge', !!A.d.querySelector('#resPanel .flipIn svg[width="64"]'));
  check('no "Needs 4+" line in a 4-player room', !/Needs 4\+/.test(A.panel()));
  const aw = A.w.__t.liveAwards ? A.w.__t.liveAwards(A.w.__t.live().data) : [];
  console.log('      awards:', JSON.stringify(aw));
  const byT = t => aw.find(x => x.title === t);
  check('awards in order', aw.map(x => x.icon + x.title).join('|') === '🎯Sharpshooter|⚡Quick Draw|🧭Lost Tourist|📈Comeback Kid|💯Perfect', aw.map(x => x.title));
  check('🎯 Sharpshooter = Dee, place + distance', !!byT('Sharpshooter') && byT('Sharpshooter').names.join() === 'Dee' && /Road PANO\d+/.test(byT('Sharpshooter').detail) && /\b0 (ft|m)/.test(byT('Sharpshooter').detail), byT('Sharpshooter'));
  check('⚡ Quick Draw = Cat, avg 0.8 s (guess with no t skipped)', !!byT('Quick Draw') && byT('Quick Draw').names.join() === 'Cat' && byT('Quick Draw').detail === 'avg 0.8 s', byT('Quick Draw'));
  check('🧭 Lost Tourist = Dee, "off"', !!byT('Lost Tourist') && byT('Lost Tourist').names.join() === 'Dee' && / off$/.test(byT('Lost Tourist').detail), byT('Lost Tourist'));
  check('📈 Comeback Kid = Ann, up 3 places', !!byT('Comeback Kid') && byT('Comeback Kid').names.join() === 'Ann' && byT('Comeback Kid').detail === 'up 3 places', byT('Comeback Kid'));
  check('💯 Perfect = Dee, 1 perfect round', !!byT('Perfect') && byT('Perfect').names.join() === 'Dee' && byT('Perfect').detail === '1 perfect round', byT('Perfect'));
  const panel = A.panel();
  check('Awards block on the final screen', /Awards/.test(panel) && /🎯 Sharpshooter · Dee/.test(panel) && /🧭 Lost Tourist · Dee/.test(panel) && /💯 Perfect · Dee/.test(panel), panel.slice(panel.indexOf('Awards')));
  A.d.querySelector('#liveCopy').click(); await sleep(20);
  check('Copy results includes award lines', /🎯 Sharpshooter · Dee/.test(A.w.__copied || '') && /⚡ Quick Draw · Cat · avg 0\.8 s/.test(A.w.__copied || ''), A.w.__copied);
  console.log('--- final screen: server awards, records, fallback ---');
  {
    const redo = ranked => { const d0 = A.w.__t.live().data; const d2 = JSON.parse(JSON.stringify(d0)); d2.room.ranked = ranked; A.w.__t.live().finalShown = false; A.w.eval('showLiveFinal')(d2); A.w.__copied = ''; A.d.querySelector('#liveCopy').click(); return { panel: A.panel(), copied: A.w.__copied || '' }; };
    const base = A.w.__t.live().data.room.ranked || {}, fd = A.w.eval('fmtDist')(0.042), f9 = A.w.eval('fmtDist')(9), f3 = A.w.eval('fmtDist')(0.003);
    const srv = [{ icon: '🧭', title: 'Lost Tourist', names: ['Zed<b>'], detail: '9 km off', km: 9, counts: false }, { icon: '🎯', title: 'Sharpshooter', names: ['Yan'], detail: 'Kyoto · 3 m', km: 0.003, where: 'Kyoto', counts: true }];
    let r = redo(Object.assign({}, base, { awards: srv, records: [{ id: 'close', names: ['Priya'], v: 0.042, where: 'Kyoto' }, { id: 'bogus', names: ['X'], v: 1 }, { id: 'toString', names: ['Y'], v: 1 }] }));
    check('counted game lists exactly the server awards (Lost Tourist included)', r.panel.includes('🧭 Lost Tourist · Zed<b> · ' + f9 + ' off') && r.panel.includes('🎯 Sharpshooter · Yan · Kyoto · ' + f3) && !/Quick Draw|Comeback/.test(r.panel), r.panel.slice(r.panel.indexOf('Awards')));
    check('new record line above awards, formatted', r.panel.includes('🏆 New record: Closest guess · Priya · ' + fd + ' · Kyoto') && r.panel.indexOf('New record') < r.panel.indexOf('Lost Tourist'), r.panel.slice(r.panel.indexOf('Awards')));
    check('unknown record ids skipped', (r.panel.match(/New record/g) || []).length === 1 && !/bogus|toString/.test(r.panel));
    check('server award names are escaped', !A.d.querySelector('#resPanel .awards b') && /Zed<b>/.test(r.panel));
    check('Copy results has new record + shown awards', r.copied.includes('🏆 New record: Closest guess · Priya · ' + fd + ' · Kyoto') && r.copied.includes('🧭 Lost Tourist · Zed<b> · ' + f9 + ' off') && !/Quick Draw/.test(r.copied), r.copied);
    r = redo(Object.assign({}, base, { awards: [null, { icon: '🎯', title: 'Bad', names: 'x', detail: 'd' }, 5].concat(srv), records: [null, { id: 'close', names: 'x', v: 1 }] }));
    check('malformed server awards/records skipped, good ones still render', r.panel.includes('🧭 Lost Tourist · Zed<b>') && !/Bad/.test(r.panel) && !/New record/.test(r.panel), r.panel.slice(r.panel.indexOf('Awards')));
    r = redo(Object.assign({}, base, { awards: srv, records: [] }));
    check('empty records: no record line', !/New record/.test(r.panel) && !/New record/.test(r.copied));
    r = redo({ skip: 'players' });
    check('uncounted game falls back to liveAwards', /🎯 Sharpshooter · Dee/.test(r.panel) && /⚡ Quick Draw · Cat/.test(r.panel) && !/New record/.test(r.panel), r.panel.slice(r.panel.indexOf('Awards')));
    r = redo({ res: base.res, sids: base.sids });
    check('old ranked without awards falls back to liveAwards', /⚡ Quick Draw · Cat/.test(r.panel), r.panel.slice(r.panel.indexOf('Awards')));
  }
  const before = A.w.__liveCalls || 0;
  A.d.querySelector('#liveHome').click(); await sleep(150);
  check('after a ranked final, home refetches Live (?live=1) so the card is fresh', (A.w.__liveCalls || 0) === before + 1, [before, A.w.__liveCalls]);

  console.log('--- awards edge cases ---');
  const L = A.w.__t.liveAwards;
  check('liveAwards exists', !!L);
  if (L) {
    const a2 = L({ room: { rounds: [{ desc: 'X' }, {}, {}, {}, {}] }, players: { s1: { name: 'Zed' }, s2: { name: 'Yan' } }, guesses: {
      '0:s1': { pts: 0, km: null, lat: null, lng: null }, '0:s2': { pts: 100, km: 900, lat: 1, lng: 1 } } });
    check('no-guess rounds and missing t: no Quick Draw, no NaN', !a2.some(x => x.title === 'Quick Draw') && !/NaN|undefined/.test(JSON.stringify(a2)) && a2.every(x => x.names.join() === 'Yan'), a2);
    const a3 = L({ room: { rounds: [{ desc: 'X' }] }, players: { s1: { name: 'P' }, s2: { name: 'Q' } }, guesses: {
      '0:s1': { pts: 5000, km: 0, lat: 1, lng: 1, t: 1000 }, '0:s2': { pts: 5000, km: 0, lat: 1, lng: 1, t: 1000 } } });
    check('ties list everyone', a3.length === 4 && a3.every(x => x.names.join() === 'P,Q'), a3);
  }

  console.log('--- awards + room tags escape names ---');
  if (L) {
    const nasty = 'a&b"<x>';
    const a4 = L({ room: { rounds: [{ desc: 'X' }] }, players: { s1: { name: nasty } }, guesses: { '0:s1': { pts: 5000, km: 0, lat: 1, lng: 1, t: 1000 } } });
    const html = A.w.eval('(a => a.map(x => esc(x.icon + " " + x.title + " · " + x.names.join(", ") + " · " + x.detail)).join(""))')(a4);
    check('award line with a&b"<x> is escaped', html.includes('a&amp;b&quot;&lt;x&gt;') && !html.includes(nasty), html.slice(0, 80));
    const tag = A.w.eval('roomTag')({ players: { s1: { name: nasty, pid: PIDS.A } }, ranks: { [PIDS.A]: { pts: 3, stars: 2 } }, crown: { pids: [PIDS.A] } }, 's1');
    check('roomTag carries no player text (badge + crown + stars only)', !tag.includes('a&b') && tag.includes('<svg') && tag.includes('👑') && tag.includes('⭐⭐'), tag.slice(0, 60));
  }

  console.log('--- live room: tie in round 1, winner joined last, −1 above floor ---');
  db.set('gc:rk:pts', Object.assign(db.get('gc:rk:pts') || {}, { [PIDS.D]: 10 }));   // Dee is 1 above Backpacker's floor (9)
  const tie = await playRoom([['Dee', PIDS.D, [1, 3, 40, 3, 3]], ['Cat', PIDS.C, [1, 1.5, 1.5, 1.5, 1.5]], ['Bob', PIDS.B, [1, 1, 1, 1, 1]], ['Ann', PIDS.A, [1, 0.01, 0.01, 0.01, 0.01]]],
    code => { const g = db.get('gc:room:' + code + ':g'); for (const f of Object.keys(g)) if (f.startsWith('0:')) { const o = JSON.parse(g[f]); o.pts = 0; g[f] = JSON.stringify(o); } });
  const T0 = tie.bs[0], awT = T0.w.__t.liveAwards(T0.w.__t.live().data);
  check('everyone tied after round 1: no Comeback Kid', !awT.some(x => x.title === 'Comeback Kid'), awT.map(x => x.title + ':' + x.names + ':' + x.detail));
  const deeRow = rowOf(T0, 'Dee'), annRow = rowOf(T0, 'Ann');
  check('Dee above her floor shows −1 (U+2212)', !!deeRow && ch(deeRow) === '−1', deeRow && deeRow.textContent);
  check('final row keeps stars: Ann shows ⭐⭐ (2 wins) in her tag', !!annRow && /⭐⭐/.test(annRow.querySelector('.rankTag').textContent), annRow && annRow.textContent);
  check('tie room: no page errors', tie.bs.every(b => b.errors.length === 0), tie.bs.map(b => b.errors));

  console.log('--- live room: tied winners ---');
  const tw = await playRoom([['Ann', PIDS.A, [1, 1, 1, 1, 1]], ['Bob&Co', PIDS.B, [1, 1, 1, 1, 1]], ['Cat', PIDS.C, [3, 3, 3, 3, 3]]]);
  const h2 = tw.bs[0].d.querySelector('#resPanel h2');
  check('tied winners: "🏆 Ann and Bob&Co win!" (escaped, Cat not named)', !!h2 && h2.textContent.trim() === '🏆 Ann and Bob&Co win!' && /Bob&amp;Co/.test(h2.innerHTML), h2 && h2.innerHTML);
  const h2s = A.d.querySelector('#resPanel h2');
  check('single winner keeps "X wins!"', !!h2s && /^🏆 Ann wins!$/.test(h2s.textContent.trim()), h2s && h2s.textContent);

  console.log('--- live room: 3 players ---');
  db.set('gc:rk:crown', JSON.stringify({ pids: [PIDS.E], names: ['Eve'], at: 1 }));   // the host holds the crown
  const r3 = await playRoom([['Eve', PIDS.E, [1, 1, 1, 1, 1]], ['Fay', PIDS.F, [2, 2, 2, 2, 2]], ['<i>Gus</i>', PIDS.G, [3, 3, 3, 3, 3]]]);
  const p3 = r3.bs[0].panel();
  check('lobby: crowned host shows 👑 and "host"; others neither', r3.lobbyRows.every(rows => rows[0].includes('👑') && /· host/.test(rows[0]) && rows.slice(1).every(h => !h.includes('👑') && !/· host/.test(h))), r3.lobbyRows[0]);
  check('3-player room: "Needs 4+ players to count toward ranks."', p3.includes('Needs 4+ players to count toward ranks.'), p3.slice(0, 200));
  check('3-player room: no rank change shown', !r3.bs[0].d.querySelector('#resPanel .rkCh'));
  check('player names are escaped (no <i> element from a name)', !r3.bs[0].d.querySelector('#resPanel i') && p3.includes('Gus'));
  check('3-player room: no page errors', r3.bs.every(b => b.errors.length === 0), r3.bs.map(b => b.errors));
}

// ===================== Office Standings + Hall of Fame (live board) =====================
const IDS = ['games', 'close', 'fast', 'margin', 'comeback', 'awards'];
function boardBrowser(opts) {
  opts = opts || {};
  const dom = new JSDOM(pageHtml, { runScripts: 'outside-only', url: 'https://clue-games.vercel.app/geo-clue.html' });
  const w = dom.window, d = w.document;
  w.HTMLMediaElement.prototype.load = () => {}; w.HTMLMediaElement.prototype.play = () => Promise.resolve(); w.HTMLMediaElement.prototype.pause = () => {};
  w.requestAnimationFrame = () => 0; w.cancelAnimationFrame = () => {};
  w.localStorage.setItem('gc:settings', JSON.stringify({ key: 'AIzaX', name: 'Sam' }));
  const errors = []; w.addEventListener('error', e => errors.push(e.message));
  const calls = { live: 0, hof: [], other: 0, posts: 0, urls: [] };
  const AT = Date.UTC(2026, 11, 3, 12);
  const people = [
    { name: 'Sam', rp: 120, stars: 3, crown: true, me: false },     // Globetrotter
    { name: 'Priya', rp: 75, stars: 2, crown: !opts.singleCrown, me: false },  // Explorer
    { name: 'You', rp: 44, stars: 1, crown: false, me: true },      // Navigator, 3 pts to next step
    { name: '<b>Zed</b>', rp: 42, stars: 0, crown: false, me: false } // Navigator
  ];
  let liveJ = {
    crown: opts.noCrown ? null : { names: opts.singleCrown ? ['Sam'] : ['Sam', 'Priya'], at: AT },
    people: opts.noCrown ? people.map(p => Object.assign({}, p, { crown: false })) : people,
    hof: { games: [{ name: 'Alex', v: 23 }], close: [{ name: 'Priya', v: 0.042, at: AT, where: '<i>Kyoto</i>' }], fast: [{ name: 'Alex', v: 3100, at: AT }],
      margin: [{ name: 'Sam', v: 6120, at: AT }], comeback: [], awards: [{ name: 'Priya', v: 17 }, { name: 'Sam', v: 17 }] },
    mine: { pts: 44, stars: 1, crown: false } };
  if (opts.noMe) { liveJ.people = liveJ.people.map(p => Object.assign({}, p, { me: false })); liveJ.mine = { pts: 0, stars: 0, crown: false }; }
  if (opts.empty) liveJ = { crown: null, people: [], hof: { games: [], close: [], fast: [], margin: [], comeback: [], awards: [] }, mine: { pts: 0, stars: 0, crown: false } };
  const lists = { close: [{ rank: 1, name: 'Priya', v: 0.042, at: AT, where: 'Kyoto', me: false }, { rank: 2, name: 'You', v: 3.2, at: AT, where: 'Lima', me: true }, { rank: 3, name: '<i>Q</i>', v: 50, at: AT, me: false }] };
  w.fetch = async (u, o) => {
    u = String(u); calls.urls.push(u);
    if (o && o.method === 'POST') calls.posts++;
    if (u.includes('api/board') && u.includes('live=1')) {
      const q = new URL(u, 'https://x/').searchParams;
      if (q.get('hof')) { calls.hof.push(q.get('hof')); const id = q.get('hof'); return { ok: true, status: 200, json: async () => ({ id, list: lists[id] || [] }) }; }
      calls.live++; if (opts.liveFail) return { ok: false, status: 503, json: async () => ({}) }; return { ok: true, status: 200, json: async () => liveJ };
    }
    if (u.includes('api/board')) { calls.other++; return { ok: true, status: 200, json: async () => ({}) }; }
    return { ok: false, status: 503, json: async () => ({ error: 'nodb' }) };
  };
  w.eval(pageSrc + ';window.__HOF=HOF_INFO;');
  return { w, d, errors, calls, txt: () => d.querySelector('#hBoard').textContent.replace(/\s+/g, ' ').trim() };
}
async function giveHostSection() {
  console.log('--- live room: host gives host away ---');
  const bs = [['Ann', PIDS.A], ['Bob', PIDS.B]].map(([n, p]) => liveBrowser(n, p)); await sleep(50);
  const [A, B] = bs;
  A.d.querySelector('#hCreate').click(); await A.ready(); await sleep(100);
  const code = A.d.querySelector('.rcode').textContent;
  B.d.querySelector('#hCode').value = code; B.d.querySelector('#hJoin').click(); await sleep(50); await B.ready(); await sleep(50);
  for (const b of bs) await b.poll();
  const btn = A.d.querySelector('#lobbyBody .giveHost');
  check('Ann sees a Make host button on Bob', btn && btn.dataset.name === 'Bob', btn && btn.outerHTML);
  A.w.confirm = () => false; btn.click(); await sleep(30);
  check('cancelled: Ann still host', JSON.parse(db.get('gc:room:' + code)).hostId === A.w.__t.live().data.room.hostId && !!A.d.querySelector('#lbStart'));
  A.w.confirm = () => true; A.d.querySelector('#lobbyBody .giveHost').click(); await sleep(50);
  for (const b of bs) await b.poll();
  check('Ann: no Start button, waiting for host', !A.d.querySelector('#lbStart') && /Waiting for the host/.test(A.d.querySelector('#lobbyBody').textContent));
  check('Bob: has Start button and Make host on Ann', !!B.d.querySelector('#lbStart') && B.d.querySelector('#lobbyBody .giveHost').dataset.name === 'Ann');
  check('Bob told he is host', /host now/.test(B.d.querySelector('#toast').textContent), B.d.querySelector('#toast').textContent);
  check('give host: no page errors', bs.every(b => !b.errors.length), bs.map(b => b.errors));

  console.log('--- live room: player asks the host ---');
  // Bob is host now. Ann asks to be host again; Bob says no, then Ann asks again and Bob says yes
  const askBtn = (b, name) => [...b.d.querySelectorAll('#lobbyBody .giveHost')].find(x => x.dataset.name === name);
  check('Ann (not host) sees Make host on her own row', !!askBtn(A, 'Ann'));
  A.w.confirm = () => true; askBtn(A, 'Ann').click(); await sleep(50);
  check('Ann told the host was asked', /Asked the host/.test(A.d.querySelector('#toast').textContent), A.d.querySelector('#toast').textContent);
  await B.poll();
  check('Bob sees the request with Yes / No', /Ann asks to be the host/.test(B.d.querySelector('#lobbyBody').textContent) && !!B.d.querySelector('#askYes'), B.d.querySelector('#lobbyBody .hostAsk') && B.d.querySelector('#lobbyBody .hostAsk').textContent.replace(/\s+/g, ' '));
  await A.poll();
  check('Ann does not see the Yes / No box', !A.d.querySelector('#askYes'));
  B.d.querySelector('#askNo').click(); await sleep(50);
  for (const b of bs) await b.poll();
  check('No: Bob still host, box gone', JSON.parse(db.get('gc:room:' + code)).hostId === B.w.eval('sessId()') && !!B.d.querySelector('#lbStart') && !B.d.querySelector('#askYes'));
  check('Ann told the host said no', /said no/.test(A.d.querySelector('#toast').textContent), A.d.querySelector('#toast').textContent);
  await sleep(5100);
  askBtn(A, 'Ann').click(); await sleep(50);
  await B.poll();
  B.d.querySelector('#askYes').click(); await sleep(50);
  for (const b of bs) await b.poll();
  check('Yes: Ann is host again, has Start', !!A.d.querySelector('#lbStart') && !B.d.querySelector('#lbStart'));
  check('Ann told she is host', /host now/.test(A.d.querySelector('#toast').textContent), A.d.querySelector('#toast').textContent);
  check('ask: no page errors', bs.every(b => !b.errors.length), bs.map(b => b.errors));
  for (const b of bs) { b.w.__t.live() && b.w.eval('leaveRoom()'); }
}
async function boardSection() {
  console.log('--- Office Standings ---');
  let b = boardBrowser(); await sleep(150);
  let t = b.txt();
  console.log('      board:', t.slice(0, 400));
  check('title "🏆 Office Standings"', b.d.querySelector('#hBoard .optsTitle') && b.d.querySelector('#hBoard .optsTitle').textContent.trim() === '🏆 Office Standings', t.slice(0, 40));
  check('no Daily/Live switch, no Week/Month tabs', !b.d.querySelector('#hBoard button[data-k]') && !b.d.querySelector('#hBoard button[data-t]') && !/Week|Month|All-time/.test(t), t.slice(0, 80));
  check('home made exactly one api/board GET (live=1), no daily GET, no POST', b.calls.live === 1 && b.calls.other === 0 && b.calls.posts === 0 && b.calls.urls.filter(u => u.includes('api/board')).length === 1, b.calls);
  check('#hRank shows the Live "mine" data (44 pts = Navigator)', /Navigator/.test(b.d.querySelector('#hRank').textContent), b.d.querySelector('#hRank').textContent);
  const cc = b.d.querySelector('#hBoard .crownCard'), ct = cc ? cc.textContent.replace(/\s+/g, ' ') : '';
  check('crown card: shared win lists both names, 👑, holder rank name, "won last game"', !!cc && /Sam/.test(ct) && /Priya/.test(ct) && /👑/.test(ct) && /Globetrotter/.test(ct) && /won last game/.test(ct) && cc.innerHTML.includes('<svg'), ct);
  const heads = [...b.d.querySelectorAll('#hBoard .tierHead')].map(x => x.textContent.trim());
  check('tier headings high→low, only tiers with people', heads.join('|') === 'Globetrotter|Explorer|Navigator', heads);
  const rows = [...b.d.querySelectorAll('#hBoard .sbRow')];
  check('4 people rows, each with a badge', rows.length === 4 && rows.every(r => r.innerHTML.includes('<svg')), rows.length);
  const me = b.d.querySelectorAll('#hBoard .sbRow.me');
  const cardNext = (b.d.querySelector('#hRank .rcNext') || {}).textContent;
  check('own row has class me and "3 pts to next step" (same text as rank card)', me.length === 1 && /You/.test(me[0].textContent) && /3 pts to next step/.test(me[0].textContent) && cardNext === '3 pts to next step', [me.length && me[0].textContent, cardNext]);
  check('other rows have no "pts to" text', rows.filter(r => !r.classList.contains('me')).every(r => !/pts to/.test(r.textContent)));
  check('crowned rows show 👑, stars shown', /👑/.test(rows[0].textContent) && /⭐⭐⭐/.test(rows[0].textContent) && /👑/.test(rows[1].textContent) && !/👑/.test(rows[2].textContent), rows.map(r => r.textContent));
  check('names escaped (no <b> or <i> element from data)', !b.d.querySelector('#hBoard .sbRow b') && !b.d.querySelector('#hBoard .hofCell i') && /<b>Zed<\/b>/.test(t) && /<i>Kyoto<\/i>/.test(t), t);
  const cells = [...b.d.querySelectorAll('#hBoard .hofCell')];
  check('Hall of Fame: six cells in IDS order', cells.length === 6 && cells.map(c => c.dataset.h).join() === IDS.join(), cells.map(c => c.dataset.h));
  const ctext = id => { const c = b.d.querySelector(`#hBoard .hofCell[data-h="${id}"]`); return c ? c.textContent.replace(/\s+/g, ' ').trim() : ''; };
  console.log('      cells:', cells.map(c => c.textContent.replace(/\s+/g, ' ').trim()).join(' | '));
  check('🎮 Most games: Alex · 23 games', /🎮/.test(ctext('games')) && /Most games/.test(ctext('games')) && /Alex/.test(ctext('games')) && /23 games/.test(ctext('games')), ctext('games'));
  const d42 = b.w.eval('fmtDist(0.042)');   // 42 m, or 138 ft in miles
  check('🎯 Closest guess: Priya · 42 m (fmtDist) · Kyoto', /🎯/.test(ctext('close')) && /Closest guess/.test(ctext('close')) && /Priya/.test(ctext('close')) && ctext('close').includes('Priya · ' + d42 + ' · ') && /Kyoto/.test(ctext('close')), ctext('close'));
  check('⚡ Fastest guess: 3.1 s', /⚡/.test(ctext('fast')) && /Fastest guess/.test(ctext('fast')) && /3\.1 s/.test(ctext('fast')), ctext('fast'));
  check('💥 Biggest win margin: 6,120 pts', /💥/.test(ctext('margin')) && /Biggest win margin/.test(ctext('margin')) && /6,120 pts/.test(ctext('margin')), ctext('margin'));
  check('📈 Biggest comeback empty: "not set yet"', /📈/.test(ctext('comeback')) && /Biggest comeback/.test(ctext('comeback')) && /not set yet/i.test(ctext('comeback')), ctext('comeback'));
  check('🏅 Most awards tie: both names, 17 awards', /🏅/.test(ctext('awards')) && /Priya/.test(ctext('awards')) && /Sam/.test(ctext('awards')) && /17 awards/.test(ctext('awards')), ctext('awards'));
  check('dated records show a small date', /Dec/.test(ctext('close')) && !/Dec/.test(ctext('games')), ctext('close'));
  check('HOF_INFO is a global with six entries', Object.keys(b.w.__HOF || {}).join() === IDS.join());
  check('HOF_INFO fmt: comeback "up 4 places", fast "3.1 s"', b.w.__HOF.comeback.fmt(4) === 'up 4 places' && b.w.__HOF.fast.fmt(3100) === '3.1 s' && b.w.__HOF.margin.fmt(6120) === '6,120 pts' && b.w.__HOF.games.fmt(1) === '1 game');

  console.log('--- record tap list ---');
  b.d.querySelector('#hBoard .hofCell[data-h="close"]').click(); await sleep(50);
  check('click fetches ?live=1&hof=close', b.calls.hof.join() === 'close' && b.calls.urls.some(u => /api\/board\?live=1&hof=close&pid=[a-z0-9]{16}/.test(u)), b.calls.urls);
  const lr = [...b.d.querySelectorAll('#hBoard .hofList .lbRow')];
  console.log('      list:', lr.map(r => r.textContent.replace(/\s+/g, ' ').trim()).join(' | '));
  check('list shows every row (3), ranked, own row marked', lr.length === 3 && /^1\./.test(lr[0].textContent.trim()) && /Priya/.test(lr[0].textContent) && lr[1].classList.contains('me') && lr[1].textContent.includes(b.w.eval('fmtDist(3.2)')) && /Lima/.test(lr[1].textContent) && !lr[0].classList.contains('me'), lr.map(r => r.className));
  check('list title names the record', /Closest guess/.test((b.d.querySelector('#hBoard .hofList') || {}).textContent || ''));
  check('list names escaped', !b.d.querySelector('#hBoard .hofList i'));
  check('tapped cell is marked open', b.d.querySelector('#hBoard .hofCell[data-h="close"]').classList.contains('on'));
  b.d.querySelector('#hBoard .hofCell[data-h="close"]').click(); await sleep(50);
  check('second click closes it (no new fetch)', !b.d.querySelector('#hBoard .hofList') && b.calls.hof.length === 1, b.calls.hof);
  b.d.querySelector('#hBoard .hofCell[data-h="comeback"]').click(); await sleep(50);
  check('empty record list says nobody yet', /Nobody yet/i.test((b.d.querySelector('#hBoard .hofList') || {}).textContent || ''), b.txt().slice(-80));
  b.w.renderHome(); await sleep(50);
  check('re-render within 60 s: no refetch, list stays open', b.calls.live === 1 && !!b.d.querySelector('#hBoard .hofList'), b.calls.live);
  check('board: no page errors', b.errors.length === 0, b.errors);

  b = boardBrowser({ singleCrown: true }); await sleep(150);
  let cct = (b.d.querySelector('#hBoard .crownCard') || {}).textContent || '';
  check('single crown: Sam, Globetrotter, ⭐⭐⭐, not Priya', /Sam/.test(cct) && /Globetrotter/.test(cct) && /⭐⭐⭐/.test(cct) && !/Priya/.test(cct), cct);

  b = boardBrowser({ noCrown: true }); await sleep(150);
  cct = (b.d.querySelector('#hBoard .crownCard') || {}).textContent || '';
  check('no crown: top person "on top", no 👑, no "won last game"', /Sam/.test(cct) && /on top/.test(cct) && !/👑/.test(cct) && !/won last game/.test(cct) && b.errors.length === 0, cct);

  b = boardBrowser({ noMe: true }); await sleep(150);
  check('visitor with no games: board renders, no own row, no errors', b.d.querySelectorAll('#hBoard .sbRow').length === 4 && !b.d.querySelector('#hBoard .sbRow.me') && b.errors.length === 0 && /Tourist/.test(b.d.querySelector('#hRank').textContent), b.errors);

  b = boardBrowser({ empty: true }); await sleep(150);
  t = b.txt();
  check('empty: "No Live games yet. Play a Live room with 4+ people to get on the board."', t.includes('No Live games yet. Play a Live room with 4+ people to get on the board.') && !b.d.querySelector('#hBoard .crownCard') && b.d.querySelectorAll('#hBoard .hofCell').length === 6 && !/NaN|undefined/.test(t) && b.errors.length === 0, t);

  b = boardBrowser({ liveFail: true }); await sleep(150);
  check('Live GET failing: "Leaderboard unavailable", card says unavailable, not Tourist, no errors', /Leaderboard unavailable/.test(b.txt()) && /Your rank/.test(b.d.querySelector('#hRank').textContent) && /unavailable/.test(b.d.querySelector('#hRank').textContent) && !/Tourist/.test(b.d.querySelector('#hRank').textContent) && b.errors.length === 0, b.txt());

  console.log('--- help: Hall of Fame ---');
  b.w.eval('openHelp')();
  const ht = b.d.querySelector('#mbody').textContent.replace(/\s+/g, ' ');
  check('help has a Hall of Fame paragraph (six records, 4+, tap)', /Hall of Fame/.test(ht) && /4\+|4 or more/.test(ht) && /[Tt]ap/.test(ht) && ['Most games', 'Closest guess', 'Fastest guess', 'Biggest win margin', 'Biggest comeback', 'Most awards'].every(x => ht.includes(x)), ht.slice(ht.indexOf('Hall of Fame') - 10, ht.indexOf('Hall of Fame') + 300));
  check('help: no daily leaderboard text', !/daily leaderboard|post your daily|dailies to join/i.test(ht));
}
