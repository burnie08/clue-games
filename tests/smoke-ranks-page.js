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
  check('default shows Tourist, no NaN/undefined', /Tourist/.test(card()) && !/NaN|undefined/.test(card()) && /3 pts to next step/.test(card()), card());
  T.renderRankCard({ pts: 140, stars: 6, crown: true });
  check('final climb: "19 pts to Satellite", crown, stars', /Globetrotter/.test(card()) && /19 pts to Satellite/.test(card()) && /👑/.test(card()) && /🏆⭐/.test(card()), card());
  T.renderRankCard({ pts: 170, stars: 0, crown: false });
  check('Satellite: no "pts to" line', /Satellite/.test(card()) && !/pts to/.test(card()), card());
  check('no page errors', b.errors.length === 0, b.errors);
  console.log(fails ? `\n${fails} FAILED` : '\nAll passed'); process.exit(fails ? 1 : 0);
})();
