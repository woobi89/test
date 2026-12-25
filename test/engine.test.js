// 실행: node --test
const test = require('node:test'), assert = require('node:assert'), E = require('../web/engine.js');

// 재현 가능한 가짜 시세
function fake(n = 900, seed = 7) {
  let x = seed, p = 100; const r = () => (x = x * 16807 % 2147483647) / 2147483647, out = [], d = new Date('2023-01-02T00:00:00Z');
  while (out.length < n) {
    if (d.getUTCDay() % 6) { const o = p * (1 + (r() - .5) * .01), c = o * (1 + (r() - .497) * .05 + Math.sin(out.length / 40) * .004); out.push([d.toISOString().slice(0, 10), o, Math.max(o, c) * (1 + r() * .01), Math.min(o, c) * (1 - r() * .01), c, 1000 + r() * 1000]); p = c; }
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

test('이동평균과 RSI 기준값', () => {
  assert.deepEqual(E.sma([1, 2, 3, 4], 2), [null, 1.5, 2.5, 3.5]);
  // Wilder RSI 교과서 예제(StockCharts), 첫 값 70.46(공개 표는 중간 반올림으로 70.53)
  const c = [44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.10, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28, 46.28, 46.00];
  const r = E.rsi(c); assert.equal(r[13], null); assert.ok(Math.abs(r[14] - 70.5) < 0.1, r[14]); assert.ok(Math.abs(r[15] - 66.3) < 0.2, r[15]);
});
test('신호는 미래 봉을 보지 않는다', () => {
  const b = fake();
  for (const s in E.STRATS) {
    const all = E.signals(b, E.indicators(b), s);
    for (const n of [300, 517, 740]) { const cut = b.slice(0, n); assert.deepEqual(E.signals(cut, E.indicators(cut), s), all.filter(x => x.i < n), s + n); }
  }
});
test('백테스트는 신호 다음 봉 시가에 체결된다', () => {
  let total = 0;
  for (const seed of [7, 11, 23]) for (const s in E.STRATS) {
    const b = fake(900, seed), ix = E.indicators(b), t = E.backtest(b, ix, s), buys = new Set(E.signals(b, ix, s).filter(x => x.t === 'B').map(x => x.i));
    let eq = 1;
    for (const x of t.trades) { total++; assert.ok(buys.has(x.a - 1)); assert.ok(x.b >= x.a); if (x.why === '신호') assert.ok(Math.abs(x.r - (b[x.b][1] / b[x.a][1] * .9975 - 1)) < 1e-9); eq *= 1 + x.r; }
    assert.ok(Math.abs(eq * (1 + (t.open || 0)) - 1 - t.ret) < 1e-9); assert.ok(t.mdd <= 0);
  }
  assert.ok(total > 20, String(total));
});
test('주봉 합치기는 고가·저가·거래량을 보존한다', () => {
  const b = fake(400), w = E.resample(b, 'W'), sum = a => a.reduce((p, x) => p + x[5], 0);
  assert.ok(Math.abs(sum(b) - sum(w)) < 1e-6); assert.equal(Math.max(...b.map(x => x[2])), Math.max(...w.map(x => x[2]))); assert.equal(w.at(-1)[4], b.at(-1)[4]);
});
test('가격 기준의 순서: 손절 < 2차 < 1차 < 목표, 점수는 0~100', () => {
  for (const seed of [3, 7, 11, 23, 42]) for (const n of [120, 400, 900]) for (const s in E.STRATS) {
    const b = fake(n, seed), ix = E.indicators(b), l = E.levels(b, ix, s);
    assert.ok(l.stop < l.b2 && l.b2 < l.b1 && l.avg < l.t1 && l.t1 < l.t2 && l.rr > 0, JSON.stringify([s, seed, n, l]));
    const sc = E.scorecard(b, ix, 50); assert.ok(sc.total >= 0 && sc.total <= 100);
  }
});
test('공포탐욕은 0~100, 자료가 짧으면 계산하지 않는다', () => {
  const f = E.fearGreed(fake()); assert.ok(f.s >= 0 && f.s <= 100); assert.equal(Object.keys(f.ax).length, 6); assert.equal(E.fearGreed(fake(150)), null);
});
test('적립 계산: 가격이 그대로면 목표/적립액 개월이 걸린다', () => {
  const n = 200, d = { m: Array.from({ length: n }, (_, i) => `${2000 + Math.floor(i / 12)}-${String(i % 12 + 1).padStart(2, '0')}`), fx: Array(n).fill(1000), TQQQ: Array(n).fill(10) };
  const r = E.dca(d, { TQQQ: 1 }, 100, 2950, '2000-01'); assert.equal(r.mid, 30); assert.ok(Math.abs(r.worst.low - 1) < 1e-9); assert.equal(r.tax, 0); assert.equal(r.n, 80);
});
