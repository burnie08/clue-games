// Geo Clue Hall of Fame: record maths for counted live games. Pure functions, no I/O.
// Used by api/room.js when a game is ranked. Award rules mirror liveAwards() in geo-clue.html.

const IDS = ['games', 'close', 'fast', 'margin', 'comeback', 'awards'];
const BEST_IDS = ['close', 'fast', 'margin', 'comeback'];
const LOWER_BETTER = ['close', 'fast'];   // smaller is better; the rest: bigger is better
const FAST_MIN_PTS = 4000;                // Fastest guess only counts good guesses

const isNum = x => typeof x === 'number' && isFinite(x);
const fmtKm = km => km < 1 ? Math.round(km * 1000) + ' m' : (km < 100 ? km.toFixed(1) : Math.round(km)) + ' km';
// place = 1 + players with a strictly higher total, so ties share the better place
function placesOf(tots) {
  const o = {};
  Object.keys(tots).forEach(id => { o[id] = 1 + Object.keys(tots).filter(j => tots[j] > tots[id]).length; });
  return o;
}

// players: [{pid, name, g:[guess|null x5]}] (one per device), rounds: [{desc?, region?}]
// -> { awards: [{icon, title, pids, detail, counts, perfect?, km? (Sharpshooter/Lost Tourist), where? (Sharpshooter)}], bests: {close, fast, margin, comeback} }
function gameStats(players, rounds) {
  players = players || []; rounds = rounds || [];
  const whereOf = r => { const R = rounds[r] || {}; return R.desc || R.region || ''; };
  const bests = { close: {}, fast: {}, margin: {}, comeback: {} };
  const awards = [];
  const add = (icon, title, pids, detail, counts, extra) => { if (pids.length) awards.push(Object.assign({ icon, title, pids, detail, counts }, extra || {})); };

  // guesses on the map with a real distance
  const placed = [];
  players.forEach(p => (p.g || []).forEach((g, r) => {
    if (g && g.lat != null && isNum(+g.km) && g.km !== null) placed.push({ pid: p.pid, r, g, km: +g.km });
  }));

  // bests: close (lowest km) and fast (lowest t among 4000+ guesses), per pid
  placed.forEach(x => {
    const cur = bests.close[x.pid];
    if (!cur || x.km < cur.v) bests.close[x.pid] = { v: x.km, where: whereOf(x.r) };
    if (isNum(x.g.t) && (+x.g.pts || 0) >= FAST_MIN_PTS) {
      const f = bests.fast[x.pid];
      if (!f || x.g.t < f.v) bests.fast[x.pid] = { v: x.g.t, where: whereOf(x.r) };
    }
  });

  // margin: winner total minus 2nd total, only when one clear winner
  const tot = {}, tot0 = {};
  players.forEach(p => {
    tot[p.pid] = 0; tot0[p.pid] = 0;
    (p.g || []).forEach((g, r) => { const pts = g ? +g.pts || 0 : 0; tot[p.pid] += pts; if (r === 0) tot0[p.pid] += pts; });
  });
  const sorted = Object.keys(tot).sort((a, b) => tot[b] - tot[a]);
  if (sorted.length >= 2 && tot[sorted[0]] > tot[sorted[1]]) bests.margin[sorted[0]] = { v: tot[sorted[0]] - tot[sorted[1]] };

  // comeback: places climbed from after round 1 to the final
  const p0 = placesOf(tot0), p4 = placesOf(tot), up = {};
  players.forEach(p => { up[p.pid] = p0[p.pid] - p4[p.pid]; if (up[p.pid] >= 2) bests.comeback[p.pid] = { v: up[p.pid] }; });

  // awards, in page order
  if (placed.length) {
    const min = Math.min(...placed.map(x => x.km)), best = placed.filter(x => x.km === min), where = whereOf(best[0].r);
    add('🎯', 'Sharpshooter', [...new Set(best.map(x => x.pid))], (where ? where + ' · ' : '') + fmtKm(min), true, { km: min, where });
  }
  const avg = {};   // only placed guesses with a numeric time (older guesses have none)
  players.forEach(p => {
    const ts = placed.filter(x => x.pid === p.pid && isNum(x.g.t)).map(x => x.g.t);
    if (ts.length) avg[p.pid] = ts.reduce((a, b) => a + b, 0) / ts.length;
  });
  const fastIds = Object.keys(avg);
  if (fastIds.length) { const m = Math.min(...fastIds.map(id => avg[id])); add('⚡', 'Quick Draw', fastIds.filter(id => avg[id] === m), `avg ${(m / 1000).toFixed(1)} s`, true); }
  if (placed.length) {
    const max = Math.max(...placed.map(x => x.km));
    add('🧭', 'Lost Tourist', [...new Set(placed.filter(x => x.km === max).map(x => x.pid))], `${fmtKm(max)} off`, false, { km: max });
  }
  const most = players.length ? Math.max(...players.map(p => up[p.pid])) : 0;
  if (most >= 2) add('📈', 'Comeback Kid', players.filter(p => up[p.pid] === most).map(p => p.pid), `up ${most} places`, true);
  const perf = {};
  players.forEach(p => (p.g || []).forEach(g => { if (g && g.pts === 5000) perf[p.pid] = (perf[p.pid] || 0) + 1; }));
  const pids = Object.keys(perf);
  if (pids.length) {
    const counts = [...new Set(pids.map(id => perf[id]))];
    if (counts.length === 1) add('💯', 'Perfect', pids, `${counts[0]} perfect round${counts[0] > 1 ? 's' : ''}`, true);
    else awards.push({ icon: '💯', title: 'Perfect', pids, detail: 'perfect rounds', counts: true, perfect: perf });
  }
  return { awards, bests };
}

// One per counting award a pid is named in -> {pid: n}
function awardCounts(awards) {
  const o = {};
  (awards || []).forEach(a => { if (a.counts) (a.pids || []).forEach(id => { o[id] = (o[id] || 0) + 1; }); });
  return o;
}

// a strictly better than b? (null b: anything beats it)
function isBetter(id, a, b) {
  if (b == null) return true;
  return LOWER_BETTER.includes(id) ? a < b : a > b;
}

// entries [{pid, v, at}] -> all with the best v and, among those, the earliest at (same at: all kept)
function pickTop(id, entries) {
  let best = [];
  (entries || []).forEach(e => {
    if (!best.length || isBetter(id, e.v, best[0].v)) best = [e];
    else if (e.v === best[0].v) best.push(e);
  });
  if (!best.length) return [];
  const at = Math.min(...best.map(e => e.at));
  return best.filter(e => e.at === at);
}

// oldTop {v}|null, gameBests {pid:{v}} -> {v, pids} if this game strictly beats the old top, else null
function topChanges(id, oldTop, gameBests) {
  const pids = Object.keys(gameBests || {});
  if (!pids.length) return null;
  let v = gameBests[pids[0]].v;
  pids.forEach(p => { if (isBetter(id, gameBests[p].v, v)) v = gameBests[p].v; });
  if (oldTop && !isBetter(id, v, oldTop.v)) return null;
  return { v, pids: pids.filter(p => gameBests[p].v === v) };
}

module.exports = { IDS, BEST_IDS, LOWER_BETTER, FAST_MIN_PTS, gameStats, awardCounts, isBetter, pickTop, topChanges };
