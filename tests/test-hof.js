// Unit test: lib/hof.js Hall of Fame record maths. Prints PASS/FAIL per check.
// Usage: cd tests && node test-hof.js
let fails = 0;
function check(label, ok, extra) { console.log((ok ? 'PASS ' : 'FAIL ') + label + (extra !== undefined ? '  -> ' + JSON.stringify(extra) : '')); if (!ok) fails++; }

const H = require('../lib/hof.js');

// rows: [pid, [guess|null x5]] ; guess = [pts, km, t] (lat is set when km is not null)
const gu = a => a ? { pts: a[0], km: a[1], t: a[2], lat: a[1] == null ? null : 1, lng: a[1] == null ? null : 1 } : null;
const mk = rows => rows.map(([pid, gs]) => ({ pid, name: pid + '-name', g: gs.map(gu) }));
const rounds = [{ desc: 'Paris' }, { region: 'Japan' }, {}, { desc: 'Lima' }, { desc: 'Cairo' }];

check('constants', JSON.stringify(H.IDS) === '["games","close","fast","margin","comeback","awards"]'
  && JSON.stringify(H.BEST_IDS) === '["close","fast","margin","comeback"]'
  && JSON.stringify(H.LOWER_BETTER) === '["close","fast"]' && H.FAST_MIN_PTS === 4000);

// close
let s = H.gameStats(mk([['A', [[100, 5, 1000], [4000, 0.04, 2000], [100, 9, 1000], [100, 3, 1000], [100, 2, 1000]]], ['B', [null, null, null, null, null]]]), rounds);
check('close picks each pid min km', s.bests.close.A.v === 0.04 && s.bests.close.A.where === 'Japan', s.bests.close);
check('player with no guesses has no entries', !s.bests.close.B && !s.bests.fast.B);

// fast
s = H.gameStats(mk([['B', [[3999, 1, 1000], [4200, 1, 2500], [100, 1, 100], null, null]], ['C', [[100, 1, 500], null, null, null, null]]]), rounds);
check('fast ignores guesses under 4000', s.bests.fast.B.v === 2500 && s.bests.fast.B.where === 'Japan' && !s.bests.fast.C, s.bests.fast);

// null km / missing t
s = H.gameStats(mk([['A', [[4500, null, 900], [4500, 7, undefined], [4800, null, undefined], null, null]]]), rounds);
check('skips null km and missing t', s.bests.close.A.v === 7 && !s.bests.fast.A, s.bests);
check('no NaN values', !/NaN/.test(JSON.stringify(s)));
s = H.gameStats(mk([['A', [[4500, null, 900], [100, null, undefined], null, null, null]]]), rounds);
check('null km guess not in close or fast', !s.bests.close.A && !s.bests.fast.A, s.bests);

// margin
s = H.gameStats(mk([['A', [[5000, 1, 1], [5000, 1, 1], [5000, 1, 1], [5000, 1, 1], null]], ['B', [[3500, 1, 1], [3500, 1, 1], [3500, 1, 1], [3500, 1, 1], null]], ['C', [[100, 1, 1], null, null, null, null]]]), rounds);
check('margin only for clear winner', JSON.stringify(s.bests.margin) === '{"A":{"v":6000}}', s.bests.margin);
s = H.gameStats(mk([['A', [[5000, 1, 1], null, null, null, null]], ['B', [[5000, 1, 1], null, null, null, null]], ['C', [[100, 1, 1], null, null, null, null]]]), rounds);
check('margin empty on tie for first', Object.keys(s.bests.margin).length === 0, s.bests.margin);

// comeback
s = H.gameStats(mk([
  ['A', [[5000, 1, 1], [0, 1, 1], [0, 1, 1], [0, 1, 1], [0, 1, 1]]],
  ['B', [[4000, 1, 1], [0, 1, 1], [0, 1, 1], [0, 1, 1], [0, 1, 1]]],
  ['C', [[3000, 1, 1], [0, 1, 1], [0, 1, 1], [0, 1, 1], [0, 1, 1]]],
  ['D', [[1000, 1, 1], [5000, 1, 1], [5000, 1, 1], [5000, 1, 1], [5000, 1, 1]]]]), rounds);
