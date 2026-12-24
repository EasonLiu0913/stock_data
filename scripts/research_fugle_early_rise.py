#!/usr/bin/env python3
"""Read-only Fugle research; source data stays inside the runner.
No secrets, source candles, per-symbol prices or orders are published.
"""
import argparse
from array import array
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
import datetime as dt
import gzip
import json
import math
import os
import re
import statistics
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

PIN = '46d9555d25a59084a7dd6877993d3bcc2ac91185'
RAW = 'https://raw.githubusercontent.com/EasonLiu0913/stock_data/' + PIN + '/'
API = 'https://api.fugle.tw/marketdata/v1.0/stock/historical/candles/'
MINUTES = 265  # 09:00 through 13:24; no orders in closing auction.
ENTRY_CAP = 100
VOLUME_MIN = 2000
GAPS = (1, 2, 3, 5, 10)
RULES = (('price_1m', 1, False), ('all_1m', 1, True),
         ('all_5m', 5, True), ('all_15m', 15, True))
BOUNCE = {'20261125', '20261126', '20261127', '20261130'}
EPS = 1e-8

def raw_get(path):
    for attempt in range(3):
        try:
            with urllib.request.urlopen(RAW + path, timeout=30) as response:
                return json.load(response)
        except (urllib.error.URLError, TimeoutError, ValueError):
            if attempt == 2:
                raise RuntimeError('daily source load failed: ' + path) from None
            time.sleep(2 + attempt * 2)

def valid_bar(values):
    try:
        v = tuple(float(str(x).replace(',', '')) for x in values)
        if all(math.isfinite(x) and x > 0 for x in v) and v[1] >= max(v[0], v[3]) and v[2] <= min(v[0], v[3]):
            return v
    except (TypeError, ValueError):
        pass

def load_daily():
    universe = raw_get('data_twse/twse_industry_Stock.json')
    chart = raw_get('data_twse_market_chart/market_chart.json')
    listed = {p[6:14] for p in raw_get('data_fubon/files.json') if re.fullmatch(r'fubon_20[0-9]{6}_sma\.json', p)}
    dates = sorted({x['date'] for x in chart['data'] if '20251202' <= x['date'] <= '20261223'})
    date_set = set(dates)
    codes = sorted(universe)
    def daily_one(d):
        key = d[:4]+'/'+d[4:6]+'/'+d[6:]
        obj = raw_get('data_fubon/fubon_'+d+'_sma.json')
        out = {}
        for c in codes:
            x = obj.get(c,{}).get(key)
            if x:
                b = valid_bar(x.get(k) for k in ('Open','High','Low','Price','Volume'))
                if b: out[c] = b
        return d, out
    def history_one(c):
        out = {}
        for k, x in raw_get('data_history_sma/'+c+'.json').items():
            d = k.replace('/','')
            if d in date_set:
                b = valid_bar(x.get(k) for k in ('open','high','low','price','volume'))
                if b: out[d] = b
        return c, out
    with ThreadPoolExecutor(max_workers=12) as pool:
        daily = dict(pool.map(daily_one,[d for d in dates if d in listed]))
        hist = dict(pool.map(history_one,codes))
    return universe, chart, dates, daily, hist

def tick(p):
    return .01 if p < 10 else .05 if p < 50 else .1 if p < 100 else .5 if p < 500 else 1 if p < 1000 else 5

def ceil_tick(p,strict=False):
    if p <= 0: return .01
    step = tick(p)
    v = round(math.ceil(p/step-EPS)*step, 4)
    if strict and v <= p+EPS: v = round(v+step,4)
    return v

def floor_tick(p,strict=False):
    if p <= 0: return 0
    step = tick(p-EPS if strict else p)
    v = round(math.floor(p/step+EPS)*step,4)
    if strict and v >= p-EPS: v=round(v-step,4)
    return v

def rsi(g,l):
    return 50 if g==l==0 else 100 if l==0 else 100-100/(1+g/l)

def rsi_price(c,g,l,q):
    diff=q*13*(g+l)-13*g
    return c+(diff/(1-q) if diff>=0 else diff/q)

