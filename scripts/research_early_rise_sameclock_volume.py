#!/usr/bin/env python3
"""Candidate-only relative cumulative volume: one expanded 1m request/symbol.
Original candidate plans unchanged. No raw API data gets written or uploaded.
"""
import argparse
import datetime as dt
import json
import os
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from statistics import mean
from research_early_rise_intraday import download, Limiter, MINUTES
from research_early_rise_confirmation import summarize,FEE,TAX,EPS

RULES={
    'base':'15根1分K確認（同時段量能研究的共同樣本原策略）',
    'rvol12':'15分確認＋累計量≥前20交易日同分鐘均量1.2倍',
    'rvol15':'15分確認＋累計量≥前20交易日同分鐘均量1.5倍',
    'rvol20':'15分確認＋累計量≥前20交易日同分鐘均量2倍',
    'rvol30':'15分確認＋累計量≥前20交易日同分鐘均量3倍',
}
THRESHOLDS={'rvol12':1.2,'rvol15':1.5,'rvol20':2,'rvol30':3}
SCOPES=('all','bull','bear','sideways','deep_bear')

def cumulative(mins):
    n=0;out=[]
    for m in range(MINUTES):
        if m in mins:n+=mins[m][4]
        out.append(n)
    return out

def history_curves(mins,dates,d):
    i=dates.index(d)
    if i<20 or any(not mins.get(day) for day in dates[i-20:i]):return None
    # Fugle documents omitted no-trade minutes. Don't invent a missing whole trading session.
    curves=[cumulative(mins[day]) for day in dates[i-20:i]]
    return [mean(x) for x in zip(*curves)]

def replay_volume(plan,mins,ref):
    """Evaluate the completed minute, shift the fill to next traded minute's open.
    Exact next minute only, no delayed fill of a stale trigger; past volume only.
    """
    if not mins or ref is None:return {},False
    if len(ref)!=MINUTES:raise ValueError('invalid reference curve')
    day_open=mins[min(mins)][0];lo,hi=plan['low'],plan['upper']
    if abs(day_open/plan['prevclose']-1)>.12:return {},True
    cv=cumulative(mins);streak=0;pending=set();buys={}
    for m in range(MINUTES):
        b=mins.get(m)
        if b:
            for rule in pending:
                if rule not in buys and lo-EPS<=b[0]<=hi+EPS and b[0]>day_open and b[0]/plan['prevclose']<1.095:buys[rule]=b[0]
        pending.clear()
        ok=b is not None and lo-EPS<=b[3]<=hi+EPS and b[3]>day_open
        streak=streak+1 if ok else 0
        if streak>=15:
            pending.add('base')
            if ref[m]>0:
                for rule,threshold in THRESHOLDS.items():
                    if cv[m]/ref[m]>=threshold-EPS:pending.add(rule)
    return buys,True

def main():
    p=argparse.ArgumentParser();p.add_argument('--plans',type=Path,required=True);p.add_argument('--baseline',type=Path,required=True);p.add_argument('--output',type=Path,required=True);a=p.parse_args()
    source=json.loads(a.baseline.read_text());data=json.loads(a.plans.read_text())
    start,end='20261109','20261218';days={d:v for d,v in data.items() if start<=d<=end and v['plans']};dates=sorted(source['diagnostics'])
    warmup=dates[dates.index(start)-20];codes=sorted({c for x in days.values() for c in x['plans']})
    if dates.index(start)<20 or not codes:raise SystemExit('Insufficient planned warmup or candidates')
    key=os.environ.get('FUGLE_API_KEY','')
    if not key:raise SystemExit('Missing FUGLE_API_KEY')
    iso=lambda x:dt.datetime.strptime(x,'%Y%m%d').date().isoformat()
    lim=Limiter();records=defaultdict(list);coverage=defaultdict(Counter);errors=Counter()
    def one(code):
        mins,error=download(code,1,iso(warmup),iso(end),key,lim)
        result={}
        for d,x in days.items():
            if code not in x['plans']:continue
            ref=history_curves(mins,dates,d)
            buys,ok=replay_volume(x['plans'][code],mins.get(d,{}),ref)
            result[d]=(buys,ok,x['plans'][code]['exit_close'])
        return result,error
    with ThreadPoolExecutor(max_workers=4) as pool:
        for i,(result,error) in enumerate(pool.map(one,codes),1):
            if error:errors[error]+=1
            for d,(buys,ok,sell) in result.items():
                q=coverage[d];q['planned']+=1
                if not ok:continue
                q['complete_prior20_and_today']+=1
                if sell is None:continue
                q['priceable_exit']+=1
                for r,b in buys.items():records[d,r].append((d,(sell/b)*(1-FEE-TAX)/(1+FEE)-1))
            if i%25==0 or i==len(codes):print('Fugle same-clock candidate symbols',i,'/',len(codes),'errors',dict(errors),flush=True)
    accepted={d for d,q in coverage.items() if q['planned'] and q['complete_prior20_and_today']/q['planned']>=.9}
    scope={'all':lambda d:True,'bull':lambda d:days[d]['regime']=='bull','bear':lambda d:days[d]['regime']=='bear','sideways':lambda d:days[d]['regime']=='sideways','deep_bear':lambda d:days[d]['deep']}
    stats={s:{r:summarize([x for d in accepted if scope[s](d) for x in records[d,r]]) for r in RULES} for s in SCOPES}
    out={'schema_version':1,'status':'ready' if len(accepted)>=.8*len(days) else 'insufficient_coverage','source_commit':source['source_commit'],'date_range':[start,end],'warmup_start':warmup,'candidate_symbols':len(codes),'accepted_days':len(accepted),'total_days':len(days),'coverage':{d:dict(q) for d,q in coverage.items()},'source_errors':dict(errors),'rules':RULES,'stats':stats,'methodology':'Recompute matched 15-minute baseline only on candidates with current and prior 20 trading sessions of minute data. Each gate compares closed-minute cumulative volume with prior20 same minute average. Missing individual minutes are no-trade according to Fugle; missing whole session invalidates warmup. Reference is fixed before open, no same-day future. All variants use same candidate price bounds and 3-day close exit. This matched baseline has a different data admission criterion than the earlier MACD study, which required hourly warmup. No source candles saved.'}
    a.output.write_text(json.dumps(out,ensure_ascii=False,separators=(',',':'))+'\n')
    print(json.dumps({k:out[k] for k in ('status','accepted_days','total_days','candidate_symbols','warmup_start','stats')},ensure_ascii=False),flush=True)
    if out['status']!='ready':raise SystemExit('Insufficient matched 20-session volume coverage')
if __name__=='__main__':main()