check('comeback needs 2 places (D 4th -> 1st = 3)', s.bests.comeback.D.v === 3 && Object.keys(s.bests.comeback).length === 1, s.bests.comeback);
const cbAward = s.awards.find(a => a.title === 'Comeback Kid');
check('Comeback Kid award', cbAward && cbAward.pids.join() === 'D' && cbAward.detail === 'up 3 places' && cbAward.counts === true, cbAward);
s = H.gameStats(mk([
  ['A', [[5000, 1, 1], [0, 1, 1], null, null, null]],
  ['B', [[4000, 1, 1], [3000, 1, 1], null, null, null]],
  ['C', [[1000, 1, 1], [5000, 1, 1], null, null, null]]]), rounds);
check('1 place climb gives no comeback', Object.keys(s.bests.comeback).length === 0 && !s.awards.find(a => a.title === 'Comeback Kid'), s.bests.comeback);

// awards
s = H.gameStats(mk([
  ['A', [[4000, 1, 8000], [5000, 0.5, 2000], null, null, null]],
  ['B', [[100, 900, 1000], [5000, 20, 1000], null, null, null]],
  ['C', [[2000, 30, 5000], null, null, null, null]]]), rounds);
const byTitle = t => s.awards.find(a => a.title === t);
check('award order', s.awards.map(a => a.title).join() === 'Sharpshooter,Quick Draw,Lost Tourist,Perfect', s.awards.map(a => a.title));
check('Sharpshooter = min single km', byTitle('Sharpshooter').pids.join() === 'A' && byTitle('Sharpshooter').icon === '🎯' && byTitle('Sharpshooter').counts === true);
check('Sharpshooter/Lost Tourist carry raw km', byTitle('Sharpshooter').km === 0.5 && byTitle('Lost Tourist').km === 900 && byTitle('Sharpshooter').where === 'Japan', [byTitle('Sharpshooter'), byTitle('Lost Tourist')]);
check('Quick Draw = min average t', byTitle('Quick Draw').pids.join() === 'B' && byTitle('Quick Draw').detail === 'avg 1.0 s', byTitle('Quick Draw'));
check('Lost Tourist = max km, not counted', byTitle('Lost Tourist').pids.join() === 'B' && byTitle('Lost Tourist').counts === false);
check('Perfect all equal', byTitle('Perfect').pids.join() === 'A,B' && byTitle('Perfect').detail === '1 perfect round' && byTitle('Perfect').counts === true, byTitle('Perfect'));
s = H.gameStats(mk([['A', [[5000, 1, 1], [5000, 1, 1], null, null, null]], ['B', [[5000, 1, 1], null, null, null, null]]]), rounds);
const pf = s.awards.find(a => a.title === 'Perfect');
check('Perfect unequal -> perfect map', pf.detail === 'perfect rounds' && JSON.stringify(pf.perfect) === '{"A":2,"B":1}', pf);

// awardCounts
const ac = H.awardCounts([
  { title: 'Sharpshooter', pids: ['A', 'B'], counts: true },
  { title: 'Lost Tourist', pids: ['A'], counts: false },
  { title: 'Perfect', pids: ['A'], counts: true }]);
check('awardCounts skips Lost Tourist and counts ties', ac.A === 2 && ac.B === 1 && Object.keys(ac).length === 2, ac);

// isBetter
check('isBetter', H.isBetter('close', 1, 2) === true && H.isBetter('margin', 1, 2) === false && H.isBetter('fast', 5, 5) === false && H.isBetter('margin', 1, null) === true);

// pickTop
check('pickTop tie keeps earliest', JSON.stringify(H.pickTop('margin', [{ pid: 'a', v: 5, at: 100 }, { pid: 'b', v: 5, at: 50 }]).map(e => e.pid)) === '["b"]');
check('pickTop same at shares', H.pickTop('margin', [{ pid: 'a', v: 5, at: 50 }, { pid: 'b', v: 5, at: 50 }]).length === 2);
check('pickTop best value first', H.pickTop('close', [{ pid: 'a', v: 5, at: 1 }, { pid: 'b', v: 2, at: 99 }]).map(e => e.pid).join() === 'b');

// topChanges
check('topChanges tie keeps old holder', H.topChanges('close', { v: 0.04 }, { B: { v: 0.04 } }) === null);
check('topChanges strictly better', JSON.stringify(H.topChanges('close', { v: 0.04 }, { B: { v: 0.03 } })) === '{"v":0.03,"pids":["B"]}');
check('topChanges no old top', JSON.stringify(H.topChanges('margin', null, { B: { v: 100 }, C: { v: 100 } })) === '{"v":100,"pids":["B","C"]}');
check('topChanges worse -> null', H.topChanges('margin', { v: 500 }, { B: { v: 100 } }) === null);

console.log(fails ? '\n' + fails + ' FAILED' : '\nALL PASSED');
process.exit(fails ? 1 : 0);