def cutoff(returns):
    v=sorted(returns,reverse=True)
    if not v: return None
    return v[math.ceil(len(v)*.3)-1]

def build_market(chart):
    out={}
    a=chart['data']
    for i,x in enumerate(a):
        if i<64:continue
        avg=lambda n,j:sum(z['close'] for z in a[j-n+1:j+1])/n
        p=x['close'];m20=avg(20,i);m60=avg(60,i)
        deep=p<m20<m60 and m60<avg(60,i-5) and p/max(z['close'] for z in a[i-59:i+1])<=.8+1e-12
        out[x['date']]=deep
    return out

def path_valid(a,e,x):
    return x<len(a) and all(a[k] is not None for k in range(e,x+1)) and all(
        a[k-1] is not None and abs(a[k][0]/a[k-1][3]-1)<=.12 for k in range(e,x+1))

def prepare(universe,chart,dates,daily,hist,start,end):
    codes=sorted(universe)
    bars={c:[daily.get(d,{}).get(c) or hist.get(c,{}).get(d) for d in dates] for c in codes}
    market=build_market(chart)
    runs={c:[] for c in codes}; gains={c:(0.,0.) for c in codes}
    prev_plans={};prev_peers={};prev_signal=set();days={}
    for i,d in enumerate(dates):
        actual={};flat={}; features={}
        for c in codes:
            b=bars[c][i];a=runs[c]
            if not b:
                a.clear();gains[c]=(0.,0.);continue
            if a and abs(b[0]/a[-1][3]-1)>.12:
                a.clear();gains[c]=(0.,0.)
            if a:
                g,l=gains[c];delta=b[3]-a[-1][3];up=max(delta,0);dn=max(-delta,0)
                if len(a)<=14:g+=up/14;l+=dn/14
                else:g=(13*g+up)/14;l=(13*l+dn)/14
                gains[c]=(g,l)
            a.append(b)
            if c not in daily.get(d,{}):continue
            cl=b[3]
            if len(a)>=6:actual[c]=cl/a[-6][3]-1
            if len(a)>=5:flat[c]=a[-5][3]
            if len(a)<60:continue
            g,l=gains[c]
            features[c]={'cl':cl,'g':g,'l':l,'rsi':rsi(g,l),'red':cl>b[0],
             'ret20':cl/a[-21][3]-1,'dd':cl/max(x[3] for x in a[-60:])-1,
             'ma5':sum(x[3] for x in a[-5:])/5,'prevvol':sum(x[4] for x in a[-21:-1])/20,
             'nextvol':sum(x[4] for x in a[-20:])/20,'avg4':sum(x[3] for x in a[-4:])/4,
             'ddcap':.8*max(x[3] for x in a[-59:]),'retcap':a[-20][3],'rsbase':a[-5][3]}
        if min(len(actual),len(flat))<500:
            prev_plans={};prev_peers={};prev_signal=set();continue
        cut=cutoff(actual.values())
        sig={c for c,f in features.items() if actual.get(c,-1e9)>=cut-EPS
             and f['dd']<=-.2+1e-12 and f['ret20']<0 and f['red'] and f['cl']>f['ma5'] and 30<=f['rsi']<=50}
        if start<=d<=end and i+3<len(dates) and prev_peers:
            deep=market.get(dates[i-1],False)
            plans={}
            for c,p in prev_plans.items():
                # future bars are attached only as outcomes, never used in the trigger calculation.
                outcome=bars[c][i+2][3] if path_valid(bars[c],i,i+2) else None
                plans[c]={**p,'sell':outcome,'confirmed':c in sig}
            base=[]
            for c in sig-prev_signal:
                f=features[c];a=bars[c]
                if f['prevvol']>=VOLUME_MIN and path_valid(a,i+1,i+3) and a[i+1][0]<=ENTRY_CAP:
                    base.append({'code':c,'buy':a[i+1][0],'sell':a[i+3][3],'confirmed':True,'date':d,'deep':deep,'gap':None})
            expected={c for c in prev_peers if c in daily.get(d,{})}
            days[d]={'plans':plans,'peers':prev_peers,'expected':expected,'deep':deep,'baseline':base}
        flatcut=cutoff(features[c]['cl']/base-1 if c in features else bars[c][i][3]/base-1 for c,base in flat.items())
        prev_plans={}
        for c,f in features.items():
            if c in sig or f['nextvol']<VOLUME_MIN:continue
            cl=f['cl'];g=f['g'];l=f['l']
            low=max(ceil_tick(cl,True),ceil_tick(f['avg4'],True),ceil_tick(rsi_price(cl,g,l,.3)),ceil_tick(f['rsbase']*(1+flatcut)))
            upper=min(floor_tick(f['ddcap']),floor_tick(f['retcap'],True),floor_tick(rsi_price(cl,g,l,.5)),ENTRY_CAP)
            gap=(low/cl-1)*100
            if low<=upper+EPS and 0<gap<=10+EPS:
                prev_plans[c]={'low':low,'upper':upper,'gap':gap,'prevclose':cl,'rsbase':f['rsbase']}
        prev_peers=flat;prev_signal=sig
    return days

