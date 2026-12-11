// Geo Clue daily-score leaderboard (weekly, monthly, all-time average). Same Upstash Redis as api/room.js.
// POST {action:'submit', pid, name, date, pts} -> {ok, added}   (one score per player per date)
// GET  ?pid=PID&d=LOCALDATE -> {week:{key,top,me}, month:{key,top,me}, all:{top,me,min}}  (entries also carry rp, stars, crown)
// GET  ?live=1&pid=PID -> {crown:{names,at}|null, people:[{name,rp,stars,crown,me}], hof:{id:[holders]}, mine:{pts,stars,crown}} (Live standings + Hall of Fame, no pids)
// GET  ?live=1&hof=ID&pid=PID -> {id, list:[{rank,name,v,at?,where?,me}]}   (ID in lib/hof.js IDS; unknown -> 400)
// Keys (prefix gc:lb:): day:DATE hash pid->pts, w:MONDAY / m:YYYY-MM zsets pid->total,
// tot / cnt hashes pid->total / games, avg zset pid->average (only 10+ games), names hash pid->name.

const DB_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const DB_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const P = 'gc:lb:';
const MIN_GAMES = 10;
const MAX_PTS = 25000;
const DAY = 24 * 3600;

async function redis(commands) {
  const r = await fetch(DB_URL + '/pipeline', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + DB_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(commands)
  });
  if (!r.ok) throw new Error('Database error ' + r.status);
  return (await r.json()).map(x => { if (x.error) throw new Error(x.error); return x.result; });
}

const { iso, parseDate, weekKey, splitWeek } = require('../lib/ranks.js');
const todayUTC = () => iso(new Date());

// flat [member, score, member, score…] -> [{pid, score}]
function pairs(flat) {
  const out = [];
  for (let i = 0; i + 1 < (flat || []).length; i += 2) out.push({ pid: flat[i], score: Math.round(+flat[i + 1]) });
  return out;
}

async function submit(body) {
  const { pid, date } = body, pts = body.pts;
  if (typeof pid !== 'string' || !/^[a-z0-9]{8,32}$/i.test(pid)) return [400, { error: 'Bad player id' }];
  if (typeof pts !== 'number' || !Number.isInteger(pts) || pts < 0 || pts > MAX_PTS) return [400, { error: 'Bad score' }];
  const t = parseDate(date), now = parseDate(todayUTC());
  if (t === null || Math.abs(t - now) > 86400000) return [400, { error: 'Bad date' }];
  const name = (typeof body.name === 'string' ? body.name.trim().slice(0, 24).trim() : '') || 'Player';

  const [added] = await redis([['HSETNX', P + 'day:' + date, pid, pts], ['EXPIRE', P + 'day:' + date, 3 * DAY]]);
  if (!added) return [200, { ok: true, added: false }];
  const wk = P + 'w:' + weekKey(date), mk = P + 'm:' + date.slice(0, 7);
  let res;
  try {
    res = await redis([
      ['ZINCRBY', wk, pts, pid], ['EXPIRE', wk, 70 * DAY],
      ['ZINCRBY', mk, pts, pid], ['EXPIRE', mk, 400 * DAY],
      ['HINCRBY', P + 'tot', pid, pts], ['HINCRBY', P + 'cnt', pid, 1],
      ['HSET', P + 'names', pid, name]
    ]);
  } catch (e) {
    // free the day slot so a retry can add the score instead of being told "already added"
    try { await redis([['HDEL', P + 'day:' + date, pid]]); } catch (e2) {}
    throw e;
  }
  const tot = +res[4], cnt = +res[5];
  if (cnt >= MIN_GAMES) await redis([['ZADD', P + 'avg', Math.round(tot / cnt), pid]]);
  return [200, { ok: true, added: true }];
}

// Rank badge data for a list of pids: 3 commands (points, stars, crown), run alone or inside another pipeline.
const RK = 'gc:rk:';
const decorCmds = pids => pids.length ? [['ZMSCORE', RK + 'pts', ...pids], ['HMGET', RK + 'stars', ...pids], ['GET', RK + 'crown']] : [];
function decorParse(res, pids) {
  const out = {};
  if (!pids.length) return out;
  let crown = [];
  try { const c = JSON.parse(res[2]); if (c && Array.isArray(c.pids)) crown = c.pids; } catch (e) {}
  pids.forEach((p, i) => { out[p] = { rp: Math.round(+res[0][i]) || 0, stars: Math.round(+res[1][i]) || 0, crown: crown.includes(p) }; });
  return out;
}
async function decorate(pids) { return decorParse(pids.length ? await redis(decorCmds(pids)) : [], pids); }

