#!/usr/bin/env python3
"""Bounded read-only candidate research; no raw candles, API key or trade records published."""
import argparse
import datetime as dt
import gzip
import json
import math
import os
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from statistics import mean
from research_early_rise_confirmation import valid_bar, summarize, FEE, TAX, EPS

API='https://api.fugle.tw/marketdata/v1.0/stock/historical/candles/'
RULES={
 'confirm15':'15根已完成1分K連續符合候選價格區間及紅K；下一分鐘開盤成交',
 'confirm15_hour_ready':'15分確認＋當日至少一根完整60分K（10:00後進場；時間對照組）',
 'confirm15_macd_repair':'15分確認＋最新3根完整60分K MACD負柱皆為負、連續兩次縮短；不要求價格創低',
 'divergence60':'已完成60分K低點低於先前確認的波段低點，MACD負柱縮短且DIF不低於先前；下一分鐘開盤成交',
 'divergence_reversal60':'60分K底背離，再加長下影／多頭吞噬及量≥此前3根60分K均量1.2倍',
 'confirm15_and_60':'60分K底背離完成後，同日再達15根連續條件（不重算全市場RS）'
}
HOURS=(0,60,120,180) # Four full continuous-market hours. Exclude short final 13:00 bar, auction.
MINUTES=265
class Limiter:
    def __init__(self):self.lock=threading.Lock();self.next=0.;self.stop=False
    def take(self):
        with self.lock:
            if self.stop:raise RuntimeError('Fugle access stopped')
            now=time.monotonic();delay=max(0,self.next-now);self.next=max(self.next,now)+1.55
        if delay:time.sleep(delay)
        with self.lock:
            if self.stop:raise RuntimeError('Fugle access stopped')
    def abort(self):
        with self.lock:self.stop=True

def download(code,frame,start,end,key,lim):
    params=urllib.parse.urlencode({'from':start,'to':end,'timeframe':str(frame),'fields':'open,high,low,close,volume','sort':'asc'})
    req=urllib.request.Request(API+code+'?'+params,headers={'X-API-KEY':key,'Accept':'application/json','Accept-Encoding':'gzip'})
    for n in range(2):
        lim.take()
        try:
            with urllib.request.urlopen(req,timeout=75) as r:
                data=r.read()
                if r.headers.get('Content-Encoding')=='gzip':data=gzip.decompress(data)
            payload=json.loads(data)
            if str(payload.get('symbol'))!=code:raise ValueError('symbol mismatch')
            out=defaultdict(dict)
            for x in payload.get('data',[]):
                t=dt.datetime.fromisoformat(x['date']);d=t.strftime('%Y%m%d');m=t.hour*60+t.minute-540
                if t.utcoffset()!=dt.timedelta(hours=8) or t.second or t.microsecond:raise ValueError('invalid candle timestamp')
                if not start<=t.date().isoformat()<=end or (frame==60 and m not in HOURS) or (frame==1 and not 0<=m<MINUTES):continue
                v=valid_bar(x.get(k) for k in ('open','high','low','close','volume'))
                if v:
                    if m in out[d]:raise ValueError('duplicate bar')
                    out[d][m]=v
            return dict(out),None
        except urllib.error.HTTPError as e:
            if e.code in (400,401,403,429):lim.abort();raise RuntimeError(f'Fugle HTTP {e.code}; stopped without retry workaround') from None
            if e.code==404:return {},'no_data'
            if n:return {},'http_'+str(e.code)
        except (urllib.error.URLError,TimeoutError):
            if n:return {},'network'
        except (ValueError,TypeError,KeyError):return {},'schema'
        time.sleep(4)
    return {},'network'

def negative_histogram_repair(previous_two,current):
    """Strict improvement in three consecutive completed bars, all below zero."""
    return len(previous_two)==2 and previous_two[0]<previous_two[1]<current<0