class Limiter:
    def __init__(self,interval=1.43):
        self.interval=interval;self.next=0.;self.lock=threading.Lock();self.stopped=False
    def take(self):
        with self.lock:
            if self.stopped:raise RuntimeError('Fugle requests stopped after permission/quota error')
            now=time.monotonic()
            delay=max(0,self.next-now)
            self.next=max(now,self.next)+self.interval
        if delay:time.sleep(delay)
        with self.lock:
            if self.stopped:raise RuntimeError('Fugle requests stopped')
    def stop(self):
        with self.lock:self.stopped=True

def parse_minutes(payload,code,days):
    if str(payload.get('symbol'))!=code:raise ValueError('symbol mismatch')
    result={}
    for row in payload.get('data',[]):
        try:
            ts=dt.datetime.fromisoformat(row['date'])
            if ts.utcoffset()!=dt.timedelta(hours=8):raise ValueError('timezone mismatch')
            day=ts.strftime('%Y%m%d')
            minute=60*ts.hour+ts.minute-540
            if day not in days or not 0<=minute<MINUTES:continue
            if ts.second!=0 or ts.microsecond!=0:raise ValueError('not minute boundary')
            bar=valid_bar(row.get(k) for k in ('open','high','low','close','volume'))
            if not bar:continue
        except (TypeError,KeyError) as exc:
            raise ValueError('invalid candle schema') from exc
        if day not in result:
            result[day]=(array('d',[0])*MINUTES,array('d',[0])*MINUTES)
        op,cl=result[day]
        if op[minute]:raise ValueError('duplicate minute')
        op[minute]=bar[0];cl[minute]=bar[3]
    return result

def download_minutes(codes,days,start,end,key):
    lim=Limiter()
    byday={d:{} for d in days}
    failures=Counter()
    def get_one(c):
        q=urllib.parse.urlencode({'from':start,'to':end,'timeframe':'1','fields':'open,high,low,close,volume','sort':'asc'})
        req=urllib.request.Request(API+c+'?'+q,headers={'X-API-KEY':key,'Accept':'application/json','Accept-Encoding':'gzip'})
        for attempt in range(2):
            lim.take()
            try:
                with urllib.request.urlopen(req,timeout=75) as r:
                    content=r.read()
                    if r.headers.get('Content-Encoding')=='gzip':content=gzip.decompress(content)
                    return c,parse_minutes(json.loads(content),c,days),None
            except urllib.error.HTTPError as e:
                if e.code in (401,403,429):
                    lim.stop()
                    raise RuntimeError('Fugle HTTP '+str(e.code)+'; stopped, no workaround') from None
                if e.code==404:return c,{},'no_data'
                if e.code==400:
                    lim.stop()
                    raise RuntimeError('Fugle HTTP 400; range invalid') from None
                if attempt==1:return c,{},'http_'+str(e.code)
            except (urllib.error.URLError,TimeoutError):
                if attempt==1:return c,{},'network'
            except (ValueError,TypeError,KeyError):
                return c,{},'invalid_schema'
            time.sleep(4)
    with ThreadPoolExecutor(max_workers=4) as pool:
        for i,(c,series,error) in enumerate(pool.map(get_one,codes),1):
            if error:failures[error]+=1
            for d,v in series.items():byday[d][c]=v
            if i%50==0 or i==len(codes):
                print('Fugle stocks processed:',i,'/',len(codes),'failure counts:',dict(failures),flush=True)
    return byday, failures

