"""TQQQ·QLD·SSO 월말 가격(1999~)과 환율을 만들어 web/plan.json에 저장한다.

실제 ETF가 없던 기간은 기초지수 일간수익률 x 배수 - 차입비용(3개월 국채)으로 복원하고,
실제 ETF와 겹치는 기간의 평균 오차로 보정한다. 환율은 2003-12 이전 자료가 없어 첫 값으로 고정.
실행: python3 tools/build_plan.py
"""
import datetime as D
import json
import math
import time
import urllib.parse
import urllib.request
from pathlib import Path

URL='https://query1.finance.yahoo.com/v8/finance/chart/%s?period1=0&period2=%d&interval=1d&events=div'

def L(n):
    req=urllib.request.Request(URL%(urllib.parse.quote(n),time.time()),headers={'User-Agent':'Mozilla/5.0'})
    r=json.load(urllib.request.urlopen(req,timeout=40))['chart']['result'][0]; q=r['indicators']; c=(q.get('adjclose') or [{'adjclose':q['quote'][0]['close']}])[0]['adjclose']
    return {D.datetime.fromtimestamp(t,D.timezone.utc).strftime('%Y-%m-%d'):x for t,x in zip(r['timestamp'],c) if x}
X={k:L(f) for k,f in dict(TQQQ='TQQQ',QLD='QLD',SSO='SSO',QQQ='QQQ',NDX='^NDX',SPX='^GSPC',IRX='^IRX',FX='KRW=X').items()}
for k,v in X.items(): print(k,min(v),max(v),len(v))
def synth(idx,lev,real,div):
    ds=sorted(idx); irx=X['IRX']; r=3.; g={}
    raw={}
    for a,b in zip(ds,ds[1:]):
        r=irx.get(a,r); raw[b]=lev*(idx[b]/idx[a]-1+div/252)-(lev-1)*r/100/252
    rs=sorted(real); ov=[(a,b) for a,b in zip(rs,rs[1:]) if b in raw]
    lr=sum(math.log(real[b]/real[a]) for a,b in ov); ls=sum(math.log(1+raw[b]) for a,b in ov); k=(lr-ls)/len(ov)
    print('보정(연)',round(k*252*100,2),'%'); 
    # 검증: 연도별 실제 vs 합성
    err=[]
    for y in range(int(rs[0][:4])+1,int(rs[-1][:4])+1):
        yy=[(a,b) for a,b in ov if b[:4]==str(y)]
        err.append((y,round((math.exp(sum(math.log(real[b]/real[a]) for a,b in yy))-1)*100),round((math.exp(sum(math.log(1+raw[b])+k for a,b in yy))-1)*100)))
    print(err)
    out={};v=100.;first=rs[0]
    for d in ds[1:]:
        if d<=first: v*=(1+raw[d])*math.exp(k); out[d]=v
    f=out[first]/real[first]
    for d in rs: out[d]=real[d]*f
    return out
F={'TQQQ':synth(X['NDX'],3,X['TQQQ'],.006),'QLD':synth(X['NDX'],2,X['QLD'],.006),'SSO':synth(X['SPX'],2,X['SSO'],.018)}
def fill(m,ds):
    o={};l=None;ks=sorted(m);l=m[ks[0]]
    for d in ds: l=m.get(d,l); o[d]=l
    return o
ds=[d for d in sorted(F['TQQQ']) if d>='1999-01']
fx=fill(X['FX'],ds)
mon={}
for d in ds: mon[d[:7]]=d
ms=sorted(mon)
for k,v in F.items():
    pk=0;m=0;w=None
    for d in ds:
        x=v.get(d,None)
        if x is None: continue
        pk=max(pk,x)
        if x/pk-1<m:m=x/pk-1;w=d
    print(k,'MDD USD',round(m*100,1),w)
out={'m':ms,'fx':[round(fx[mon[m]],1) for m in ms]}
for k in F: out[k]=[float('%.6g'%F[k][mon[m]]) for m in ms]
(Path(__file__).resolve().parent.parent/'web'/'plan.json').write_text(json.dumps(out,separators=(',',':')))
print(len(ms),ms[0],ms[-1])
