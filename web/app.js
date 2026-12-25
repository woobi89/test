{
const E = window.Engine, $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem('stk.' + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('stk.' + k, JSON.stringify(v)); } catch {} } };
const TF = { d: '일봉', w: '주봉', m: '월봉', h: '60분봉' }, SPANS = { 60: '60', 120: '120', 250: '250', 500: '500', 9999: '전체' };
const SHOW = { ma: '이동평균', bb: '볼린저', sig: '신호', lv: '기준선', tr: '추세선', log: '로그' };
const db = {};                 // 기호 → 시세 레코드
let live = false, cfg, timer, busy = false, view = null, err = '';
const st = { sym: 'TQQQ', tf: 'd', strat: 'rev', span: 120, off: 0, fg: '^IXIC', auto: 15, show: { ma: 1, bb: 1, sig: 1, lv: 1, tr: 1, log: 1 }, ...store.get('ui', {}), off: 0 };
let watch = store.get('watch', null);
const save = () => { const { off, ...x } = st; store.set('ui', x); };

const kr = r => /\.K[SQ]$|^\^K[SQ]/.test(r.s);
function money(x, r) {
  if (x == null || !isFinite(x)) return '-';
  if (r.cur === 'KRW') return Math.round(x).toLocaleString('ko-KR') + (r.type === 'INDEX' ? '' : '원');
  const d = Math.abs(x) >= 10000 ? 0 : Math.abs(x) < 1 ? 4 : 2;
  return (r.cur === 'USD' && r.type !== 'INDEX' ? '$' : '') + x.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
}
const n2 = (x, d = 2) => x == null ? '-' : x.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const pct = (x, d = 1) => x == null || !isFinite(x) ? '-' : (x > 0 ? '+' : '') + (x * 100).toFixed(d) + '%';
const cls = x => x > 0 ? 'up' : x < 0 ? 'dn' : '';
const vol = v => v >= 1e8 ? (v / 1e8).toFixed(1) + '억' : v >= 1e4 ? (v / 1e4).toFixed(1) + '만' : String(Math.round(v));
const last = r => r.d[r.d.length - 1], prev = r => r.d[r.d.length - 2], chg = r => last(r)[4] / prev(r)[4] - 1;
const when = t => t ? new Date(t * 1000).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) : '-';
const press = (o, on, f) => Object.entries(o).map(([k, v]) => `<button data-${f}="${k}" aria-pressed="${!!on(k)}">${v}</button>`).join('');

/* ---------- 데이터 ---------- */
async function json(u) { const r = await fetch(u); if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.status); return r.json(); }
async function pull(s, h) { db[s] = await json(`api/chart?s=${encodeURIComponent(s)}&h=${h ? 1 : 0}`); }
async function boot() {
  try { live = (await json('api/ping')).live === true; } catch { live = false; }
  try {
    cfg = await json('config.json');
    if (!watch) watch = [...cfg.watch];
    if (!live) { for (const r of await json('data.json')) db[r.s] = r; watch = watch.filter(s => db[s]); if (!watch.length) watch = cfg.watch.filter(s => db[s]); }
    else {
      const res = await Promise.allSettled([...new Set([...cfg.core, st.sym])].map(s => pull(s, s === st.sym)));
      const bad = res.find(x => x.status === 'rejected'); if (bad) err = bad.reason.message;
    }
    if (!db[st.sym]) st.sym = watch.find(s => db[s]) || Object.keys(db)[0];
    if (!st.sym) throw new Error(err || '받은 시세가 없습니다');
  } catch (e) { $('load').textContent = '시세를 불러오지 못했습니다. ' + e.message; return; }
  $('load').hidden = true; $('body').hidden = false;
  if (!live) { $('find').hidden = true; $('reload').hidden = true; $('auto').hidden = true; }
  render(); schedule();
}
async function refresh(all) {
  if (!live || busy) return;
  busy = true; $('reload').disabled = true;
  const res = await Promise.allSettled((all ? [...new Set([...cfg.core, st.sym])] : [st.sym]).map(s => pull(s, s === st.sym)));
  err = res.find(x => x.status === 'rejected')?.reason.message || '';
  busy = false; $('reload').disabled = false; render();
}
let tick = 0;
function schedule() { clearInterval(timer); if (live && +st.auto) timer = setInterval(() => { if (!document.hidden) refresh(++tick % 4 === 0); }, st.auto * 1000); }

/* ---------- 계산 ---------- */
function frame(r) { return st.tf === 'd' ? r.d : st.tf === 'w' ? E.resample(r.d, 'W') : st.tf === 'm' ? E.resample(r.d, 'M') : r.h || []; }
function compute() {
  const r = db[st.sym], b = frame(r), ix = E.indicators(b);
  const m = db[kr(r) ? '^KS11' : '^NDX'], mix = m && E.indicators(m.d), val = s => db[s] ? last(db[s])[4] : null;
  const mac = E.macro({ vix: val('^VIX'), dxy: val('DX-Y.NYB'), tnx: val('^TNX'), ix: mix });
  const sig = E.signals(b, ix, st.strat), lv = E.levels(b, ix, st.strat), sg = E.stages(ix), sc = E.scorecard(b, ix, mac);
  return { r, b, ix, sig, lv, sg, sc, mac, os: E.oversold(ix, b.length - 1), v: E.verdict({ sc, st: sg, sig, last: b.length - 1, lv }) };
}

