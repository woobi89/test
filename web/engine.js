// 지표 · 신호 · 백테스트 엔진. 브라우저(window.Engine)와 Node(require) 양쪽에서 씁니다.
// 봉(bar) 형식: [시각, 시가, 고가, 저가, 종가, 거래량]
(function (root) {
  const O = 1, H = 2, L = 3, C = 4, V = 5;
  const clamp = (x, a = 0, b = 100) => Math.max(a, Math.min(b, x));

  function sma(a, n) {
    const out = Array(a.length).fill(null);
    let s = 0;
    for (let i = 0; i < a.length; i++) {
      s += a[i];
      if (i >= n) s -= a[i - n];
      if (i >= n - 1) out[i] = s / n;
    }
    return out;
  }
  function boll(c, n = 20, k = 2) {
    const mid = sma(c, n), up = [], lo = [], pb = [];
    for (let i = 0; i < c.length; i++) {
      if (mid[i] == null) { up.push(null); lo.push(null); pb.push(null); continue; }
      let v = 0;
      for (let j = i - n + 1; j <= i; j++) v += (c[j] - mid[i]) ** 2;
      const sd = Math.sqrt(v / n);
      up.push(mid[i] + k * sd); lo.push(mid[i] - k * sd);
      pb.push(sd ? (c[i] - lo[i]) / (up[i] - lo[i]) * 100 : 50);
    }
    return { mid, up, lo, pb };
  }
  // Wilder 방식 RSI
  function rsi(c, n = 14) {
    const out = Array(c.length).fill(null);
    let g = 0, d = 0;
    for (let i = 1; i < c.length; i++) {
      const x = c[i] - c[i - 1], u = Math.max(x, 0), w = Math.max(-x, 0);
      if (i <= n) { g += u / n; d += w / n; }
      else { g = (g * (n - 1) + u) / n; d = (d * (n - 1) + w) / n; }
      if (i >= n) out[i] = g + d === 0 ? 50 : 100 * g / (g + d);
    }
    return out;
  }
  function stochK(b, n = 14) {
    return b.map((x, i) => {
      if (i < n - 1) return null;
      const w = b.slice(i - n + 1, i + 1), hi = Math.max(...w.map(y => y[H])), lo = Math.min(...w.map(y => y[L]));
      return hi === lo ? 50 : (x[C] - lo) / (hi - lo) * 100;
    });
  }
  function cci(b, n = 20) {
    const tp = b.map(x => (x[H] + x[L] + x[C]) / 3), m = sma(tp, n);
    return tp.map((x, i) => {
      if (m[i] == null) return null;
      let d = 0;
      for (let j = i - n + 1; j <= i; j++) d += Math.abs(tp[j] - m[i]);
      return d ? (x - m[i]) / (0.015 * d / n) : 0;
    });
  }
  function atr(b, n = 14) {
    const out = Array(b.length).fill(null);
    let a = 0;
    for (let i = 1; i < b.length; i++) {
      const p = b[i - 1][C], tr = Math.max(b[i][H] - b[i][L], Math.abs(b[i][H] - p), Math.abs(b[i][L] - p));
      a = i <= n ? a + tr / n : (a * (n - 1) + tr) / n;
      if (i >= n) out[i] = a;
    }
    return out;
  }
  // i를 제외한 직전 n봉의 최고/최저
  const prevHigh = (b, i, n) => i < n ? null : Math.max(...b.slice(i - n, i).map(x => x[H]));
  const prevLow = (b, i, n) => i < n ? null : Math.min(...b.slice(i - n, i).map(x => x[L]));

  function indicators(b) {
    const c = b.map(x => x[C]), bb = boll(c);
    return {
      c, bb, ma5: sma(c, 5), ma20: bb.mid, ma60: sma(c, 60), ma100: sma(c, 100),
      rsi: rsi(c), k: stochK(b), cci: cci(b), atr: atr(b), vol20: sma(b.map(x => x[V] || 0), 20)
    };
  }

  function resample(b, unit) {
    const out = [];
    let key = null;
    for (const x of b) {
      const d = new Date(x[0] + 'T00:00:00Z');
      let k;
      if (unit === 'M') k = x[0].slice(0, 7);
      else { d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7); k = d.toISOString().slice(0, 10); }
      if (k !== key) { out.push([...x]); key = k; }
      else {
        const y = out[out.length - 1];
        y[0] = x[0]; y[H] = Math.max(y[H], x[H]); y[L] = Math.min(y[L], x[L]); y[C] = x[C]; y[V] += x[V];
      }
    }
    return out;
  }

  // 역추세 기준: 100봉선 위에서는 눌림(DIP), 아래에서는 패닉(PANIC)만 인정
  const DIP = { pb: 12, k: 22, cci: -100, rsi: 36 }, PANIC = { pb: 2, k: 15, cci: -130, rsi: 28 };
  const HOT = { pb: 96, k: 88, cci: 140, rsi: 75 };
  function oversold(ix, i) {
    const up = ix.ma100[i] != null && ix.c[i] > ix.ma100[i], t = up ? DIP : PANIC;
    const v = { pb: ix.bb.pb[i], k: ix.k[i], cci: ix.cci[i], rsi: ix.rsi[i] };
    const hit = {};
    for (const n in t) hit[n] = v[n] != null && v[n] <= t[n];
    return { up, t, v, hit, n: Object.values(hit).filter(Boolean).length };
  }
  function overheat(ix, i) {
    const v = { pb: ix.bb.pb[i], k: ix.k[i], cci: ix.cci[i], rsi: ix.rsi[i] };
    return Object.keys(HOT).filter(n => v[n] != null && v[n] >= HOT[n]).length;
  }
  function box(b, i, n = 40) {
    if (i < n) return null;
    const hi = prevHigh(b, i, n), lo = prevLow(b, i, n);
    return { hi, lo, width: (hi - lo) / lo, pos: (b[i][C] - lo) / (hi - lo) };
  }

  const STRATS = { rev: '역추세(찐공포)', trend: '추세매매(정배열)', brk: '전환돌파', box: '박스권' };

  // i번째 봉이 "마감된 시점"에 알 수 있는 값만 사용합니다(미래 참조 없음).
  function rawSignal(b, ix, i, s) {
    if (i < 60) return null;
    const c = ix.c[i];
    if (s === 'rev') {
      const o = oversold(ix, i), hi = prevHigh(b, i + 1, 20), lo = prevLow(b, i + 1, 20);
      const low = hi > lo ? (c - lo) / (hi - lo) <= 0.15 : false;
      if (o.n === 4 && low) return 'B';
      if (overheat(ix, i) >= 3) return 'S';
    } else if (s === 'trend') {
      const al = j => ix.ma60[j] != null && ix.ma5[j] > ix.ma20[j] && ix.ma20[j] > ix.ma60[j] && ix.c[j] > ix.ma20[j];
      if (al(i) && !al(i - 1)) return 'B';
      if (c < ix.ma60[i] && ix.c[i - 1] >= ix.ma60[i - 1]) return 'S';
    } else if (s === 'brk') {
      const vok = !ix.vol20[i] || !b[i][V] || b[i][V] >= 1.2 * ix.vol20[i];
      if (c > prevHigh(b, i, 20) && vok) return 'B';
      if (c < prevLow(b, i, 10)) return 'S';
    } else {
      const x = box(b, i);
      if (!x || x.width > 0.3) return null;
      if (x.pos <= 0.15 && x.pos >= 0 && ix.rsi[i] < 45) return 'B';
      if (x.pos >= 0.85) return 'S';
    }
    return null;
  }
  function signals(b, ix, s) {
    const out = [];
    let lb = -99, ls = -99;
    for (let i = 60; i < b.length; i++) {
      const r = rawSignal(b, ix, i, s);
      if (r === 'B' && i - lb >= 20) { out.push({ i, t: 'B', p: ix.c[i] }); lb = i; }
      else if (r === 'S' && i - ls >= 10) { out.push({ i, t: 'S', p: ix.c[i] }); ls = i; }
    }
    return out;
  }

  // 신호 다음 봉 시가에 전액 매수 → 매도 신호 다음 봉 시가, 또는 2.5 ATR 손절. 왕복 비용 차감.
  function backtest(b, ix, s, cost = 0.0025) {
    const sig = new Map(signals(b, ix, s).map(x => [x.i, x.t])), trades = [];
    const s0 = Math.min(100, b.length - 1);
    let pos = null, eq = 1, peak = 1, mdd = 0, inBars = 0;
    const close = (i, p, why) => {
      const r = p / pos.p * (1 - cost) - 1;
      eq *= 1 + r; trades.push({ a: pos.i, b: i, r, why }); pos = null;
    };
    for (let i = s0 + 1; i < b.length; i++) {
      const y = sig.get(i - 1), o = b[i][O];
      if (pos && y === 'S') close(i, o, '신호');
      else if (!pos && y === 'B') pos = { i, p: o, stop: o - 2.5 * ix.atr[i - 1] };
      if (pos) {
        inBars++;
        if (b[i][L] <= pos.stop) close(i, Math.min(o, pos.stop), '손절');
      }
      const m = pos ? eq * b[i][C] / pos.p : eq;
      peak = Math.max(peak, m); mdd = Math.min(mdd, m / peak - 1);
    }
    const open = pos ? b[b.length - 1][C] / pos.p - 1 : null;
    let hp = 0, hm = 0;
    for (let i = s0; i < b.length; i++) { hp = Math.max(hp, b[i][C]); hm = Math.min(hm, b[i][C] / hp - 1); }
    const n = trades.length;
    return {
      n, trades, open, win: n ? trades.filter(t => t.r > 0).length / n : null,
      avg: n ? trades.reduce((a, t) => a + t.r, 0) / n : null,
      ret: eq * (1 + (open || 0)) - 1, mdd, hold: b[b.length - 1][C] / b[s0][C] - 1, holdMdd: hm,
      from: b[s0][0], to: b[b.length - 1][0], exposure: inBars / Math.max(1, b.length - 1 - s0)
    };
  }

  // 1차:2차 = 50:30 분할 기준 평균단가로 손익비 계산
  function levels(b, ix, s) {
    const i = b.length - 1, c = ix.c[i], a = ix.atr[i] || c * 0.03;
    const hi20 = prevHigh(b, i + 1, Math.min(20, i + 1)), hi10 = prevHigh(b, i + 1, Math.min(10, i + 1));
    let b1, b2, stop, t1, t2, why;
    if (s === 'rev') {
      b1 = Math.min(c, ix.bb.lo[i] ?? c); b2 = b1 * 0.9; stop = b2 - 0.5 * a; t1 = hi10; t2 = hi20;
      why = ['볼린저 하단', '1차 대비 -10% 패닉 분할', '최근 10봉 고점', '최근 20봉 고점', '2차 매수 - 0.5 ATR'];
    } else if (s === 'trend') {
      b1 = Math.min(c, ix.ma20[i] ?? c); b2 = Math.min(b1 - a, ix.ma60[i] ?? b1); stop = b2 - 0.5 * a; t1 = hi20; t2 = hi20 + 2 * a;
      why = ['20일선 눌림', '60일선 또는 1차 - 1 ATR', '최근 20봉 고점', '고점 + 2 ATR', '2차 매수 - 0.5 ATR'];
    } else if (s === 'brk') {
      b1 = Math.max(c, prevHigh(b, i, Math.min(20, i))); b2 = b1 - a; stop = b1 - 2.5 * a; t1 = b1 + 3 * a; t2 = b1 + 5 * a;
      why = ['20봉 고점 돌파', '돌파 후 되돌림(-1 ATR)', '돌파가 + 3 ATR', '돌파가 + 5 ATR', '돌파가 - 2.5 ATR'];
    } else {
      const x = box(b, i, Math.min(40, i)), w = x.hi - x.lo;
      b1 = Math.min(c, x.lo + 0.15 * w); b2 = Math.min(b1 - 0.3 * a, x.lo); stop = b2 - a; t1 = x.lo + 0.85 * w; t2 = x.hi;
      why = ['박스 하단 15%', '박스 바닥', '박스 상단 85%', '박스 천장', '박스 바닥 - 1 ATR'];
    }
    const avg = (b1 * 5 + b2 * 3) / 8;
    if (t1 <= avg * 1.01) t1 = avg + 1.5 * a;
    if (t2 <= t1) t2 = t1 + a;
    return { b1, b2, stop, t1, t2, avg, why, rr: (t1 - avg) / (avg - stop), rrNow: c > stop ? Math.max(0, t1 - c) / (c - stop) : 0, atrPct: a / c };
  }

  // 탈출 0~4(높을수록 위험), 회복 0~3(높을수록 회복 확인)
  function stages(ix) {
    const i = ix.c.length - 1, c = ix.c[i], lt = m => m[i] != null && c < m[i];
    const esc = [['20일선 아래', lt(ix.ma20)], ['60일선 아래', lt(ix.ma60)], ['100일선 아래', lt(ix.ma100)],
      ['20일선이 60일선 아래', ix.ma60[i] != null && ix.ma20[i] < ix.ma60[i]]];
    const rec = [['20일선 회복', !lt(ix.ma20)], ['20일선 상승 전환', ix.ma20[i - 5] != null && ix.ma20[i] > ix.ma20[i - 5]],
      ['60일선 회복', !lt(ix.ma60)]];
    const n = a => a.filter(x => x[1]).length;
    return { esc, rec, e: n(esc), r: n(rec) };
  }

  function trendScore(ix) {
    const i = ix.c.length - 1, c = ix.c[i], f = (a, z) => a == null || z == null ? 0 : a > z ? 10 : -10;
    return 50 + f(c, ix.ma20[i]) + f(c, ix.ma60[i]) + f(c, ix.ma100[i]) + f(ix.ma20[i], ix.ma60[i]) + f(ix.ma20[i], ix.ma20[i - 5]);
  }
  function macro(m) { // m: {vix, dxy, tnx, ix(시장지수 지표)}
    const step = (x, a) => { if (x == null) return 0; for (const [lim, p] of a) if (x < lim) return p; return a[a.length - 1][1]; };
    return clamp(50 + step(m.vix, [[18, 12], [22, 4], [28, -8], [40, -18], [1e9, -22]]) + step(m.dxy, [[100, 6], [106, 0], [1e9, -10]]) +
      step(m.tnx, [[4, 6], [4.5, 0], [5, -6], [1e9, -12]]) + (m.ix ? (trendScore(m.ix) - 50) * 0.4 : 0));
  }
  const label = s => s >= 62 ? '매수 우위' : s >= 40 ? '대기' : '회피';
  function scorecard(b, ix, mac) {
    const i = b.length - 1, w = b.slice(-20);
    let up = 0, tv = 0, pv = 0, sv = 0;
    w.forEach((x, j) => { const p = j ? w[j - 1][C] : x[O]; tv += x[V]; if (x[C] > p) up += x[V]; });
    b.slice(-60).forEach(x => { const v = x[V] || 1; pv += v * (x[H] + x[L] + x[C]) / 3; sv += v; });
    const vwap = pv / sv, share = tv ? up / tv : 0.5;
    const rows = [
      { n: '추세 추종', w: 0.3, s: trendScore(ix), d: '이동평균 배열과 기울기' },
      { n: '평균 회귀·역발상', w: 0.2, s: clamp(100 - ((ix.rsi[i] ?? 50) + clamp(ix.bb.pb[i] ?? 50) + (ix.k[i] ?? 50)) / 3), d: '과매도일수록 높음' },
      { n: '수급·가격행동', w: 0.2, s: clamp(50 + (share - 0.5) * 100 + (ix.c[i] > vwap ? 10 : -10)), d: '상승일 거래량 비중, 60봉 평균단가' },
      { n: '매크로·리스크', w: 0.3, s: mac, d: 'VIX·달러·금리·시장지수' }];
    rows.forEach(r => { r.s = Math.round(r.s); r.l = label(r.s); });
    const total = Math.round(rows.reduce((a, r) => a + r.s * r.w, 0)), tally = {};
    rows.forEach(r => tally[r.l] = (tally[r.l] || 0) + r.w);
    const [top, agree] = Object.entries(tally).sort((x, y) => y[1] - x[1])[0];
    return { rows, total, top, agree: Math.round(agree * 100), count: rows.filter(r => r.l === top).length, vwap };
  }

  function verdict({ sc, st, sig, last, lv }) {
    const near = sig.filter(x => last - x.i <= 2).pop();
    const down = st.e >= 3 && st.r < 2;
    // 1% 위험 원칙: 손절까지 맞아도 총자산의 1%만 잃는 비중. 추세가 나쁘면 상한을 낮춥니다.
    const cap = down ? 15 : st.e >= 2 ? 25 : 40, weight = Math.max(1, Math.min(cap, Math.floor(1 / ((lv.avg - lv.stop) / lv.avg))));
    let t, tone, sub;
    if (near && near.t === 'S') { t = '분할 익절 검토'; tone = 'warn'; sub = '과열 또는 이탈 신호가 최근 3봉 안에 나왔습니다'; }
    else if (near && near.t === 'B') {
      t = down ? '소액 분할만 검토' : '분할 매수 검토'; tone = 'buy';
      sub = '매수 조건이 최근 3봉 안에 충족됐습니다';
    }
    else if (down) { t = '관망 · 현금 사수'; tone = 'warn'; sub = `탈출 ${st.e}단계, 물타기 금지 구간`; }
    else if (sc.total >= 60 && st.e <= 1) { t = '보유 · 눌림 대기'; tone = 'buy'; sub = '추세는 양호하나 새 매수 신호는 없습니다'; }
    else { t = '대기 · 관망'; tone = 'mid'; sub = '뚜렷한 우위가 없는 자리입니다'; }
    return { t, tone, sub, weight, down };
  }

  // 공포탐욕: 가격만으로 만든 6축, 각 축은 최근 252봉 안에서의 백분위(0 공포 ~ 100 탐욕)
  function fearGreed(b, days = 30) {
    const c = b.map(x => x[C]), m20 = sma(c, 20), m125 = sma(c, 125), m200 = sma(c, 200), r = rsi(c), n = c.length;
    const mom = c.map((x, i) => m125[i] ? x / m125[i] : null), sh = c.map((x, i) => m20[i] ? x / m20[i] : null), lg = c.map((x, i) => m200[i] ? x / m200[i] : null);
    const dv = c.map((_, i) => {
      if (i < 20) return null;
      let s = 0;
      for (let j = i - 19; j <= i; j++) s += Math.min(0, c[j] / c[j - 1] - 1) ** 2;
      return -Math.sqrt(s / 20);
    });
    const rank = (a, i) => {
      const w = a.slice(Math.max(0, i - 251), i + 1).filter(x => x != null);
      return a[i] == null || w.length < 60 ? null : (w.filter(x => x < a[i]).length) / (w.length - 1) * 100;
    };
    const at = i => {
      if (i < 260) return null;
      const w = b.slice(i - 251, i + 1), hi = Math.max(...w.map(x => x[H])), lo = Math.min(...w.map(x => x[L]));
      const ax = { '지수 모멘텀': rank(mom, i), '하락 변동성': rank(dv, i), 'RSI': r[i], '52주 위치': (c[i] - lo) / (hi - lo) * 100, '단기 추세': rank(sh, i), '장기 추세': rank(lg, i) };
      const v = Object.values(ax);
      return v.some(x => x == null) ? null : { s: Math.round(v.reduce((p, q) => p + q, 0) / 6), ax };
    };
    const hist = [];
    for (let i = Math.max(0, n - days); i < n; i++) hist.push({ d: b[i][0], s: at(i)?.s ?? null });
    const g = k => at(n - 1 - k)?.s ?? null;
    const now = at(n - 1);
    return now && { ...now, hist, prev: g(1), week: g(5), month: g(21), year: g(252) };
  }
  const fgName = s => s == null ? '-' : s < 25 ? '극단공포' : s < 45 ? '공포' : s <= 55 ? '중립' : s <= 75 ? '탐욕' : '극단탐욕';

  // 추세선: 구간 최고점에서 이후 고점들을 모두 덮는 하락선, 최고점이 끝에 가까우면 저점 받치는 상승선
  function trendline(b, a, z) {
    let hi = a, lo = a;
    for (let i = a; i <= z; i++) { if (b[i][H] > b[hi][H]) hi = i; if (b[i][L] < b[lo][L]) lo = i; }
    const fit = (p, f, better) => {
      let best = null;
      for (let j = p + 8; j <= z - 3; j++) { const m = (b[j][f] - b[p][f]) / (j - p); if (best == null || better(m, best)) best = m; }
      return best == null ? null : { i: p, p: b[p][f], m: best };
    };
    return z - hi >= 25 ? fit(hi, H, (m, q) => m > q) : z - lo >= 25 ? fit(lo, L, (m, q) => m < q) : null;
  }

  // 적립식: 매월 말 정해진 비중으로 매수(리밸런싱 없음), 과거의 모든 시작월을 하나씩 대입
  const MIX = { t: ['TQQQ 100%', { TQQQ: 1 }], m: ['TQQQ 30 · QLD 70', { TQQQ: 0.3, QLD: 0.7 }], q: ['QLD 100%', { QLD: 1 }], s: ['SSO 100%', { SSO: 1 }] };
  function dca(d, w, monthly, goal, from = '1999-01', watchYears = 10) {
    const n = d.m.length, ks = Object.keys(w), P = {}, runs = [];
    ks.forEach(k => P[k] = d[k].map((x, i) => x * d.fx[i]));
    for (let s = Math.max(0, d.m.findIndex(x => x >= from)); s < n - watchYears * 12; s++) {
      const u = {}; let low = Infinity, hit = null, v = 0;
      ks.forEach(k => u[k] = 0);
      for (let i = s; i < n; i++) {
        v = ks.reduce((a, k) => a + u[k] * P[k][i], 0);
        if (i - s >= 6) low = Math.min(low, v / (monthly * (i - s)));
        ks.forEach(k => u[k] += monthly * w[k] / P[k][i]);
        if (v + monthly >= goal) { hit = i - s + 1; break; }
      }
      runs.push({ start: d.m[s], hit, low });
    }
    const h = runs.map(r => r.hit ?? Infinity).sort((a, b) => a - b), at = p => h[Math.floor(p * (h.length - 1))];
    const worst = runs.reduce((a, r) => r.low < a.low ? r : a), mid = at(0.5), principal = monthly * mid;
    // 도달 후 전액 매도 시 양도세: (차익 - 250만원) x 22%
    const tax = isFinite(mid) ? Math.max(0, goal - principal - 2.5e6) * 0.22 : null;
    return { n: runs.length, mid, slow: at(0.9), worst, missed: h.filter(x => !isFinite(x)).length, principal, tax };
  }

  const api = { MIX, dca, sma, boll, rsi, stochK, cci, atr, indicators, resample, oversold, overheat, signals, backtest, levels, stages, trendScore, macro, scorecard, verdict, fearGreed, fgName, trendline, STRATS, HOT };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Engine = api;
})(typeof window !== 'undefined' ? window : globalThis);
