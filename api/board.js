// Geo Clue daily-score leaderboard (weekly, monthly, all-time average). Same Upstash Redis as api/room.js.
// POST {action:'submit', pid, name, date, pts} -> {ok, added}   (one score per player per date)
// GET  ?pid=PID&d=LOCALDATE -> {week:{key,top,me}, month:{key,top,me}, all:{top,me,min}}  (entries also carry rp, stars, crown)
// GET  ?live=1&pid=PID&d=LOCALDATE -> live-room lists {week, month, all, mine:{pts,stars,crown}} from gc:rk:* keys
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

// Live-room lists: week/month (wins then points) and all-time rank points, with badge data. Names from gc:rk:names.
async function readLive(pid, d) {
  const today = todayUTC();   // api/room.js files live games by the server's UTC date
  const wKey = weekKey(today), mKey = today.slice(0, 7);
  const zs = [RK + 'w:' + wKey, RK + 'm:' + mKey, RK + 'pts'];
  const cmds = zs.map(k => ['ZREVRANGE', k, 0, 9, 'WITHSCORES']);
  if (pid) zs.forEach(k => { cmds.push(['ZREVRANK', k, pid]); cmds.push(['ZSCORE', k, pid]); });
  const r1 = await redis(cmds);
  const tops = [pairs(r1[0]), pairs(r1[1]), pairs(r1[2])];
  const mine = [0, 1, 2].map(i => pid && r1[3 + i * 2] !== null && r1[3 + i * 2] !== undefined ? { rank: +r1[3 + i * 2] + 1, score: Math.round(+r1[4 + i * 2]) } : null);
  const seen = [...new Set([].concat(...tops).map(e => e.pid).concat(pid ? [pid] : []))];
  const r2 = seen.length ? await redis([['HMGET', RK + 'names', ...seen], ...decorCmds(seen)]) : [];
  const names = {}; if (seen.length) r2[0].forEach((n, i) => { names[seen[i]] = n || 'Player'; });
  const deco = decorParse(r2.slice(1, 4), seen);
  const bd = p => deco[p] || { rp: 0, stars: 0, crown: false };
  const wk = (e, rank) => { const s = splitWeek(e.score); return { name: names[e.pid], rank, wins: s.wins, pts: s.pts, ...bd(e.pid) }; };
  const al = (e, rank) => { const b = bd(e.pid); return { name: names[e.pid], rank, score: b.rp, ...b }; };
  const me = (i, f) => mine[i] ? f({ pid, score: mine[i].score }, mine[i].rank) : null;
  const b = pid ? bd(pid) : { rp: 0, stars: 0, crown: false };
  return {
    week: { key: wKey, top: tops[0].map((e, i) => wk(e, i + 1)), me: me(0, wk) },
    month: { key: mKey, top: tops[1].map((e, i) => wk(e, i + 1)), me: me(1, wk) },
    all: { top: tops[2].map((e, i) => al(e, i + 1)), me: me(2, al) },
    mine: { pts: b.rp, stars: b.stars, crown: b.crown }
  };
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
    if (req.query && req.query.live) return res.status(200).json(await readLive(pid, typeof d === 'string' ? d : ''));
    return res.status(200).json(await read(pid, typeof d === 'string' ? d : ''));
  } catch (e) {
    return res.status(500).json({ error: e.message || 'Server error' });
  }
};
module.exports.weekKey = weekKey;