/* ---------- 화면 ---------- */
function render() {
  const r = db[st.sym];
  if (st.tf === 'h' && !(r.h || []).length) st.tf = 'd';
  view = compute(); drawTop(); drawChart(); drawPlan(); drawSize(); drawCard(); drawTest(); drawMarket(); drawFear(); drawRecent();
}
function drawTop() {
  const { r, v, sc, sg, lv, ix, b } = view, c = last(r)[4], p = prev(r)[4], q = last(r);
  const far = x => pct(x / c - 1), m100 = ix.ma100[b.length - 1];
  $('verdict').className = v.tone;
  $('verdict').innerHTML = `<div class="head"><div><small>${esc(r.name)} · ${TF[st.tf]} · ${E.STRATS[st.strat]}</small><h1>${v.t}</h1><p class="s">${v.sub}</p></div><div class="score"><b>${sc.total}</b><small>/100</small><br><small>${sc.total >= 60 ? '매수 쪽 우세' : sc.total <= 40 ? '매도 쪽 우세' : '매수·매도 팽팽'}</small></div></div>
  <div class="row"><span class="pill ${sg.e >= 2 ? 'warn' : ''}">탈출 ${sg.e}/4</span><span class="pill ${sg.r >= 2 ? 'on' : ''}">회복 ${sg.r}/3</span></div>
  <div class="g4">${[['1차 진입가', money(lv.b1, r), far(lv.b1)], ['손절가', money(lv.stop, r), far(lv.stop)], ['1차 목표가', money(lv.t1, r), `손익비 1:${lv.rr.toFixed(1)}`], ['권장 비중', `≤${v.weight}%`, `ATR ${(lv.atrPct * 100).toFixed(1)}% · 위험 1%`]].map(x => `<div class="t"><small>${x[0]}</small><b>${x[1]}</b><small>${x[2]}</small></div>`).join('')}</div>
  <p class="note">${m100 == null ? '봉 수가 적어 100봉선을 계산할 수 없습니다.' : c > m100 ? `100봉선(${money(m100, r)}) 위입니다. 눌림 조건 4개가 겹치면 매수 신호로 봅니다. 현재 ${view.os.n}/4.` : `100봉선(${money(m100, r)}) 아래입니다. 얕은 눌림은 무시하고 패닉 조건 4개가 겹칠 때만 봅니다. 현재 ${view.os.n}/4.`}</p>`;
  $('quote').innerHTML = `<div class="head"><div><h2 style="margin:0">${esc(r.name)}</h2><small>${esc(r.s)} · ${esc(r.ex)}</small></div><small>${when(r.t)} 시세</small></div>
  <div class="price ${cls(c - p)}">${money(c, r)} <span>${c > p ? '▲' : c < p ? '▼' : ''} ${n2(Math.abs(c - p), r.cur === 'KRW' && r.type !== 'INDEX' ? 0 : 2)} (${pct(chg(r), 2)})</span></div>
  <div class="ohlc">${[['시가', q[1]], ['고가', q[2]], ['저가', q[3]]].map(x => `<div><small>${x[0]}</small><br>${money(x[1], r)}</div>`).join('')}<div><small>거래량</small><br>${vol(q[5])}</div></div>`;
  $('chips').innerHTML = watch.map(s => `<span class="chip${s === st.sym ? ' on' : ''}"><button data-sym="${esc(s)}" aria-pressed="${s === st.sym}">${esc(db[s]?.name || names[s] || s)}</button><button data-del="${esc(s)}" aria-label="${esc(names[s] || s)} 삭제">×</button></span>`).join('');
  $('stamp').textContent = err ? err : live ? `${new Date().toLocaleTimeString('ko-KR', { hour12: false })} 갱신` : `저장된 시세 · ${when(Math.max(...Object.values(db).map(x => x.t || 0)))} 기준`;
  $('auto').innerHTML = press({ 0: '끔', 15: '15초', 30: '30초' }, k => +k === +st.auto, 'auto');
  $('tf').innerHTML = press(TF, k => k === st.tf, 'tf');
  $('tf').querySelector('[data-tf=h]').disabled = !(r.h || []).length;
  $('strat').innerHTML = press(E.STRATS, k => k === st.strat, 'strat');
  $('span').innerHTML = press(SPANS, k => +k === +st.span, 'span');
  $('show').innerHTML = press(SHOW, k => st.show[k], 'show');
}

