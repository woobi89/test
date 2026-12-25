#!/usr/bin/env python3
"""주식 타점 대시보드 서버 (파이썬 기본 라이브러리만 사용).

  python3 app.py                     실시간 대시보드 → http://localhost:8000
  python3 app.py --host 0.0.0.0      같은 와이파이의 휴대폰에서도 접속
  python3 app.py --snapshot web/data.json   현재 시세를 파일로 저장

시세: 야후 파이낸스 공개 차트 API(비공식, 개인 참고용. 국내 종목은 지연될 수 있음)
"""
import argparse, json, re, threading, time, urllib.error, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

WEB = Path(__file__).resolve().parent / "web"
YAHOO = "https://query1.finance.yahoo.com"
NAMES = json.loads((WEB / "names.json").read_text("utf-8"))
SYMBOL = re.compile(r"^[A-Za-z0-9.^=\-]{1,20}$")
_cache, _lock = {}, threading.Lock()


def get(path, ttl):
    """ttl초 동안 캐시. 실패하면 오래된 캐시라도 돌려준다."""
    with _lock:
        hit = _cache.get(path)
    if hit and time.time() - hit[0] < ttl:
        return hit[1]
    req = urllib.request.Request(YAHOO + path, headers={"User-Agent": "Mozilla/5.0"})
    for wait in (1, 3, None):
        try:
            with urllib.request.urlopen(req, timeout=15) as r:
                data = json.load(r)
            break
        except urllib.error.HTTPError as e:
            if e.code == 429 and wait:
                time.sleep(wait)
                continue
            if hit:
                return hit[1]
            raise
        except OSError:
            if hit:
                return hit[1]
            raise
    with _lock:
        _cache[path] = (time.time(), data)
    return data


def num(x):
    return float(f"{x:.7g}")


def bars(res, daily):
    q = res["indicators"]["quote"][0]
    off = timedelta(seconds=res["meta"].get("gmtoffset", 0))
    out = []
    for i, t in enumerate(res.get("timestamp") or []):
        v = [q[k][i] for k in ("open", "high", "low", "close")]
        if None in v:
            continue
        d = datetime.fromtimestamp(t, timezone.utc) + off
        row = [d.strftime("%Y-%m-%d" if daily else "%Y-%m-%d %H:%M"), *map(num, v), q["volume"][i] or 0]
        if out and out[-1][0] == row[0]:
            out[-1] = row  # 장중에는 같은 날짜가 두 번 올 수 있음
        else:
            out.append(row)
    return out


def chart(sym, rng, itv, ttl):
    p = f"/v8/finance/chart/{urllib.parse.quote(sym)}?range={rng}&interval={itv}"
    return get(p, ttl)["chart"]["result"][0]


def load(sym, hourly=True):
    full = chart(sym, "5y", "1d", 3600)
    now = chart(sym, "5d", "1d", 10)
    d, recent = bars(full, True), bars(now, True)
    if recent:
        d = [x for x in d if x[0] < recent[0][0]] + recent
    if len(d) < 30:
        raise ValueError("일봉이 부족합니다")
    m = now["meta"]
    return {
        "s": sym,
        "name": NAMES.get(sym) or m.get("shortName") or m.get("longName") or sym,
        "ex": m.get("fullExchangeName", ""),
        "cur": m.get("currency", ""),
        "type": m.get("instrumentType", ""),
        "t": m.get("regularMarketTime"),
        "d": d,
        "h": bars(chart(sym, "3mo", "60m", 60), False) if hourly else [],
    }


def search(q):
    q = q.strip()
    if not q:
        return []
    low = q.lower()
    out = [{"s": s, "name": n} for s, n in NAMES.items() if low in n.lower() or low in s.lower()][:8]
    if re.fullmatch(r"\d{6}", q):
        for s in () if out else (q + ".KS", q + ".KQ"):
            try:
                name = chart(s, "5d", "1d", 60)["meta"].get("shortName") or s
                if ",0P" not in name:  # 존재하지 않는 종목의 빈 응답
                    out.append({"s": s, "name": name})
            except Exception:
                pass
    elif q.isascii():
        try:
            r = get("/v1/finance/search?quotesCount=8&newsCount=0&q=" + urllib.parse.quote(q), 3600)
            seen = {x["s"] for x in out}
            out += [{"s": x["symbol"], "name": x.get("shortname") or x["symbol"]}
                    for x in r.get("quotes", []) if x.get("symbol") and x["symbol"] not in seen]
        except Exception:
            pass
    return out[:10]


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=str(WEB), **k)

    def log_message(self, *a):
        pass

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def reply(self, obj, code=200):
        body = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        u = urllib.parse.urlparse(self.path)
        q = {k: v[0] for k, v in urllib.parse.parse_qs(u.query).items()}
        if u.path == "/api/ping":
            return self.reply({"live": True})
        if u.path == "/api/search":
            return self.reply(search(q.get("q", "")))
        if u.path == "/api/chart":
            s = q.get("s", "")
            if not SYMBOL.match(s):
                return self.reply({"error": "종목 기호가 올바르지 않습니다"}, 400)
            try:
                return self.reply(load(s, q.get("h") == "1"))
            except Exception as e:
                return self.reply({"error": f"{s} 시세를 받지 못했습니다 ({e})"}, 502)
        super().do_GET()


def snapshot(path):
    cfg = json.loads((WEB / "config.json").read_text("utf-8"))
    core, watch = cfg["core"], cfg["watch"]
    syms = list(dict.fromkeys(core + watch))

    def one(s):
        try:
            return load(s, s in watch)
        except Exception as e:
            print("실패", s, e)

    with ThreadPoolExecutor(4) as ex:
        rows = [r for r in ex.map(one, syms) if r]
    missing = set(core) - {r["s"] for r in rows}
    if missing:
        raise SystemExit(f"핵심 지표를 받지 못해 저장하지 않았습니다: {sorted(missing)}")
    Path(path).write_text("[\n" + ",\n".join(json.dumps(r, ensure_ascii=False, separators=(",", ":")) for r in rows) + "\n]\n", "utf-8")
    print(f"{len(rows)}/{len(syms)}개 저장 → {path}")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--snapshot", metavar="파일")
    a = ap.parse_args()
    if a.snapshot:
        snapshot(a.snapshot)
    else:
        print(f"http://localhost:{a.port} 를 브라우저에서 여세요 (종료: Ctrl+C)")
        try:
            ThreadingHTTPServer((a.host, a.port), Handler).serve_forever()
        except KeyboardInterrupt:
            pass