def hourly_events(hours,dates,momentum_state=None):
    """Only completed hours. Previous swing low needs a right neighbor, already observed.
    No future bar needed for the current lower low. No incomplete last hour."""
    recent=[];ema12=ema26=dea=0.;events={};ready={}
    for d in dates:
        for m in HOURS:
            b=hours.get(d,{}).get(m)
            if not b:recent=[];continue
            if recent and abs(b[0]/recent[-1][0][3]-1)>.12:recent=[]
            if not recent:ema12=ema26=b[3];dea=0.
            else:ema12+=(b[3]-ema12)*2/13;ema26+=(b[3]-ema26)*2/27
            dif=ema12-ema26;dea+=(dif-dea)*2/10;hist=dif-dea
            ready[d,m+60]=len(recent)>=59
            if momentum_state is not None:
                momentum_state[d,m+60]=ready[d,m+60] and negative_histogram_repair([x[2] for x in recent[-2:]],hist)
            if len(recent)>=59:
                # Latest confirmed swing low among past 20 complete bars; pivot not last prior bar.
                candidates=[j for j in range(max(1,len(recent)-20),len(recent)-1) if recent[j][0][2]<recent[j-1][0][2] and recent[j][0][2]<=recent[j+1][0][2]]
                if candidates:
                    p,pdif,ph=recent[candidates[-1]]
                    divergence=b[2]<p[2] and ph<0 and hist>ph and dif>=pdif
                    prev=recent[-1][0]
                    shadow=min(b[0],b[3])-b[2];body=abs(b[3]-b[0]);span=b[1]-b[2]
                    hammer=span>0 and shadow>=max(2*body,.3*span) and b[3]>=b[2]+.5*span
                    engulf=b[3]>b[0] and prev[3]<prev[0] and b[0]<=prev[3] and b[3]>=prev[0]
                    rv=(hammer or engulf) and b[4]>=1.2*mean(v[0][4] for v in recent[-3:])
                    if divergence:events[d,m+60]={'reversal':rv,'low':b[2],'close':b[3]}
            recent.append((b,dif,hist))
    return events,ready

def replay(plan,mins,events,ready,date,momentum_state=None):
    """Same pre-open plan, strict consecutive minutes, entry only after bar completion."""
    if not mins or not ready.get((date,60)):return {},False
    day_open=mins[min(mins)][0];lo=plan['low'];hi=plan['upper']
    if abs(day_open/plan['prevclose']-1)>.12:return {},True
    streak=0;active=None;pending=set();buys={}
    hour_ready=hist_repair=False
    momentum_state=momentum_state or {}
    for m in range(MINUTES):
        b=mins.get(m)
        # A completed hourly bar becomes knowable exactly at the boundary.
        # Missing/new failing bars invalidate the prior gate; never use tomorrow or an unfinished bar.
        if m in (60,120,180,240):
            hour_ready=ready.get((date,m),False)
            hist_repair=hour_ready and momentum_state.get((date,m),False)
        # 60-minute candles ending exactly here are complete, e.g. 09:00 ends 10:00.
        event=events.get((date,m))
        if event and m<MINUTES and lo-EPS<=event['close']<=hi+EPS and event['close']>day_open:
            active=event['low'];pending.add('divergence60')
            if event['reversal']:pending.add('divergence_reversal60')
        if b and active is not None and b[0]<active:active=None
        if b:
            for r in sorted(pending):
                if r=='confirm15_hour_ready' and not hour_ready:continue
                if r=='confirm15_macd_repair' and not hist_repair:continue
                if r not in buys and lo-EPS<=b[0]<=hi+EPS and b[0]>day_open and b[0]/plan['prevclose']<1.095:
                    # Conservatively exclude opens within 0.5 percentage points of limit-up; do not use future minute OHLC.
                    buys[r]=b[0]
        pending.clear() # a missing or out-of-band next minute does not create a stale order
        if b and active is not None and b[2]<active:active=None
        ok=b is not None and lo-EPS<=b[3]<=hi+EPS and b[3]>day_open
        streak=streak+1 if ok else 0
        if streak>=15:
            pending.update(('confirm15','confirm15_hour_ready','confirm15_macd_repair'))
            if active is not None:pending.add('confirm15_and_60')
    return buys,True

