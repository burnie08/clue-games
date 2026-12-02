// Unit test: lib/ranks.js ladder and scoring math. Prints PASS/FAIL per check.
// Usage: cd tests && node test-ranks.js
let fails = 0;
function check(label, ok, extra) { console.log((ok ? 'PASS ' : 'FAIL ') + label + (extra !== undefined ? '  -> ' + JSON.stringify(extra) : '')); if (!ok) fails++; }

const R = require('../lib/ranks.js');
check('10 ranks', R.LADDER.length === 10);
check('starts', JSON.stringify(R.LADDER.map(r => r.start)) === '[0,9,18,30,42,57,72,90,108,159]');
check('constants', R.FINAL_CLIMB === 129 && R.TOP === 159 && R.MIN_PLAYERS === 4);
check('rankOf(0) Tourist step 0', R.rankOf(0).name === 'Tourist' && R.rankOf(0).step === 0 && R.rankOf(0).toNext === 3);
check('rankOf(8) Tourist step 2, 1 to go', R.rankOf(8).step === 2 && R.rankOf(8).toNext === 1);
check('rankOf(9) Backpacker', R.rankOf(9).name === 'Backpacker' && R.rankOf(9).floor === 9);
check('rankOf(130) final climb', R.rankOf(130).name === 'Globetrotter' && R.rankOf(130).step === 3 && R.rankOf(130).floor === 129 && R.rankOf(130).toNext === 29);
check('final climb fields', (() => { const r = R.rankOf(129); return r.i === 8 && r.step === 3 && r.into === 0 && r.cost === 30 && r.toNext === 30 && r.floor === 129; })(), R.rankOf(129));
check('rankOf(159) Satellite', R.rankOf(159).name === 'Satellite' && R.rankOf(159).toNext === null && R.rankOf(159).cost === null && R.rankOf(159).floor === 159);
check('rankOf(500) Satellite', R.rankOf(500).i === 9);
check('rankOf negative clamps to Tourist', R.rankOf(-5).i === 0);
const p4 = R.placePoints([{ pid: 'a', tot: 9 }, { pid: 'b', tot: 20 }, { pid: 'c', tot: 5 }, { pid: 'd', tot: 15 }]);
check('4 players +3 +1 0 -1', p4.map(x => x.pid + x.delta).join() === 'b3,d1,a0,c-1', p4);
const p6 = R.placePoints([1, 2, 3, 4, 5, 6].map(t => ({ pid: 'p' + t, tot: t })));
check('6 players', p6.map(x => x.delta).join() === '3,1,1,0,0,-1');
const p8 = R.placePoints([1, 2, 3, 4, 5, 6, 7, 8].map(t => ({ pid: 'p' + t, tot: t })));
check('8 players', p8.map(x => x.delta).join() === '3,1,1,1,0,0,-1,-1');
const tie = R.placePoints([{ pid: 'a', tot: 10 }, { pid: 'b', tot: 10 }, { pid: 'c', tot: 5 }, { pid: 'd', tot: 1 }]);
check('tied winners both +3 and win', tie.filter(x => x.win && x.delta === 3).length === 2, tie);
check('floor holds at rank start', R.applyDelta(9, -1) === 9 && R.applyDelta(10, -1) === 9 && R.applyDelta(0, -1) === 0);
check('final climb floor', R.applyDelta(129, -1) === 129);
check('week score round trip', JSON.stringify(R.splitWeek(R.weekScore(2, -3))) === '{"wins":2,"pts":-3}');
check('starsText(7)', R.starsText(7) === '🏆⭐⭐');
check('weekKey', R.weekKey('2026-12-03') === '2026-11-30');

console.log(fails ? '\n' + fails + ' CHECK(S) FAILED' : '\nALL CHECKS PASSED');
process.exit(fails ? 1 : 0);
