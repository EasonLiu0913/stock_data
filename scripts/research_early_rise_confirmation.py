#!/usr/bin/env python3
"""Point-in-time TWSE early-rise confirmation research. Daily prices only.
No candidate/live-selection rules are changed. Outputs aggregate statistics.
"""
import argparse
import datetime as dt
import json
import math
from pathlib import Path
from collections import defaultdict
from statistics import mean, median

HORIZONS = (1, 3, 5)
FEE = .001425
TAX = .003
EPS = 1e-9
MIN_LIQUIDITY = 2000
PRICE_CAP = 100
RULES = {
    'base': '原早期起漲（不限市場廣度及當日量比）',
    'breadth_up': '市場上漲家數占可比股數 ≥ 2/3',
    'breadth_ma20': '市場站上 MA20 比例日增（同日收盤可知）',
    'breadth_both': '上漲家數 ≥ 2/3 且站上 MA20 比例上升',
    'stock_volume': '個股前3日淨下跌且量縮 ≤ 0.8 倍，訊號日量 ≥ 回踩均量 1.2 倍',
    'market_volume': '加權指數前3日淨下跌且成交額縮 ≤ 0.8 倍，訊號日上漲且成交額 ≥ 回踩均額 1.2 倍',
    'market_reclaim': '指數盤中觸及 MA20 或 MA60 且收盤重新站上',
    'breadth_volume': '市場廣度兩項通過且個股量價修復',
    'nextday_confirm': '隔日低點不破訊號日低點、收盤高於訊號日實體中點；再隔日開盤買入',
    'nextday_volume': '隔日不破低且收盤超過實體中點，隔日成交量 ≥ 訊號日 1.2 倍',
    'nextday_delay_control': '延後一日進場對照（不要求隔日形態）',
}

def valid_bar(v):
    try:
        v = tuple(float(str(x).replace(',', '')) for x in v)
        if len(v) == 5 and all(math.isfinite(x) and x > 0 for x in v) and v[1] >= max(v[0],v[3]) and v[2] <= min(v[0],v[3]):
            return v
    except (TypeError, ValueError):
        pass
    return None

def continuous(prev, curr):
    return prev is not None and curr is not None and abs(curr[0]/prev[3]-1) <= .12

def read_data(root):
    def read(p):
        return json.loads((root/p).read_text())
    u=read('data_twse/twse_industry_Stock.json')
    chart=read('data_twse_market_chart/market_chart.json')['data']
    dates=sorted(x['date'] for x in chart if '20251202' <= x['date'])
    if len(set(dates)) != len(dates): raise ValueError('duplicate trading dates')
    ds=set(dates)
    codes=sorted(u)
    bars={c:{} for c in codes}; daily={d:set() for d in dates}; hist_missing=[]
    for c in codes:
        p=root/'data_history_sma'/f'{c}.json'
        try: obj=json.loads(p.read_text())
        except FileNotFoundError: hist_missing.append(c); continue
        for key,x in obj.items():
            d=key.replace('/','')
            if d in ds:
                b=valid_bar(x.get(k) for k in ('open','high','low','price','volume'))
                if b: bars[c][d]=b
    errors=[]
    for d in dates:
        p=root/'data_fubon'/f'fubon_{d}_sma.json';key=f'{d[:4]}/{d[4:6]}/{d[6:]}'
        try: obj=json.loads(p.read_text())
        except FileNotFoundError: errors.append(d); continue
        for c in codes:
            x=obj.get(c,{}).get(key)
            if x:
                b=valid_bar(x.get(k) for k in ('Open','High','Low','Price','Volume'))
                if b: bars[c][d]=b;daily[d].add(c)
    return u,chart,dates,{c:[bars[c].get(d) for d in dates] for c in codes},daily,{'missing_daily_dates':errors,'missing_history_codes':hist_missing}