def main():
    p=argparse.ArgumentParser();p.add_argument('--plans',type=Path,required=True);p.add_argument('--daily',type=Path,required=True);p.add_argument('--output',type=Path,required=True);a=p.parse_args()
    source=json.loads(a.daily.read_text());data=json.loads(a.plans.read_text())
    start='20261109';end='20261218';all_days={d:v for d,v in data.items() if start<=d<=end};days={d:v for d,v in all_days.items() if v['plans']};daily_dates=sorted(d for d in source['diagnostics'] if '20261001'<=d<=end)
    codes=sorted({c for day in days.values() for c in day['plans']})
    if not codes:raise SystemExit('No historical candidates')
    key=os.environ.get('FUGLE_API_KEY','')
    if not key:raise SystemExit('Missing FUGLE_API_KEY')
    lim=Limiter();records=defaultdict(list);coverage=defaultdict(Counter);errors=Counter()
    def one(c):
        h,he=download(c,60,'2026-10-01','2026-12-18',key,lim)
        m,me=download(c,1,'2026-11-09','2026-12-18',key,lim)
        momentum={}
        ev,ready=hourly_events(h,daily_dates,momentum)
        results={}
        for d,day in days.items():
            if c not in day['plans']:continue
            plan=day['plans'][c];buys,ok=replay(plan,m.get(d,{}),ev,ready,d,momentum)
            results[d]=(buys,ok,plan['exit_close'])
        return c,results,he,me
    with ThreadPoolExecutor(max_workers=4) as pool:
        for i,(c,results,he,me) in enumerate(pool.map(one,codes),1):
            if he:errors['hour_'+he]+=1
            if me:errors['minute_'+me]+=1
            for d,(buys,ok,sell) in results.items():
                q=coverage[d];q['planned']+=1
                if not ok:continue
                q['complete_warmup_and_minute']+=1
                if sell is None:continue
                q['priceable_exit']+=1
                for rule,buy in buys.items():
                    rr=(sell/buy)*(1-FEE-TAX)/(1+FEE)-1
                    records[d,rule].append((d,rr))
            if i%25==0 or i==len(codes):print('Fugle candidate symbols',i,'/',len(codes),'errors',dict(errors),flush=True)
    accepted={d for d,q in coverage.items() if q['planned'] and q['complete_warmup_and_minute']/q['planned']>=.9}
    scope={'all':lambda d:True,'bull':lambda d:days[d]['regime']=='bull','bear':lambda d:days[d]['regime']=='bear','sideways':lambda d:days[d]['regime']=='sideways','deep_bear':lambda d:days[d]['deep']}
    stats={name:{r:summarize([x for d in accepted if fn(d) for x in records[d,r]]) for r in RULES} for name,fn in scope.items()}
    out={'schema_version':1,'status':'ready' if len(accepted)>=.8*len(days) else 'insufficient_coverage','source_commit':source['source_commit'],'date_range':[start,end],'warmup_start':'20261001','rules':RULES,'stats':stats,'candidate_symbols':len(codes),'accepted_days':len(accepted),'total_days':len(days),'zero_candidate_days':len(all_days)-len(days),'coverage':{d:dict(q) for d,q in coverage.items()},'source_errors':dict(errors),'comparison_revision':'macd-negative-shrink-2-v1','methodology':'The original 15-minute strategy is unchanged. The timing control and MACD variant both require a completed same-day 60m bar, evaluated at the next-minute open boundary; MACD histogram must remain negative and increase twice in the last three completed bars. No new-low requirement. Only prior-close candidate list (estimated rise ≤5%, liquidity ≥2000, price ≤100) is queried. No current full-market RS. Full 60min bars only (09:00–13:00), minimum 60 contiguous complete bars, 20-hour confirmed swing low; next traded minute open conditional fill; sell third trading session close incl entry. Same warmup and daily coverage gate across strategies; no real order or raw candles published.'}
    a.output.write_text(json.dumps(out,ensure_ascii=False,separators=(',',':'))+'\n')
    print(json.dumps({k:out[k] for k in ('status','accepted_days','total_days','candidate_symbols','stats')},ensure_ascii=False),flush=True)
    if out['status']!='ready':raise SystemExit('Insufficient comparable intraday coverage')
if __name__=='__main__':main()
