#!/usr/bin/env python3
"""Deep-bear candidate-only phase stratification of the existing same-clock volume study."""
import argparse
import datetime as dt
import json
import os
from collections import defaultdict,Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from research_early_rise_confirmation import FEE,TAX
from research_early_rise_intraday import download,Limiter
from research_early_rise_sameclock_volume import history_curves,replay_volume
from research_early_rise_rebound import RULES,summary,stress

BUY_RULES=('base','rvol12','rvol15')
LABELS={'base':'原15分確認','rvol12':'15分確認＋同時段累計量≥1.2倍','rvol15':'15分確認＋同時段累計量≥1.5倍'}

def main():
    p=argparse.ArgumentParser();p.add_argument('--baseline',type=Path,required=True);p.add_argument('--previous-volume',type=Path,required=True);p.add_argument('--states',type=Path,required=True);p.add_argument('--plans',type=Path,required=True);p.add_argument('--output',type=Path,required=True);a=p.parse_args()
    source=json.loads(a.baseline.read_text());old=json.loads(a.previous_volume.read_text());ms=json.loads(a.states.read_text());data=json.loads(a.plans.read_text())
    assert old['status']=='ready' and old['source_commit']==source['source_commit']
    start,end=old['date_range'];warm=old['warmup_start'];dates=sorted(source['diagnostics'])
    assert warm==dates[dates.index(start)-20]
    days={d:x for d,x in data.items() if start<=d<=end and x['deep'] and x['plans']}
    codes=sorted({c for d in days.values() for c in d['plans']})
    for d,x in days.items():
        assert x['base_date']<d and ms[x['base_date']]['deep'],'market phase must be known before entry session'
    if not codes:raise SystemExit('No deep-bear candidate plans')
    key=os.environ.get('FUGLE_API_KEY','')
    if not key:raise SystemExit('Missing FUGLE_API_KEY')
    iso=lambda x:dt.datetime.strptime(x,'%Y%m%d').date().isoformat()
    limiter=Limiter();records=defaultdict(list);coverage=defaultdict(Counter);errors=Counter()
    def one(c):
        mins,error=download(c,1,iso(warm),iso(end),key,limiter)
        out={}
        for d,x in days.items():
            if c not in x['plans']:continue
            buys,ok=replay_volume(x['plans'][c],mins.get(d,{}),history_curves(mins,dates,d))
            out[d]=(buys,ok,x['plans'][c]['exit_close'])
        return out,error
    with ThreadPoolExecutor(max_workers=4) as pool:
        for i,(out,error) in enumerate(pool.map(one,codes),1):
            if error:errors[error]+=1
            for d,(buys,ok,sell) in out.items():
                q=coverage[d];q['planned']+=1
                if not ok:continue
                q['complete_prior20_and_today']+=1
                if sell is None:continue
                q['priceable_exit']+=1
                for r,b in buys.items():
                    if r in BUY_RULES:records[d,r].append((d,(sell/b)*(1-FEE-TAX)/(1+FEE)-1,ms[days[d]['base_date']]['episode']))
            if i%25==0 or i==len(codes):print('Deep-bear candidate stocks',i,'/',len(codes),'errors',dict(errors),flush=True)
    accepted={d for d,q in coverage.items() if q['planned'] and q['complete_prior20_and_today']/q['planned']>=.9}
    groups={buy:{k:[x for d in accepted if k in ms[days[d]['base_date']]['rules'] for x in records[d,buy]] for k in RULES} for buy in BUY_RULES}
    # Stable order for deterministic JSON despite sets and pooled API calls.
    for g in groups.values():
        for rows in g.values():rows.sort(key=lambda x:(x[0],x[1]))
    stats={buy:{k:summary(rows) for k,rows in groups[buy].items()} for buy in BUY_RULES}
    oldmatch={buy:{k:v for k,v in stats[buy]['base'].items() if k!='deep_runs'}==old['stats']['deep_bear'][buy] for buy in BUY_RULES}
    # Same best base day excluded from all rules and all volume strategies, descriptive only.
    flatgroups={buy+'|'+k:v for buy,groupset in groups.items() for k,v in groupset.items()}
    s=stress(groups['base']['base'],flatgroups);s['stats']={b:{k:s['stats'][b+'|'+k] for k in RULES} for b in BUY_RULES}
    out={'schema_version':1,'status':'ready' if len(accepted)>=.8*len(days) else 'insufficient_coverage','source_commit':source['source_commit'],'date_range':[start,end],'warmup_start':warm,'candidate_symbols':len(codes),'accepted_days':len(accepted),'total_days':len(days),'coverage':{d:dict(v) for d,v in coverage.items()},'source_errors':dict(errors),'rules':RULES,'entry_rules':LABELS,'stats':stats,'previous_base_match':oldmatch,'stress':s,'methodology':'Existing same-clock cumulative 1m volume method unchanged. Only deep-bear prior-close candidate days are queried, with original prior20 reference. Classify phase using each plan base_date (previous trading day) only. Fees and 3-day close exit unchanged. No raw candle storage.'}
    a.output.write_text(json.dumps(out,ensure_ascii=False,separators=(',',':'))+'\n')
    print(json.dumps({k:out[k] for k in ('status','accepted_days','total_days','candidate_symbols','previous_base_match','stats','stress')},ensure_ascii=False),flush=True)
    if out['status']!='ready':raise SystemExit('Insufficient comparable deep-bear intraday days')
if __name__=='__main__':main()