def replay_day(date,day,minute_data,min_coverage=.90,min_day_coverage=.95):
    plans=day['plans'];peers=day['peers'];expected=day['expected']
    # Day-quality audit is independent of prices and applied to every strategy.
    relevant={c:v for c,v in minute_data.items() if c in peers}
    expected_n=len(expected)
    day_coverage=len(set(relevant)&expected)/max(1,expected_n)
    if day_coverage<min_day_coverage:
        return [],{'day_coverage':day_coverage,'accepted':False,'rank_minutes':0,'watch':len(plans)}
    day_open={};last={};states={(c,k):[0,None,False] for c in plans for k,_,_ in RULES}
    trades=[];rank_minutes=0;fillable=Counter()
    for minute in range(MINUTES):
        # Execute only orders produced by a previous completed minute, at this minute's first trade.
        for c,p in plans.items():
            v=relevant.get(c);op=v[0][minute] if v else 0
            for rule,n,ranked in RULES:
                state=states[c,rule]
                if state[2] or state[1] is None:continue
                trigger_min,rank_floor=state[1];state[1]=None
                if trigger_min!=minute-1:raise AssertionError('lookahead or stale pending order')
                if op and c in day_open and op>=max(p['low'],rank_floor)-EPS and op<=p['upper']+EPS and op>day_open[c]:
                    if abs(day_open[c]/p['prevclose']-1)>.12:continue
                    state[2]=True
                    if p['sell'] is not None:
                        trades.append({'code':c,'date':date,'rule':rule,'buy':op,'sell':p['sell'],'deep':day['deep'],
                         'gap':p['gap'],'actual_gap':(op/p['prevclose']-1)*100,'confirmed':p['confirmed'],'entry_minute':minute})
                    else:fillable['unpriceable_exit']+=1
                else:state[0]=0
        # Update as-of prices AFTER attempted entry, not using the future minute close for a fill.
        for c,(opens,closes) in relevant.items():
            if opens[minute] and c not in day_open:day_open[c]=opens[minute]
            if closes[minute]:last[c]=closes[minute]
        enough=len(last)>=math.ceil(len(peers)*min_coverage)
        rs_cut=cutoff(last[c]/peers[c]-1 for c in last) if enough else None
        if enough:rank_minutes+=1
        if minute==MINUTES-1:break
        for c,p in plans.items():
            v=relevant.get(c);cl=v[1][minute] if v else 0
            price_ok=bool(cl and c in day_open and p['low']-EPS<=cl<=p['upper']+EPS and cl>day_open[c] and abs(day_open[c]/p['prevclose']-1)<=.12)
            rank_ok=price_ok and rs_cut is not None and cl/p['rsbase']-1>=rs_cut-EPS
            for rule,n,ranked in RULES:
                state=states[c,rule]
                if state[2]:continue
                ok=rank_ok if ranked else price_ok
                state[0]=state[0]+1 if ok else 0
                if state[0]>=n:
                    floor=p['rsbase']*(1+rs_cut) if ranked else 0
                    state[1]=(minute,floor)
    return trades,{'day_coverage':round(day_coverage,5),'accepted':True,'rank_minutes':rank_minutes,'watch':len(plans),'unpriceable_exit':fillable['unpriceable_exit']}

def net(x,slip=0):
    b=x['buy']*(1+slip)*(1+.001425)
    s=x['sell']*(1-slip)*(1-.001425-.003)
    return (s/b-1)*100