def rolling_features(a):
    """Features from bars <= index. Reset on data/adjustment gaps."""
    out=[]; run=[];g=l=0.
    for i,b in enumerate(a):
        if not b: run=[];g=l=0.;out.append(None);continue
        if run and not continuous(run[-1],b):run=[];g=l=0.
        if run:
            change=b[3]-run[-1][3]
            if len(run)<=14:g+=max(change,0)/14;l+=max(-change,0)/14
            else:g=(13*g+max(change,0))/14;l=(13*l+max(-change,0))/14
        run.append(b); n=len(run); cl=b[3]
        f={'n':n,'rsi':50 if g==l==0 else 100 if l==0 else 100-100/(1+g/l),'gain':g,'loss':l,'close':cl}
        if n>=2:f['up']=cl>run[-2][3]
        if n>=5:f['ma5']=mean(x[3] for x in run[-5:]);f['flat5']=cl/run[-5][3]-1
        if n>=6:f['rs5']=cl/run[-6][3]-1
        if n>=20:
            f['ma20']=mean(x[3] for x in run[-20:]);f['nextvol']=mean(x[4] for x in run[-20:]);f['retcap']=run[-20][3];f['rsbase']=run[-5][3]
            f['avg4']=mean(x[3] for x in run[-4:])
        if n>=21:f['ret20']=cl/run[-21][3]-1;f['volume20']=mean(x[4] for x in run[-21:-1])
        if n>=24:
            # Three completed sessions before signal, compare with 20 earlier sessions excluding those three.
            pull=run[-4:-1];ref=mean(x[4] for x in run[-24:-4]);pv=mean(x[4] for x in pull)
            f['volume_repair']=pull[-1][3]<run[-5][3] and pv<=.8*ref and b[4]>=1.2*pv
        if n>=60:
            f['dd60']=cl/max(x[3] for x in run[-60:])-1
            f['peak59']=max(x[3] for x in run[-59:])
        out.append(f)
    return out

def cutoff(values, p=.3):
    return sorted(values,reverse=True)[math.ceil(len(values)*p)-1] if values else None

def market_features(chart):
    out={}
    for i,x in enumerate(chart):
        if i<64:continue
        a=chart[i-64:i+1];cl=x['close'];m20=mean(z['close'] for z in a[-20:]);m60=mean(z['close'] for z in a[-60:]);prev60=mean(z['close'] for z in a[:60])
        r='bull' if cl>m20>m60 and m60>prev60 else 'bear' if cl<m20<m60 and m60<prev60 else 'sideways'
        try:
            v=[z['turnover'] for z in a[-24:]]
            repair=all(isinstance(t,(int,float)) and t>0 for t in v) and a[-2]['close']<a[-5]['close'] and cl>a[-2]['close'] and mean(v[-4:-1])<=.8*mean(v[:-4]) and v[-1]>=1.2*mean(v[-4:-1])
            reclaim=x['low']<=m20<cl or x['low']<=m60<cl
        except (KeyError,TypeError,ValueError):repair=reclaim=None
        out[x['date']]={'regime':r,'deep':r=='bear' and cl/max(z['close'] for z in a[-60:])<=.8+EPS,'volume_repair':repair,'reclaim':reclaim}
    return out

def entry_outcome(a, signal, delay, horizon):
    e=signal+delay;exit=e+horizon-1
    if exit>=len(a):return None,'immature'
    if not all(continuous(a[k-1],a[k]) for k in range(signal+1,exit+1)):return None,'missing_or_gap'
    b,z=a[e],a[exit];p=a[e-1];pe=a[exit-1]
    if b[0]>PRICE_CAP:return None,'price_cap'
    if (b[1]==b[2] and b[0]/p[3]>=1.095) or (z[1]==z[2] and z[3]/pe[3]<=.905):return None,'locked_limit'
    rr=z[3]/b[0]-1
    return (1+rr)*(1-FEE-TAX)/(1+FEE)-1,None

def confirm(a,i,volume=False):
    if i+1>=len(a) or not continuous(a[i],a[i+1]):return False
    x,y=a[i],a[i+1]
    return y[2]>=x[2] and y[3]>(x[0]+x[3])/2 and (not volume or y[4]>=1.2*x[4])

def summarize(values):
    if not values:return {'n':0,'days':0,'win_pct':None,'mean_pct':None,'median_pct':None,'profit_factor':None}
    rets=[x[1] for x in values];loss=-sum(x for x in rets if x<0)
    return {'n':len(rets),'days':len({x[0] for x in values}),'win_pct':round(100*sum(x>0 for x in rets)/len(rets),3),'mean_pct':round(100*mean(rets),3),'median_pct':round(100*median(rets),3),'profit_factor':round(sum(x for x in rets if x>0)/loss,3) if loss else None}