let geo = null;
function drawChart() {
  const { r, b, ix, sig, lv } = view, svg = $('chart').firstElementChild, W = svg.clientWidth, Ht = svg.clientHeight;
  if (!W) return;
  const n = Math.min(b.length, +st.span), z = b.length - 1 - Math.min(st.off, b.length - n), a = z - n + 1;
  const R = 92, T = 12, PH = Ht - 135, X0 = 4, pw = (W - R - X0) / n, x = i => X0 + (i - a + 0.5) * pw;
  let lo = Infinity, hi = -Infinity;
  for (let i = a; i <= z; i++) { lo = Math.min(lo, b[i][3]); hi = Math.max(hi, b[i][2]); if (st.show.bb && ix.bb.up[i] != null) { lo = Math.min(lo, ix.bb.lo[i]); hi = Math.max(hi, ix.bb.up[i]); } }
  if (st.show.lv && st.off === 0) { lo = Math.min(lo, lv.stop, lv.b1); hi = Math.max(hi, lv.t1, lv.t2); }
  lo = Math.max(lo, hi * 1e-4);
  const f = st.show.log ? Math.log : v => v, g = st.show.log ? Math.exp : v => v, fl = f(lo), fh = f(hi), y = v => T + 6 + (fh - f(v)) / ((fh - fl) || 1) * (PH - 12);
  const path = (m, c, extra = '') => { let d = '', pen = 0; for (let i = a; i <= z; i++) { if (m[i] == null) { pen = 0; continue; } d += (pen ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(m[i]).toFixed(1); pen = 1; } return `<path d="${d}" fill="none" stroke="${c}" stroke-width="2" ${extra}/>`; };
  let s = '';
  for (let k = 0; k <= 4; k++) { const v = g(fl + (fh - fl) * k / 4), yy = y(v); s += `<line x1="0" x2="${W - R}" y1="${yy}" y2="${yy}" stroke="#1c2633"/>`; if (!st.show.lv || st.off) s += `<text x="${W - R + 6}" y="${yy + 4}">${money(v, r)}</text>`; }
  s += `<clipPath id="cp"><rect x="0" y="${T}" width="${W - R}" height="${PH}"/></clipPath><g clip-path="url(#cp)">`;
  if (st.show.bb) { const p = []; for (let i = a; i <= z; i++) if (ix.bb.up[i] != null) p.push(i); if (p.length) s += `<path d="M${p.map(i => x(i).toFixed(1) + ' ' + y(ix.bb.up[i]).toFixed(1)).join('L')}L${p.reverse().map(i => x(i).toFixed(1) + ' ' + y(Math.max(ix.bb.lo[i], lo * .5)).toFixed(1)).join('L')}Z" fill="#8fa3bd14" stroke="#5b6b80"/>`; }
  const cw = Math.max(1, pw * 0.65); let wu = '', wd = '', bu = '', bd = '';
  for (let i = a; i <= z; i++) {
    const q = b[i], u = q[4] >= q[1], X = x(i), y1 = y(Math.max(q[1], q[4])), h = Math.max(1, y(Math.min(q[1], q[4])) - y1);
    const w = `M${X.toFixed(1)} ${y(q[2]).toFixed(1)}V${y(q[3]).toFixed(1)}`, k = `M${(X - cw / 2).toFixed(1)} ${y1.toFixed(1)}h${cw.toFixed(1)}v${h.toFixed(1)}h${(-cw).toFixed(1)}z`;
    if (u) { wu += w; bu += k; } else { wd += w; bd += k; }
  }
  s += `<path d="${wu}" stroke="var(--up)"/><path d="${bu}" fill="var(--up)"/><path d="${wd}" stroke="var(--dn)"/><path d="${bd}" fill="var(--dn)"/>`;
  if (st.show.ma) s += path(ix.ma100, '#dfe6ee', 'stroke-dasharray="2 4"') + path(ix.ma60, 'var(--m60)', 'stroke-dasharray="9 3"') + path(ix.ma20, 'var(--m20)') + path(ix.ma5, 'var(--m5)');
  if (st.show.tr) { const t = E.trendline(b, a, z); if (t) { const e = t.p + t.m * (z - t.i); if (e > 0) { let d = ''; for (let i = t.i; i <= z; i += Math.max(1, (z - t.i) / 20)) d += (d ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(t.p + t.m * (i - t.i)).toFixed(1); s += `<path d="${d}" fill="none" stroke="var(--gold)" stroke-width="1.5" stroke-dasharray="7 5"/>`; } } }
  s += '</g>';
  if (st.show.sig) for (const q of sig) if (q.i >= a && q.i <= z) {
    const B = q.t === 'B', X = x(q.i), Y = B ? Math.min(T + PH - 2, y(b[q.i][3]) + 5) : Math.max(T + 2, y(b[q.i][2]) - 5), d = B ? 1 : -1;
    s += `<path d="M${X} ${Y}l5 ${9 * d}h-10z" fill="${B ? 'var(--ok)' : 'var(--gold)'}" stroke="var(--card)"/>`;
    if (n <= 250) s += `<text x="${Math.max(12, Math.min(W - R - 12, X))}" y="${Y + (B ? 21 : -13)}" text-anchor="middle" style="fill:var(--ink)">${B ? '매수' : '매도'}</text>`;
  }
  if (st.show.lv && !st.off) {
    const L = [['2차 목표', lv.t2, '#ff9d5c'], ['1차 목표', lv.t1, 'var(--gold)'], ['현재', ix.c[b.length - 1], '#dfe6ee'], ['1차 매수', lv.b1, 'var(--ok)'], ['2차 매수', lv.b2, 'var(--ok)'], ['손절', lv.stop, 'var(--up)']].map(q => ({ n: q[0], v: q[1], c: q[2], y: y(q[1]) })).sort((p, q) => p.y - q.y);
    let m = -99; for (const q of L) { q.ty = Math.max(q.y, m + 27); m = q.ty; }
    m = T + PH + 12; for (const q of [...L].reverse()) { q.ty = Math.min(q.ty, m); m = q.ty - 27; }
    for (const q of L) s += `<line x1="0" x2="${W - R}" y1="${q.y}" y2="${q.y}" stroke="${q.c}" stroke-dasharray="4 4" opacity=".75"/><path d="M${W - R} ${q.y}L${W - R + 7} ${q.ty}" stroke="${q.c}"/><circle cx="${W - R + 8}" cy="${q.ty}" r="3" fill="${q.c}"/><text x="${W - R + 15}" y="${q.ty - 2}">${q.n}</text><text x="${W - R + 15}" y="${q.ty + 11}" style="fill:var(--ink)">${money(q.v, r)}</text>`;
  }
  const RT = T + PH + 28, RH = 62, ry = v => RT + (100 - v) / 100 * RH;
  s += `<text x="4" y="${RT - 6}">RSI 14</text>`;
  for (const v of [70, 30]) s += `<line x1="0" x2="${W - R}" y1="${ry(v)}" y2="${ry(v)}" stroke="${v === 70 ? 'var(--up)' : 'var(--dn)'}" stroke-dasharray="3 4" opacity=".7"/><text x="${W - R + 6}" y="${ry(v) + 4}">${v}</text>`;
  let d = ''; for (let i = a; i <= z; i++) if (ix.rsi[i] != null) d += (d ? 'L' : 'M') + x(i).toFixed(1) + ' ' + ry(ix.rsi[i]).toFixed(1);
  s += `<path d="${d}" fill="none" stroke="var(--m5)" stroke-width="2"/>`;
  [a, Math.round((a + z) / 2), z].forEach((i, k) => s += `<text x="${k === 0 ? 2 : k === 1 ? (W - R) / 2 : W - R}" y="${Ht - 6}" text-anchor="${['start', 'middle', 'end'][k]}">${b[i][0].slice(n > 300 || st.tf === 'm' ? 2 : 5, st.tf === 'h' ? 16 : 10)}</text>`);
  svg.innerHTML = s + `<line id="cross" y1="${T}" y2="${RT + RH}" stroke="#9aa7b8" stroke-dasharray="2 3" visibility="hidden"/>`;
  geo = { a, z, pw, X0, x, W };
  $('range').textContent = `${b[a][0]} ~ ${b[z][0]} · ${n}봉 (전체 ${b.length}봉)`;
  $('pan').innerHTML = `<button data-pan="1" ${a <= 0 ? 'disabled' : ''}>◀ 과거</button><button data-pan="-1" ${st.off <= 0 ? 'disabled' : ''}>최근 ▶</button>`;
  $('legend').innerHTML = [['MA5', ix.ma5, 'var(--m5)', 'solid'], ['MA20', ix.ma20, 'var(--m20)', 'solid'], ['MA60', ix.ma60, 'var(--m60)', 'dashed'], ['MA100', ix.ma100, '#dfe6ee', 'dotted']].map(q => `<span><i style="border-color:${q[2]};border-top-style:${q[3]}"></i>${q[0]} ${money(q[1][z], r)}</span>`).join('') + '<span><i style="border-color:var(--up)"></i>상승</span><span><i style="border-color:var(--dn)"></i>하락</span>';
}
function hover(e) {
  if (!geo) return;
  const box = $('chart').getBoundingClientRect(), i = Math.round((e.clientX - box.left - geo.X0) / geo.pw - 0.5) + geo.a, t = $('tip'), c = document.getElementById('cross');
  if (i < geo.a || i > geo.z) return leave();
  const { b, ix, r } = view, q = b[i], X = geo.x(i);
  c.setAttribute('x1', X); c.setAttribute('x2', X); c.setAttribute('visibility', 'visible');
  t.innerHTML = `<b>${q[0]}</b> <span class="${i ? cls(q[4] - b[i - 1][4]) : ''}">${i ? pct(q[4] / b[i - 1][4] - 1, 2) : ''}</span><br>시 ${money(q[1], r)} · 고 ${money(q[2], r)}<br>저 ${money(q[3], r)} · 종 ${money(q[4], r)}<br>RSI ${n2(ix.rsi[i], 0)} · %B ${n2(ix.bb.pb[i], 0)} · CCI ${n2(ix.cci[i], 0)}`;
  t.hidden = false; t.style.left = (X > geo.W / 2 ? Math.max(0, X - t.offsetWidth - 12) : X + 12) + 'px';
}
function leave() { $('tip').hidden = true; document.getElementById('cross')?.setAttribute('visibility', 'hidden'); }

function drawPlan() {
  const { r, lv, os, ix, b, sg } = view, c = ix.c[b.length - 1], A = x => pct(x / lv.avg - 1), F = x => pct(x / c - 1), w = lv.why;
  const nm = { pb: '볼린저 %B', k: '스토캐스틱 %K', cci: 'CCI', rsi: 'RSI' };
  const T = [['1차 매수', lv.b1, `현재가 ${F(lv.b1)}`, w[0], 'ok'], ['2차 매수', lv.b2, `현재가 ${F(lv.b2)}`, w[1], 'ok'], ['1차 목표', lv.t1, `평균단가 ${A(lv.t1)}`, w[2], 'gold'], ['2차 목표', lv.t2, `평균단가 ${A(lv.t2)}`, w[3], 'gold']];
  const rule = { rev: '4개가 동시에 충족되고 종가가 20봉 범위 하위 15%일 때 매수, 과열 4개 중 3개 이상이면 매도',
    trend: 'MA5 > MA20 > MA60 정배열이 새로 만들어지면 매수, 60봉선을 종가로 깨면 매도',
    brk: '종가가 직전 20봉 고점을 거래량 1.2배 이상으로 넘으면 매수, 직전 10봉 저점을 깨면 매도',
    box: '40봉 박스 폭이 30% 이하일 때 하단 15%에서 매수, 상단 15%에서 매도' }[st.strat];
  $('plan').innerHTML = `<div class="head"><h2>어디서 사고 어디서 파나</h2><small>손익비 1:${lv.rr.toFixed(1)}<br>지금 사면 1:${lv.rrNow.toFixed(1)}</small></div>
  <div class="g4">${T.map(x => `<div class="t"><small>${x[0]}</small><b class="${x[4]}">${money(x[1], r)}</b><small>${x[2]}<br>${x[3]}</small></div>`).join('')}</div>
  <div class="t" style="margin-top:10px"><small>손절</small><b class="up">${money(lv.stop, r)}</b><small>현재가 ${F(lv.stop)} · ${w[4]} · 종가로 깨지면 계획 무효</small></div>
  <h3 style="margin:18px 0 8px">${E.STRATS[st.strat]} 규칙</h3><p>${rule}</p>
  ${st.strat === 'rev' ? `<div class="g4" style="margin-top:12px">${Object.keys(nm).map(k => `<div class="t"><small>${nm[k]} ≤ ${os.t[k]}</small><b>${n2(os.v[k], 0)}</b><small class="${os.hit[k] ? 'ok' : ''}">${os.hit[k] ? '충족' : '미충족'}</small></div>`).join('')}</div>` : ''}
  <div class="g2" style="margin-top:16px">${[['탈출', sg.esc, 'warn'], ['회복', sg.rec, 'on']].map(q => `<div><small>${q[0]} 단계 근거</small><div class="row" style="margin-top:6px">${q[1].map(x => `<span class="pill ${x[1] ? q[2] : ''}">${x[0]} ${x[1] ? '○' : '–'}</span>`).join('')}</div></div>`).join('')}</div>`;
}
function drawSize() {
  const { r, lv, v } = view, K = r.cur === 'KRW', key = K ? 'cashK' : 'cashU', q = x => parseFloat(String(x).replace(/,/g, ''));
  $('cur').textContent = K ? '원' : r.cur || '-';
  if (document.activeElement !== $('cash')) $('cash').value = (store.get(key, K ? 10000000 : 10000)).toLocaleString('en-US');
  if (document.activeElement !== $('risk')) $('risk').value = store.get('risk', 1);
  const cash = q($('cash').value), risk = q($('risk').value);
  if (!(cash > 0) || !(risk > 0)) { $('sizeout').innerHTML = '<p class="s" style="margin-top:12px">금액과 손실 한도를 숫자로 입력하세요.</p>'; return; }
  const per = lv.avg - lv.stop, byRisk = cash * risk / 100 / per, byCap = cash * v.weight / 100 / lv.avg, coin = r.type === 'CRYPTOCURRENCY', raw = Math.min(byRisk, byCap), sh = coin ? raw : Math.floor(raw);
  const f = x => coin ? x.toFixed(4) : String(Math.floor(x)), b1 = coin ? sh * .625 : Math.round(sh * .625);
  $('sizeout').innerHTML = `<div class="g2" style="margin-top:12px"><div class="t"><small>최대 수량</small><b>${f(sh)}${coin ? '개' : '주'}</b><small>1차 ${f(b1)} · 2차 ${f(sh - b1)}</small></div><div class="t"><small>손절 시 손실</small><b class="up">${money(sh * per, r)}</b><small>투입 ${money(sh * lv.avg, r)} (${(sh * lv.avg / cash * 100).toFixed(1)}%)</small></div></div><p class="s" style="margin-top:10px">평균단가 ${money(lv.avg, r)} 기준이며 권장 비중 ${v.weight}%를 넘지 않게 계산합니다.${sh ? '' : ' 이 금액으로는 1주도 사지 않는 편이 규칙에 맞습니다.'}</p>`;
}
function drawCard() {
  const { sc, r } = view;
  $('card').innerHTML = `<div class="head"><h2>네 가지 관점의 합의</h2><small>일치도 ${sc.agree}%</small></div><p style="margin-bottom:12px"><b>${sc.top}</b> 의견이 4개 중 ${sc.count}개입니다. 60봉 평균단가는 ${money(sc.vwap, r)}입니다.</p>
  <div class="bars">${sc.rows.map(x => `<div class="r"><div>${x.n}<br><small>${x.d}</small></div><div class="meter"><i style="width:${x.s}%;background:${x.s >= 62 ? 'var(--ok)' : x.s >= 40 ? 'var(--gold)' : 'var(--dn)'}"></i></div><span>${x.s}</span><span class="pill">${x.l}</span></div>`).join('')}</div>`;
}
function drawTest() {
  const { b, ix, r } = view, cost = r.type === 'CRYPTOCURRENCY' ? 0.002 : 0.0025, res = Object.keys(E.STRATS).map(k => [k, E.backtest(b, ix, k, cost)]), cur = res.find(x => x[0] === st.strat)[1], h = cur.hold;
  const beat = res.filter(x => x[1].ret > h).length;
  $('test').innerHTML = `<h2>이 신호대로 샀다면</h2><p style="margin-bottom:10px">${esc(r.name)} ${TF[st.tf]}, ${cur.from.slice(0, 10)}부터. 그냥 들고 있었을 때 <b class="${cls(h)}">${pct(h, 0)}</b>였고, 4개 전략 중 ${beat ? `<b>${beat}개</b>가 이를 넘었습니다` : '<b>이를 넘은 전략은 없습니다</b>'}.</p>
  <div class="scroll"><table><thead><tr><th>전략</th><th>거래</th><th>승률</th><th>평균</th><th>누적</th><th>최대낙폭</th></tr></thead><tbody>${res.map(([k, x]) => `<tr class="${k === st.strat ? 'cur' : ''}"><td>${E.STRATS[k].replace(/\(.*/, '')}</td><td>${x.n}${x.open != null ? '+1' : ''}</td><td>${x.win == null ? '-' : Math.round(x.win * 100) + '%'}</td><td>${pct(x.avg)}</td><td class="${cls(x.ret)}">${pct(x.ret, 0)}</td><td>${pct(x.mdd, 0)}</td></tr>`).join('')}<tr><td>단순 보유</td><td>-</td><td>-</td><td>-</td><td class="${cls(h)}">${pct(h, 0)}</td><td>${pct(cur.holdMdd, 0)}</td></tr></tbody></table></div>
  <p class="s" style="margin-top:10px">신호 다음 봉 시가에 전액 매수·매도, 2.5 ATR 손절, 왕복 비용 ${(cost * 100).toFixed(2)}% 차감, 배당 제외. +1은 아직 보유 중인 거래입니다.${cur.n < 20 ? ` 선택한 전략의 거래가 ${cur.n}번뿐이라 승률을 믿기에는 표본이 적습니다.` : ''}</p>`;
}
function drawMarket() {
  const val = s => db[s] ? last(db[s])[4] : null, G = [];
  const add = (s, t, lo, hi, marks, txt, big) => { const v = val(s); if (v == null) return; G.push(`<div class="t"><div class="head"><small>${t}</small><small class="${cls(chg(db[s]))}">${pct(chg(db[s]), 2)}</small></div><b>${big || n2(v)}</b><div class="meter" style="margin:9px 0"><i style="width:${Math.max(0, Math.min(100, (v - lo) / (hi - lo) * 100))}%"></i>${marks.map(m => `<u style="left:${(m - lo) / (hi - lo) * 100}%"></u>`).join('')}</div><small>${txt}</small></div>`); };
  const v = val('^VIX'), d = val('DX-Y.NYB'), t = val('^TNX'), k = db['BTC-USD'];
  add('^VIX', 'VIX', 0, 45, [18, 28, 40], v < 18 ? '18 미만, 변동성 낮음' : v < 28 ? '18~28, 경계 구간' : v < 40 ? '28 이상, 공포' : '40 이상, 패닉');
  add('DX-Y.NYB', '달러인덱스', 90, 112, [100, 106], d >= 106 ? '106 이상, 위험자산 압박' : d >= 100 ? '100~106, 중립' : '100 미만, 달러 약세');
  add('^TNX', '미 국채 10년', 2, 6, [4.5, 5], t >= 5 ? '5% 이상, 성장주 부담' : t >= 4.5 ? '4.5% 이상, 긴축 압박' : '4.5% 미만, 부담 완화', t != null && n2(t) + '%');
  if (k) {
    const wk = E.resample(k.d, 'W').map(x => x[4]), m = E.sma(wk, 200).pop(), hi = Math.max(...k.d.map(x => x[2]));
    add('BTC-USD', '비트코인', 0, hi, m ? [m] : [], (m ? `200주선 $${n2(m, 0)} ${val('BTC-USD') > m ? '위' : '아래'}` : '') + (db['KRW=X'] ? ` · 환율 ${n2(val('KRW=X'), 0)}원` : ''), '$' + n2(val('BTC-USD'), 0));
  }
  const reg = [['^KS11', '코스피'], ['^NDX', '나스닥 100']].filter(x => db[x[0]]).map(([s, n]) => {
    const r = db[s], ix = E.indicators(r.d), g = E.stages(ix), hi = Math.max(...r.d.slice(-252).map(x => x[2])), m = Math.round(E.macro({ vix: v, dxy: d, tnx: t, ix }));
    return `<div class="t reg"><div class="head"><h3>${n}</h3><span class="pill">${g.e >= 3 ? '방어' : g.e >= 1 ? '혼조' : '상승 추세'} · 환경 ${m}</span></div><div class="steps">${[0, 1, 2, 3].map(i => `<i class="${i < g.e ? 'x' : ''}"></i>`).join('')}</div><small>탈출 ${g.e}/4</small><div class="steps">${[0, 1, 2].map(i => `<i class="${i < g.r ? 'y' : ''}"></i>`).join('')}</div><small>회복 ${g.r}/3 · 52주 고점 대비 ${pct(val(s) / hi - 1)}</small></div>`;
  }).join('');
  $('market').innerHTML = `<h2>시장 환경</h2><div class="g4">${['^KS11', '^KQ11', '^IXIC', '^GSPC'].filter(s => db[s]).map(s => `<div class="t"><small>${esc(db[s].name)}</small><b class="${cls(chg(db[s]))}">${n2(val(s))}</b><small class="${cls(chg(db[s]))}">${pct(chg(db[s]), 2)}</small></div>`).join('')}</div><div class="g4" style="margin-top:10px">${G.join('')}</div><div class="g2" style="margin-top:10px">${reg}</div>`;
}
const fgc = s => s < 25 ? '#3b6fe0' : s < 45 ? '#6d9cf0' : s <= 55 ? '#8b98a9' : s <= 75 ? '#d99a35' : '#ff5a63';
function drawFear() {
  const M = { '^KS11': '코스피', '^KQ11': '코스닥', '^IXIC': '나스닥', '^DJI': '다우존스', 'BTC-USD': '비트코인' }, r = db[st.fg] || db['^IXIC'], f = r && E.fearGreed(r.d);
  const head = `<h2>공포탐욕 지수</h2><div class="row" style="margin-bottom:14px">${press(Object.fromEntries(Object.entries(M).filter(x => db[x[0]])), k => k === r?.s, 'fg')}</div>`;
  if (!f) { $('fear').innerHTML = head + '<p class="s">계산에 필요한 1년치 일봉이 없습니다.</p>'; return; }
  const h = f.hist.filter(x => x.s != null);
  $('fear').innerHTML = head + `<div class="head"><div><span class="fgnum">${f.s}</span><small>/100</small></div><div style="text-align:right"><h3>${E.fgName(f.s)}</h3><small>${last(r)[0]} 일봉</small></div></div>
  <div class="meter" style="margin:14px 0"><i style="width:${f.s}%;background:${fgc(f.s)}"></i>${[25, 45, 55, 75].map(m => `<u style="left:${m}%"></u>`).join('')}</div>
  <div class="ohlc">${[['전일', f.prev], ['1주 전', f.week], ['1개월 전', f.month], ['1년 전', f.year]].map(x => `<div><small>${x[0]}</small><br><b>${x[1] ?? '-'}</b><br><small>${E.fgName(x[1])}</small></div>`).join('')}</div>
  <div style="margin:14px 0">${Object.entries(f.ax).map(([k, x]) => `<div class="ax"><span>${k}</span><div class="meter"><i style="width:${x}%;background:${fgc(x)}"></i></div><span>${Math.round(x)}</span></div>`).join('')}</div>
  <div class="hist">${h.map(x => `<i style="height:${x.s}%;background:${fgc(x.s)}" title="${x.d} ${x.s}"></i>`).join('')}</div><small>최근 ${h.length}거래일 · 최저 ${Math.min(...h.map(x => x.s))} · 최고 ${Math.max(...h.map(x => x.s))}. 각 축은 최근 1년 안에서의 위치이며 낮을수록 공포입니다. CNN 지수와 다른 값입니다.</small>`;
}
const yr = m => isFinite(m) ? (m / 12).toFixed(1) + '년' : '미도달', man = x => { const e = Math.floor(x / 1e8), r = Math.round((x - e * 1e8) / 1e4); return (e ? e + '억 ' : '') + (r || !e ? r.toLocaleString('ko-KR') + '만' : '') + '원'; };
let plan;
function drawGoal() {
  if (!plan) { $('goal').hidden = true; return; }
  const num = id => parseFloat($(id).value.replace(/,/g, '')) * 1e4, A = num('monthly'), G = num('target'), era = store.get('era', '1999-01');
  $('era').innerHTML = press({ '1999-01': '닷컴 붕괴 포함 (1999~)', '2010-02': 'TQQQ 상장 후 (2010~)' }, k => k === era, 'era');
  if (!(A > 0) || !(G > A)) { $('goalout').innerHTML = '<p class="s">적립액과 그보다 큰 목표 금액을 숫자로 입력하세요.</p>'; return; }
  const R = Object.values(E.MIX).map(([n, w]) => [n, E.dca(plan, w, A, G, era)]), t = R[0][1];
  $('goalout').innerHTML = `<div class="scroll"><table><thead><tr><th>구성</th><th>보통</th><th>느린 10%</th><th>최악의 순간</th></tr></thead><tbody>${R.map(([n, x]) => `<tr><td>${n}</td><td><b>${yr(x.mid)}</b></td><td>${yr(x.slow)}</td><td class="dn">원금의 ${Math.round(x.worst.low * 100)}%</td></tr>`).join('')}</tbody></table></div>
  ${t.tax == null ? '' : `<p style="margin-top:12px">TQQQ로 보통 속도에 도달하면 원금은 ${man(t.principal)}입니다. 이때 전부 팔아 갈아타면 양도세가 약 <b class="gold">${man(t.tax)}</b>이고, 남는 돈은 ${man(G - t.tax)}입니다.</p>`}
  <p class="s" style="margin-top:8px">시작월 ${t.n}개, 원화 환산, 배당 재투자. 2010년 2월(QLD·SSO는 2006년 6월) 이전은 지수로 복원한 값이고 2003년 12월 이전 환율은 고정했습니다. 최악의 순간은 6개월 이상 적립한 뒤 월말 평가액 기준입니다(TQQQ는 ${t.worst.start} 시작). 양도세는 (차익 − 250만원) × 22%로 계산했습니다.</p>`;
}
function drawRecent() {
  const { sig, b, r } = view, L = sig.slice(-8).reverse();
  $('recent').innerHTML = `<h2>최근 타점 신호</h2>` + (L.length ? `<div class="scroll"><table><thead><tr><th>날짜</th><th>신호</th><th>종가</th><th>20봉 뒤</th></tr></thead><tbody>${L.map(q => { const f = b[q.i + 20], x = f ? f[4] / q.p - 1 : null; return `<tr><td>${b[q.i][0]}</td><td class="${q.t === 'B' ? 'ok' : 'gold'}">${q.t === 'B' ? '매수' : '매도'}</td><td>${money(q.p, r)}</td><td class="${cls(x)}">${x == null ? '진행 중' : pct(x)}</td></tr>`; }).join('')}</tbody></table></div><p class="s" style="margin-top:8px">매도 신호 뒤에는 하락해야 맞은 신호입니다.</p>` : `<p class="s">${b.length}봉 안에 ${E.STRATS[st.strat]} 신호가 없었습니다.</p>`);
}

/* ---------- 조작 ---------- */
async function pick(s) {
  st.sym = s; st.off = 0; save();
  if (!db[s] || (live && !(db[s].h || []).length)) { $('stamp').textContent = '불러오는 중'; try { await pull(s, true); err = ''; } catch (e) { err = e.message; } if (st.sym !== s) return; if (!db[s]) st.sym = watch.find(x => db[x]) || '^KS11'; }
  render();
}
document.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
  if (d.sym) { if (!watch.includes(d.sym)) { watch.push(d.sym); store.set('watch', watch); } $('found').textContent = ''; $('q').value = ''; pick(d.sym); }
  else if (d.del) { if (watch.length > 1) { watch = watch.filter(s => s !== d.del); store.set('watch', watch); d.del === st.sym ? pick(watch[0]) : drawTop(); } }
  else if (d.tf) { st.tf = d.tf; st.off = 0; save(); render(); }
  else if (d.strat) { st.strat = d.strat; save(); render(); }
  else if (d.span) { st.span = +d.span; st.off = 0; save(); drawTop(); drawChart(); }
  else if (d.show) { st.show[d.show] = st.show[d.show] ? 0 : 1; save(); drawTop(); drawChart(); }
  else if (d.pan) { const n = Math.min(view.b.length, +st.span); st.off = Math.max(0, Math.min(view.b.length - n, st.off + d.pan * Math.round(n / 2))); drawChart(); }
  else if (d.era) { store.set('era', d.era); drawGoal(); }
  else if (d.fg) { st.fg = d.fg; save(); drawFear(); }
  else if (d.auto) { st.auto = +d.auto; save(); drawTop(); schedule(); }
  else if (b.id === 'reload') refresh(true);
});
$('find').addEventListener('submit', async e => {
  e.preventDefault(); const q = $('q').value.trim(); if (!q) return;
  $('found').textContent = '찾는 중';
  try { const L = await json('api/search?q=' + encodeURIComponent(q)); $('found').innerHTML = L.length ? L.map(x => `<button data-sym="${esc(x.s)}">${esc(x.name)} <small>${esc(x.s)}</small></button>`).join('') : '<small>결과가 없습니다. 국내 종목은 6자리 코드로 찾아보세요.</small>'; L.forEach(x => names[x.s] ||= x.name); }
  catch (x) { $('found').textContent = '검색하지 못했습니다. ' + x.message; }
});
$('cash').addEventListener('input', () => { const v = parseFloat($('cash').value.replace(/,/g, '')); if (v > 0) store.set(view.r.cur === 'KRW' ? 'cashK' : 'cashU', v); drawSize(); });
$('risk').addEventListener('input', () => { const v = parseFloat($('risk').value); if (v > 0) store.set('risk', v); drawSize(); });
$('cash').addEventListener('blur', drawSize);
for (const [id, k, z] of [['monthly', 'monthly', 100], ['target', 'target', 30000]]) { $(id).value = store.get(k, z).toLocaleString('en-US'); $(id).addEventListener('input', () => { const v = parseFloat($(id).value.replace(/,/g, '')); if (v > 0) store.set(k, v); drawGoal(); }); }
$('chart').addEventListener('pointermove', hover); $('chart').addEventListener('pointerdown', hover); $('chart').addEventListener('pointerleave', leave);
let names = {}, wd = 0;
const ro = new ResizeObserver(() => { const w = $('chart').clientWidth; if (view && w && w !== wd) { wd = w; drawChart(); } }); ro.observe($('chart'));
json('names.json').then(x => names = x).catch(() => {}).then(boot);
json('plan.json').then(x => { plan = x; $('goal').hidden = false; drawGoal(); }).catch(() => drawGoal());
}