def summarize(rows):
    if not rows:return {'n':0,'win_pct':None,'mean_pct':None,'median_pct':None,'slip25_mean_pct':None,'slip50_mean_pct':None,'confirmed_pct':None,'dates':0}
    v=[net(x) for x in rows]
    return {'n':len(rows),'win_pct':round(100*sum(z>0 for z in v)/len(v),3),'mean_pct':round(statistics.mean(v),3),
     'median_pct':round(statistics.median(v),3),'slip25_mean_pct':round(statistics.mean(net(x,.0025) for x in rows),3),
     'slip50_mean_pct':round(statistics.mean(net(x,.005) for x in rows),3),
     'confirmed_pct':round(100*sum(x['confirmed'] for x in rows)/len(rows),3),'dates':len({x['date'] for x in rows})}

def backtest(days,data):
    trades=[];quality={};baseline=[]
    for date,d in days.items():
        t,q=replay_day(date,d,data.get(date,{}))
        # No full-rank intervals -> not comparable, omit whole date incl price and baseline.
        if q['accepted'] and q['rank_minutes']==0:q['accepted']=False
        quality[date]=q
        if q['accepted']:trades.extend(t);baseline.extend(d['baseline'])
    regimes={'all':lambda x:True,'deep':lambda x:x['deep'],
             'deep_ex_bounce':lambda x:x['deep'] and x['date'] not in BOUNCE,
             'all_ex_bounce':lambda x:x['date'] not in BOUNCE}
    summary={}
    for r,condition in regimes.items():
        summary[r]={'baseline_original_new':summarize([x for x in baseline if condition(x)]),'gap':{}}
        for g in GAPS:
            summary[r]['gap'][str(g)]={rule:summarize([x for x in trades if x['rule']==rule and x['gap']<=g+EPS and condition(x)]) for rule,_,_ in RULES}
    return {'quality':quality,'accepted_days':sum(q['accepted'] for q in quality.values()),'total_days':len(quality),'summary':summary}

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--start',default='2026-11-09')
    parser.add_argument('--end',default='2026-12-18')
    args=parser.parse_args()
    start=dt.date.fromisoformat(args.start);end=dt.date.fromisoformat(args.end)
    if start>end or (end-start).days>45 or start<dt.date(2026,3,10) or end>dt.date(2026,12,18):
        raise SystemExit('bounded research interval required')
    key=os.environ.get('FUGLE_API_KEY','')
    if not key:raise SystemExit('FUGLE_API_KEY missing')
    u,m,dates,daily,hist=load_daily()
    days=prepare(u,m,dates,daily,hist,start.strftime('%Y%m%d'),end.strftime('%Y%m%d'))
    codes=sorted({c for d in days.values() for c in d['peers']})
    print('daily source',PIN,'universe',len(u),'research dates',len(days),'eligible peer union',len(codes),flush=True)
    if not days or len(codes)<500:raise SystemExit('Insufficient daily coverage')
    data,errors=download_minutes(codes,set(days),args.start,args.end,key)
    output=backtest(days,data)
    output['source_pin']=PIN;output['api']='Fugle historical regular-lot 1-minute candles'
    output['date_range']=[args.start,args.end];output['universe']=len(u);output['requested_symbols']=len(codes);output['source_failures']=dict(errors)
    output['watch_candidates']=sum(len(x['plans']) for x in days.values())
    output['methodology']='previous-day price band + completed minute last trades; 90% intraday peer coverage; 95% returned daily data; entry next minute open within cap/band. No tick or odd-lot fill guarantee. Exit third session close incl entry; costs and stress slippage. Current universe, historical membership bias.'
    output['status']='ready' if output['accepted_days']>=math.ceil(.8*output['total_days']) else 'insufficient_coverage'
    # Only aggregate statistics, no individual prices and no raw data.
    print('FUGLE_AGGREGATE_JSON '+json.dumps(output,separators=(',',':')),flush=True)
    if output['status']!='ready':raise SystemExit('Insufficient full-market day coverage')

if __name__=='__main__':main()