// The page sends its local date as d. Use it for week/month when it is within a day of UTC today, else UTC today.
function boardDay(d) {
  const t = parseDate(d), now = parseDate(todayUTC());
  return t !== null && Math.abs(t - now) <= 86400000 ? d : todayUTC();
}
async function read(pid, d) {
  const today = boardDay(d);
  const wKey = weekKey(today), mKey = today.slice(0, 7);
  const zs = [P + 'w:' + wKey, P + 'm:' + mKey, P + 'avg'];
  const cmds = zs.map(k => ['ZREVRANGE', k, 0, 9, 'WITHSCORES']);
  if (pid) {
    zs.forEach(k => { cmds.push(['ZREVRANK', k, pid]); cmds.push(['ZSCORE', k, pid]); });
    cmds.push(['HGET', P + 'tot', pid], ['HGET', P + 'cnt', pid]);
  }
  const r1 = await redis(cmds);
  const tops = [pairs(r1[0]), pairs(r1[1]), pairs(r1[2])];
  const mine = [0, 1, 2].map(i => pid && r1[3 + i * 2] !== null && r1[3 + i * 2] !== undefined ? { rank: +r1[3 + i * 2] + 1, score: Math.round(+r1[4 + i * 2]) } : null);
  const myTot = pid ? +r1[9] || 0 : 0, myCnt = pid ? +r1[10] || 0 : 0;

  const seen = [...new Set([].concat(...tops).map(e => e.pid).concat(pid ? [pid] : []))];
  const avgPids = tops[2].map(e => e.pid);
  const cmds2 = [];
  if (seen.length) cmds2.push(['HMGET', P + 'names', ...seen]);
  if (avgPids.length) cmds2.push(['HMGET', P + 'cnt', ...avgPids]);
  const dIdx = cmds2.length;
  cmds2.push(...decorCmds(seen));
  const r2 = cmds2.length ? await redis(cmds2) : [];
  const deco = decorParse(r2.slice(dIdx, dIdx + 3), seen);
  const bd = p => deco[p] || { rp: 0, stars: 0, crown: false };
  const names = {}; (seen.length ? r2[0] : []).forEach((n, i) => { names[seen[i]] = n || 'Player'; });
  const games = {}; if (avgPids.length) r2[seen.length ? 1 : 0].forEach((c, i) => { games[avgPids[i]] = +c || 0; });

  const mk = (list, withGames) => list.map((e, i) => {
    const o = { name: names[e.pid], score: e.score, rank: i + 1, ...bd(e.pid) };
    if (withGames) o.games = games[e.pid] || 0;
    return o;
  });
  const me = i => mine[i] ? { name: names[pid], score: mine[i].score, rank: mine[i].rank, games: myCnt, ...bd(pid) } : null;
  const allMe = myCnt > 0 ? { name: names[pid], score: Math.round(myTot / myCnt), rank: mine[2] ? mine[2].rank : null, games: myCnt, ...bd(pid) } : null;
  return {
    week: { key: wKey, top: mk(tops[0]), me: me(0) },
    month: { key: mKey, top: mk(tops[1]), me: me(1) },
    all: { top: mk(tops[2], true), me: allMe, min: MIN_GAMES }
  };
}

// Live office standings + Hall of Fame (keys written by api/room.js). No pids leave the server.
const { IDS, BEST_IDS, LOWER_BETTER, pickTop } = require('../lib/hof.js');
const COUNT_IDS = ['games', 'awards'];
const bestKey = id => RK + 'hof:' + id, detKey = id => RK + 'hofd:' + id;
const rangeCmd = (key, id, n) => [LOWER_BETTER.includes(id) ? 'ZRANGE' : 'ZREVRANGE', key, 0, n - 1, 'WITHSCORES'];
function parseDet(s) {
  try { const o = JSON.parse(s); if (o && typeof o === 'object' && isFinite(+o.v) && typeof o.at === 'number' && isFinite(o.at)) return o; } catch (e) {}
  return null;
}
function holder(id, o, name) { const h = { name: name || 'Player', v: +o.v }; if (o.at !== undefined) h.at = o.at; if (o.where) h.where = o.where; return h; }