def tick(p):return .01 if p<10 else .05 if p<50 else .1 if p<100 else .5 if p<500 else 1 if p<1000 else 5
def ceil_tick(p,strict=False):
    if p<=0:return .01
    t=tick(p);v=round(math.ceil(p/t-EPS)*t,4)
    return round(v+t,4) if strict and v<=p+EPS else v
def floor_tick(p,strict=False):
    if p<=0:return 0
    t=tick(p-EPS if strict else p);v=round(math.floor(p/t+EPS)*t,4)
    return round(v-t,4) if strict and v>=p-EPS else v
def rsi_price(c,g,l,q):
    d=q*13*(g+l)-13*g
    return c+(d/(1-q) if d>=0 else d/q)
def potential_plan(f,flat_cut):
    cl=f['close'];lo=max(ceil_tick(cl,True),ceil_tick(f['avg4'],True),ceil_tick(f['rsbase']*(1+flat_cut)),ceil_tick(rsi_price(cl,f['gain'],f['loss'],.3)))
    hi=min(floor_tick(.8*f['peak59']),floor_tick(f['retcap'],True),floor_tick(rsi_price(cl,f['gain'],f['loss'],.5)),PRICE_CAP)
    gap=(lo/cl-1)*100
    if lo<=hi+EPS and 0<gap<=5+EPS and f['nextvol']>=MIN_LIQUIDITY:return {'low':lo,'upper':hi,'prevclose':cl,'gap':gap}

def compute(u,chart,dates,bars,daily,start='20260310',end=None,min_rank=500,min_daily_coverage=.95):
    end=end or dates[-1];features={c:rolling_features(a) for c,a in bars.items()};market=market_features(chart)
    records=defaultdict(list);plans={};diagnostics={}
    near=(dt.date.fromisoformat(end[:4]+'-'+end[4:6]+'-'+end[6:])-dt.timedelta(days=29)).strftime('%Y%m%d')
    for i,d in enumerate(dates):
        present=daily.get(d,set()); fs={c:features[c][i] for c in present if features[c][i]}
        rank={c:f['rs5'] for c,f in fs.items() if 'rs5' in f};flat={c:f['flat5'] for c,f in fs.items() if 'flat5' in f}
        # Breadth denominators use same-date quotes and continuous histories, not missing bars.
        up=[f['up'] for f in fs.values() if 'up' in f];mas=[f['close']>f['ma20'] for f in fs.values() if 'ma20' in f]
        # Use the same matched set at both dates to avoid a denominator-change signal.
        paired=[(f,features[c][i-1]) for c,f in fs.items() if i and c in daily.get(dates[i-1],set()) and 'ma20' in f and features[c][i-1] and 'ma20' in features[c][i-1] and continuous(bars[c][i-1],bars[c][i])]
        adequate=len(present)>=len(u)*min_daily_coverage and min(len(rank),len(flat))>=min_rank and all(c in present for c in ('1101','2330','2317','2882') if c in u)
        b_coverage=len(up)>=max(min_rank,len(u)*.9)
        b_ok=b_coverage and up.count(True)/max(1,len(up))>=2/3
        ma_coverage=len(paired)>=max(min_rank,len(u)*.9)
        ma_ok=ma_coverage and sum(f['close']>f['ma20'] for f,_ in paired)>sum(p['close']>p['ma20'] for _,p in paired)
        diag={'daily':len(present),'rank':len(rank),'up_n':len(up),'up_pct':round(100*sum(up)/len(up),3) if up else None,'ma20_n':len(mas),'above_ma20_pct':round(100*sum(mas)/len(mas),3) if mas else None,'paired_n':len(paired),'breadth_ma20_up':ma_ok if ma_coverage else None,'breadth_up_met':b_ok if b_coverage else None,'adequate':adequate}
        if d>=start and d<=end:diagnostics[d]=diag
        if not adequate or d not in market:continue
        rcut=cutoff(rank.values());fcut=cutoff(flat.values())
        sig={c for c,f in fs.items() if f['n']>=60 and rank.get(c,-1e9)>=rcut-EPS and f['dd60']<=-.2+EPS and f['ret20']<0 and bars[c][i][3]>bars[c][i][0] and f['close']>f['ma5'] and 30<=f['rsi']<=50}
        if i+1<len(dates) and start<=dates[i+1]<=end:
            p={c: potential_plan(f,fcut) for c,f in fs.items() if f['n']>=60 and c not in sig}
            prepared={}
            for c,v in p.items():
                if not v:continue
                a=bars[c]
                # Outcome is not consulted by the intraday signal generator.
                e=i+1; z=e+2
                eligible=z<len(a) and all(continuous(a[k-1],a[k]) for k in range(e,z+1))
                if eligible and a[z][1]==a[z][2] and a[z][3]/a[z-1][3]<=.905:eligible=False
                prepared[c]={**v,'exit_close':a[z][3] if eligible else None}
            plans[dates[i+1]]={'plans':prepared,'regime':market[d]['regime'],'deep':market[d]['deep'],'base_date':d}
        if not start<=d<=end:continue
        diag['baseline_signals']=len(sig);diag['liquid_signals']=sum(fs[c]['volume20']>=MIN_LIQUIDITY for c in sig)
        m=market[d];scopes=['all',m['regime']]+(['deep_bear'] if m['deep'] else [])
        windows=['full']+(['recent'] if d>=near else [])
        for c in sig:
            f=fs[c]
            if f['volume20']<MIN_LIQUIDITY:continue
            a=bars[c];groups=['base']
            if b_ok:groups.append('breadth_up')
            if ma_ok:groups.append('breadth_ma20')
            if b_ok and ma_ok:groups.append('breadth_both')
            if f.get('volume_repair'):groups.append('stock_volume')
            if m['volume_repair']:groups.append('market_volume')
            if m['reclaim']:groups.append('market_reclaim')
            if b_ok and ma_ok and f.get('volume_repair'):groups.append('breadth_volume')
            delayed=['nextday_delay_control']
            if confirm(a,i):delayed.append('nextday_confirm')
            if confirm(a,i,True):delayed.append('nextday_volume')
            for delay,gg in ((1,groups),(2,delayed)):
                for h in HORIZONS:
                    rr,reason=entry_outcome(a,i,delay,h)
                    if rr is None:continue
                    for w in windows:
                        for s in scopes:
                            for g in gg:records[w,s,g,h].append((d,rr))
    stats={w:{s:{g:{str(h):summarize(records[w,s,g,h]) for h in HORIZONS} for g in RULES} for s in ('all','bull','bear','sideways','deep_bear')} for w in ('full','recent')}
    return {'stats':stats,'diagnostics':diagnostics,'universe':len(u),'range':[start,end],'recent_start':near,'mature_last_signal':{str(h):{'next_open':dates[-1-h] if len(dates)>h else None,'after_confirmation':dates[-2-h] if len(dates)>h+1 else None} for h in HORIZONS},'rules':RULES,'fee':{'buy':FEE,'sell':FEE,'tax':TAX},'liquidity_min_lots':MIN_LIQUIDITY,'price_cap':PRICE_CAP,'status':'ready' if sum(v['adequate'] for v in diagnostics.values())>=.8*len(diagnostics) and diagnostics else 'insufficient_coverage'},plans

