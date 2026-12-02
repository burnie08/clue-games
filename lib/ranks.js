// Geo Clue live-room ranks: ladder, scoring math and date helpers. Pure functions, no I/O.
// Used by api/room.js and api/board.js.

const LADDER = [
  { name: 'Tourist', step: 3, start: 0 },
  { name: 'Backpacker', step: 3, start: 9 },
  { name: 'Hiker', step: 4, start: 18 },
  { name: 'Wayfinder', step: 4, start: 30 },
  { name: 'Navigator', step: 5, start: 42 },
  { name: 'Cartographer', step: 5, start: 57 },
  { name: 'Explorer', step: 6, start: 72 },
  { name: 'Pathfinder', step: 6, start: 90 },
  { name: 'Globetrotter', step: 7, start: 108 },
  { name: 'Satellite', step: null, start: 159 }
];
const FINAL_CLIMB = 129; // Globetrotter's last, bigger step starts here
const TOP = 159;         // Satellite
const MIN_PLAYERS = 4;

// Where a point total sits on the ladder.
function rankOf(pts) {
  pts = Math.max(0, +pts || 0);
  let i = 0;
  while (i < LADDER.length - 1 && pts >= LADDER[i + 1].start) i++;
  const r = LADDER[i];
  if (r.step === null) return { i, name: r.name, step: 0, into: pts - r.start, cost: null, toNext: null, floor: r.start };
  if (i === 8 && pts >= FINAL_CLIMB) return { i, name: r.name, step: 3, into: pts - FINAL_CLIMB, cost: TOP - FINAL_CLIMB, toNext: TOP - pts, floor: FINAL_CLIMB };
  const step = Math.floor((pts - r.start) / r.step);
  const into = pts - r.start - step * r.step;
  return { i, name: r.name, step, into, cost: r.step, toNext: r.step - into, floor: r.start };
}
const floorOf = pts => rankOf(pts).floor;

// [{pid, tot}] -> sorted best first, with place, delta (+3 / +1 / 0 / -1) and win (place 1). Ties share the better place.
function placePoints(list) {
  const n = list.length;
  return list.map(p => {
    const place = 1 + list.filter(q => q.tot > p.tot).length;
    const delta = place === 1 ? 3 : place <= Math.floor(n / 2) ? 1 : place > n - Math.floor(n / 4) ? -1 : 0;
    return { pid: p.pid, tot: p.tot, place, delta, win: place === 1 };
  }).sort((a, b) => b.tot - a.tot);
}

const applyDelta = (before, delta) => Math.max(before + delta, floorOf(before));

// Week / month board score: wins first, then points.
const weekScore = (wins, pts) => wins * 10000 + pts;
function splitWeek(score) {
  const wins = Math.round(score / 10000);
  return { wins, pts: score - wins * 10000 };
}

const starsText = n => '🏆'.repeat(Math.floor(n / 5)) + '⭐'.repeat(n % 5);

const iso = d => d.toISOString().slice(0, 10);
function parseDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const t = Date.parse(s + 'T00:00:00Z');
  return isNaN(t) || iso(new Date(t)) !== s ? null : t;
}
// Monday (UTC) of the week containing the given YYYY-MM-DD date
function weekKey(date) {
  const t = parseDate(date);
  const dow = (new Date(t).getUTCDay() + 6) % 7; // Mon=0
  return iso(new Date(t - dow * 86400000));
}

module.exports = { LADDER, FINAL_CLIMB, TOP, MIN_PLAYERS, rankOf, floorOf, placePoints, applyDelta, weekScore, splitWeek, starsText, iso, parseDate, weekKey };