async function readLive(pid) {
  // round trip 1: who is on top of everything, the crown, and my rank points
  const c1 = [['ZREVRANGE', RK + 'pts', 0, 99, 'WITHSCORES'], ['GET', RK + 'crown']];
  BEST_IDS.forEach(id => c1.push(rangeCmd(bestKey(id), id, 10)));
  COUNT_IDS.forEach(id => c1.push(['ZREVRANGE', RK + id, 0, 9, 'WITHSCORES']));
  if (pid) c1.push(['ZSCORE', RK + 'pts', pid]);
  const r1 = await redis(c1);
  const people = pairs(r1[0]);
  let crown = null;
  try { const c = JSON.parse(r1[1]); if (c && Array.isArray(c.pids)) crown = c; } catch (e) {}
  const bestTops = {}; BEST_IDS.forEach((id, i) => { bestTops[id] = pairs(r1[2 + i]); });
  const cntTops = {}; COUNT_IDS.forEach((id, i) => { cntTops[id] = pairs(r1[2 + BEST_IDS.length + i]); });
  const myPts = pid ? r1[2 + BEST_IDS.length + COUNT_IDS.length] : null;

  // round trip 2: names + stars for people and count holders, details for best-record contenders
  const topCount = {};
  COUNT_IDS.forEach(id => { const top = cntTops[id].length ? cntTops[id][0].score : 0; topCount[id] = top > 0 ? cntTops[id].filter(e => e.score === top) : []; });
  const need = [...new Set(people.map(e => e.pid).concat(...COUNT_IDS.map(id => topCount[id].map(e => e.pid))).concat(pid ? [pid] : []))];
  const c2 = [];
  if (need.length) c2.push(['HMGET', RK + 'names', ...need], ['HMGET', RK + 'stars', ...need]);
  const dIdx = c2.length, detBy = {};
  BEST_IDS.forEach(id => { const ps = bestTops[id].map(e => e.pid); if (ps.length) { detBy[id] = c2.length; c2.push(['HMGET', detKey(id), ...ps]); } });
  const r2 = c2.length ? await redis(c2) : [];
  const names = {}, stars = {};
  need.forEach((p, i) => { names[p] = r2[0][i] || 'Player'; stars[p] = Math.round(+r2[1][i]) || 0; });
  const crownPids = crown ? crown.pids : [];

  const rows = people.map(e => ({ pid: e.pid, name: names[e.pid], rp: e.score, stars: stars[e.pid] || 0, crown: crownPids.includes(e.pid) }));
  rows.sort((a, b) => b.rp - a.rp || b.stars - a.stars);
  const hof = {};
  BEST_IDS.forEach(id => {
    if (!(id in detBy)) { hof[id] = []; return; }
    const entries = [];
    bestTops[id].forEach((e, i) => { const o = parseDet(r2[detBy[id]][i]); if (o) entries.push({ pid: e.pid, v: +o.v, at: o.at, name: o.name, where: o.where }); });
    hof[id] = pickTop(id, entries).map(e => holder(id, e, e.name));
  });
  COUNT_IDS.forEach(id => { hof[id] = topCount[id].map(e => ({ name: names[e.pid], v: e.score })); });
  return {
    crown: crown ? { names: Array.isArray(crown.names) ? crown.names : [], at: crown.at } : null,
    people: rows.slice(0, 100).map(p => ({ name: p.name, rp: p.rp, stars: p.stars, crown: p.crown, me: !!pid && p.pid === pid })),
    hof,
    mine: { pts: Math.round(+myPts) || 0, stars: pid ? stars[pid] || 0 : 0, crown: !!pid && crownPids.includes(pid) }
  };
}

// Full list for one record: every player once, best first (ties by when it happened, or by name for counts).
async function readHof(id, pid) {
  const best = BEST_IDS.includes(id);
  const r1 = await redis([best ? rangeCmd(bestKey(id), id, 100) : ['ZREVRANGE', RK + id, 0, 99, 'WITHSCORES']]);
  const ps = pairs(r1[0]);
  if (!ps.length) return { id, list: [] };
  const pids = ps.map(e => e.pid);
  const r2 = await redis([['HMGET', best ? detKey(id) : RK + 'names', ...pids]]);
  const out = [];
  ps.forEach((e, i) => {
    if (best) {
      const o = parseDet(r2[0][i]);
      if (o) out.push({ ...holder(id, o, o.name), me: !!pid && e.pid === pid });
    } else out.push({ name: r2[0][i] || 'Player', v: e.score, me: !!pid && e.pid === pid });
  });
  const dir = LOWER_BETTER.includes(id) ? 1 : -1;
  out.sort((a, b) => best ? (a.v - b.v) * dir || a.at - b.at : b.v - a.v || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return { id, list: out.slice(0, 100).map((e, i) => ({ rank: i + 1, ...e })) };
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!DB_URL || !DB_TOKEN) return res.status(503).json({ error: 'nodb' });
  try {
    if (req.method === 'POST') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
      if (body.action !== 'submit') return res.status(400).json({ error: 'Unknown action' });
      const [code, j] = await submit(body);
      return res.status(code).json(j);
    }
    const q = (req.query && req.query.pid) || '';
    const pid = typeof q === 'string' && /^[a-z0-9]{8,32}$/i.test(q) ? q : '';
    const d = req.query && req.query.d;
    if (req.query && req.query.live) {
      const hid = req.query.hof;
      if (hid !== undefined) {
        if (typeof hid !== 'string' || !IDS.includes(hid)) return res.status(400).json({ error: 'Unknown record' });
        return res.status(200).json(await readHof(hid, pid));
      }
      return res.status(200).json(await readLive(pid));
    }
    return res.status(200).json(await read(pid, typeof d === 'string' ? d : ''));
  } catch (e) {
    return res.status(500).json({ error: e.message || 'Server error' });
  }
};
module.exports.weekKey = weekKey;