def main():
    p=argparse.ArgumentParser();p.add_argument('--root',type=Path,required=True);p.add_argument('--source',required=True);p.add_argument('--output',type=Path,required=True);p.add_argument('--plans',type=Path);p.add_argument('--start',default='20260310');p.add_argument('--end');a=p.parse_args()
    u,chart,dates,bars,daily,errors=read_data(a.root)
    out,plans=compute(u,chart,dates,bars,daily,a.start,a.end);out['source_commit']=a.source;out['source_errors']=errors;out['schema_version']=1
    out['methodology']='TWSE current ordinary-stock universe; exact same-date Fubon bars for signals, history fallback for missing earlier/outcome bars; excludes >12% opening gaps, locked limit fills, entry above NT$100. Entry at next session open or after confirm at following open; exit holding day close incl entry. Overlapping signals, per-trade statistics, not portfolio return. Current-universe survivorship bias; no futures in features.'
    a.output.write_text(json.dumps(out,ensure_ascii=False,separators=(',',':'))+'\n')
    if a.plans:a.plans.write_text(json.dumps(plans,separators=(',',':')))
    print(json.dumps({'status':out['status'],'range':out['range'],'universe':out['universe'],'accepted_days':sum(x['adequate'] for x in out['diagnostics'].values()),'signal_days':len(out['diagnostics']),'base_3d':out['stats']['full']['all']['base']['3']},ensure_ascii=False))
    if out['status']!='ready':raise SystemExit('Insufficient daily coverage')
if __name__=='__main__':main()
